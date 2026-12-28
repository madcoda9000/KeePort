import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CopyIcon, KeyRoundIcon, LockIcon, PencilIcon, PlusIcon, RefreshCwIcon, SettingsIcon, ShieldAlertIcon, TimerIcon, WandSparklesIcon } from 'lucide-react';
import { EntryForm, type FormTarget } from './entry-form';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { activeTab, askBackground, askHost, loadSettings, openOptions, openPopupWindow, requestHostAccess } from '@/lib/browser-api';
import { fillEntry } from '@/lib/autofill';
import type { FillResult } from '@/lib/fill';
import type { EntrySummary, ErrorCode, HostStatus, Reply } from '@/lib/messages';
import { isConfigured, type Settings } from '@/lib/settings';
import messages from '@/i18n/extension';
import { useT } from '@shared/i18n/react';

declare const __APP_VERSION__: string;

/** Whether this page was opened as its own window for choosing a key file. */
const KEY_FILE_WINDOW = new URLSearchParams(window.location.search).has('keyfile');

/** A short note at the bottom of the popup: what just happened. */
type Notice = { kind: 'info' | 'error'; text: string } | null;

/** The popup: set up, unlock, find the entries for the page, fill and copy. */
export default function App() {
  const t = useT(messages);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<HostStatus | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [adding, setAdding] = useState(false);

  /**
   * Turns an error code into text.
   * @param code - The code.
   */
  const errorText = useCallback((code: ErrorCode) => t(`err_${code}` as 'err_unknown'), [t]);

  /** Loads the settings and asks the host what is unlocked. */
  const refresh = useCallback(async () => {
    const loaded = await loadSettings();
    setSettings(loaded);
    if (!isConfigured(loaded)) return;
    await askBackground({ target: 'background', type: 'ensureHost' });
    const reply = await askHost<HostStatus>({ target: 'host', type: 'status' });
    if (reply.ok) setStatus(reply.value);
    else setNotice({ kind: 'error', text: errorText(reply.error) });
  }, [errorText]);

  useEffect(/** Loads the state when the popup opens. */ () => {
    void refresh();
    void askBackground({ target: 'background', type: 'activity' });
  }, [refresh]);

  if (!settings) return <Shell><p className="p-4 text-sm text-muted-foreground">{t('loading')}</p></Shell>;
  if (!isConfigured(settings)) {
    return (
      <Shell>
        <div className="grid gap-3 p-4">
          <h1 className="text-base font-semibold">{t('notConfiguredTitle')}</h1>
          <p className="text-sm text-muted-foreground">{t('notConfiguredText')}</p>
          <Button onClick={openOptions}><SettingsIcon /> {t('openSettings')}</Button>
        </div>
      </Shell>
    );
  }
  // Until the host answered, nothing is shown, so an unlocked vault does not flash the unlock form.
  if (!status && !notice) return <Shell onSettings={openOptions}><p className="p-4 text-sm text-muted-foreground">{t('loading')}</p></Shell>;
  const unlocked = (status?.unlocked.length ?? 0) > 0;
  return (
    <Shell onSettings={openOptions}>
      {unlocked && !KEY_FILE_WINDOW && !adding ? (
        <Unlocked settings={settings} status={status!} onStatus={setStatus} onNotice={setNotice} errorText={errorText}
          onUnlockAnother={/** Shows the unlock form for one more vault. */ () => setAdding(true)} />
      ) : (
        <UnlockForm settings={settings} onUnlocked={/**
          * Shows the entries after unlocking; the key file window closes itself.
          * @param next - The host state.
          */ (next) => {
            setStatus(next);
            setAdding(false);
            if (KEY_FILE_WINDOW) window.close();
          }} errorText={errorText} />
      )}
      {notice && (
        <p role="status" className={`border-t px-4 py-2 text-xs ${notice.kind === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}>
          {notice.text}
        </p>
      )}
    </Shell>
  );
}

/**
 * The frame of the popup: header with name, version and settings button.
 * @param props - The content and the settings action.
 */
function Shell({ children, onSettings }: { children: React.ReactNode; onSettings?: () => void }) {
  const t = useT(messages);
  return (
    <main className="flex min-h-[200px] w-[380px] max-w-full flex-col bg-background text-foreground">
      <header className="flex items-center gap-2 border-b px-4 py-3">
        <span className="grid size-7 place-items-center rounded-lg bg-brand-gradient text-white shadow-sm" aria-hidden>
          <KeyRoundIcon className="size-3.5" />
        </span>
        <span className="flex-1 text-sm font-semibold">{t('appName')}</span>
        <span className="font-mono text-[10px] text-muted-foreground">v{__APP_VERSION__}</span>
        {onSettings && (
          <Button variant="ghost" size="icon" className="size-7" onClick={onSettings} aria-label={t('settings')} title={t('settings')}>
            <SettingsIcon />
          </Button>
        )}
      </header>
      {children}
    </main>
  );
}

/**
 * Chooses a vault and unlocks it with the master password and, in its own window, a key file.
 * @param props - The settings, what happens after unlocking and the error texts.
 */
function UnlockForm({ settings, onUnlocked, errorText }: {
  settings: Settings;
  onUnlocked: (status: HostStatus) => void;
  errorText: (code: ErrorCode) => string;
}) {
  const t = useT(messages);
  const [vaults, setVaults] = useState<string[] | null>(null);
  const [vault, setVault] = useState('');
  const [password, setPassword] = useState('');
  const [keyFile, setKeyFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(/** Lists the vaults the app password may open. */ () => {
    void askHost<string[]>({ target: 'host', type: 'listVaults', settings }).then(/**
      * Shows the vaults or the error.
      * @param reply - The host's answer.
      */ (reply) => {
        if (!reply.ok) {
          setError(errorText(reply.error));
          setVaults([]);
          return;
        }
        setVaults(reply.value);
        setVault(reply.value.includes(settings.defaultVault) ? settings.defaultVault : reply.value[0] ?? '');
      });
  }, [settings, errorText]);

  /**
   * Unlocks the chosen vault; the password leaves this page only towards the vault host and is then forgotten here.
   * @param event - The form submission.
   */
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!vault || busy) return;
    setBusy(true);
    setError(null);
    const reply = await askHost<HostStatus>({
      target: 'host',
      type: 'unlock',
      settings,
      vault,
      password,
      keyFile: keyFile ? bufferToBase64(await keyFile.arrayBuffer()) : null
    });
    setPassword('');
    setBusy(false);
    if (!reply.ok) {
      setError(errorText(reply.error));
      return;
    }
    void askBackground({ target: 'background', type: 'activity' });
    onUnlocked(reply.value);
  }

  return (
    <form className="grid gap-4 p-4" onSubmit={submit}>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <Field>
        <FieldLabel htmlFor="vault">{t('vault')}</FieldLabel>
        <NativeSelect id="vault" value={vault} disabled={!vaults || vaults.length === 0 || busy} onChange={/**
          * Picks a vault.
          * @param event - The change event.
          */ (event) => setVault(event.target.value)}>
          {(vaults ?? []).map(/** One option. @param name - The vault file. */ (name) => <NativeSelectOption key={name} value={name}>{name}</NativeSelectOption>)}
        </NativeSelect>
      </Field>
      <Field>
        <FieldLabel htmlFor="master-password">{t('masterPassword')}</FieldLabel>
        <Input id="master-password" type="password" autoComplete="off" autoFocus value={password} disabled={busy} onChange={/**
          * Updates the password.
          * @param event - The change event.
          */ (event) => setPassword(event.target.value)} />
      </Field>
      {KEY_FILE_WINDOW && (
        <Field>
          <FieldLabel htmlFor="key-file">{t('keyFile')}</FieldLabel>
          <Input id="key-file" type="file" disabled={busy} onChange={/**
            * Picks the key file.
            * @param event - The change event.
            */ (event) => setKeyFile(event.target.files?.[0] ?? null)} />
          <FieldDescription>{t('keyFileHelp')}</FieldDescription>
        </Field>
      )}
      <Button type="submit" disabled={!vault || busy || (!password && !keyFile)}>{busy ? t('unlocking') : t('unlock')}</Button>
      {!KEY_FILE_WINDOW && (
        <Button type="button" variant="link" className="h-auto justify-start p-0 text-xs" onClick={/** Opens the key file window. */ () => {
          void openPopupWindow('keyfile=1').then(/** Closes the popup. */ () => window.close());
        }}>
          {t('useKeyFile')}
        </Button>
      )}
    </form>
  );
}

/**
 * The unlocked state: search, the entries for the page, fill and copy.
 * @param props - Settings, host state and callbacks.
 */
function Unlocked({ settings, status, onStatus, onNotice, errorText, onUnlockAnother }: {
  settings: Settings;
  status: HostStatus;
  onStatus: (status: HostStatus | null) => void;
  onNotice: (notice: Notice) => void;
  errorText: (code: ErrorCode) => string;
  onUnlockAnother: () => void;
}) {
  const t = useT(messages);
  const [tab, setTab] = useState<chrome.tabs.Tab | undefined>(undefined);
  const [matches, setMatches] = useState<EntrySummary[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<EntrySummary[]>([]);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [form, setForm] = useState<FormTarget | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(/** Finds the entries for the page in the tab. */ () => {
    void activeTab().then(/** Asks the host for the entries of this page. @param current - The tab. */ async (current) => {
      setTab(current);
      if (!current?.url) return;
      const reply = await askHost<EntrySummary[]>({ target: 'host', type: 'match', url: current.url });
      if (reply.ok) setMatches(reply.value);
    });
  }, [status]);

  useEffect(/** Searches while typing. */ () => {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    let cancelled = false;
    void askHost<EntrySummary[]>({ target: 'host', type: 'search', query }).then(/**
      * Shows the results unless a newer search started.
      * @param reply - The host's answer.
      */ (reply) => {
        if (!cancelled && reply.ok) setResults(reply.value);
      });
    return /** Ignores this search's answer. */ () => {
      cancelled = true;
    };
  }, [query]);

  /**
   * Reports a failed request.
   * @param reply - The failed reply.
   */
  const fail = (reply: Reply<unknown>) => {
    if (!reply.ok) {
      onNotice({ kind: 'error', text: errorText(reply.error) });
      if (reply.error === 'not_unlocked') onStatus({ unlocked: [] });
    }
  };

  /**
   * Copies a value of an entry and asks the host to clear the clipboard later.
   * @param entry - The entry.
   * @param field - What to copy.
   */
  async function copy(entry: EntrySummary, field: 'username' | 'password' | 'totp') {
    void askBackground({ target: 'background', type: 'activity' });
    const reply = field === 'totp'
      ? await askHost<{ code: string }>({ target: 'host', type: 'totp', vault: entry.vault, id: entry.id })
      : await askHost<string>({ target: 'host', type: 'reveal', vault: entry.vault, id: entry.id, field });
    if (!reply.ok) return fail(reply);
    const value = typeof reply.value === 'string' ? reply.value : reply.value.code;
    await navigator.clipboard.writeText(value);
    if (field !== 'username') void askHost({ target: 'host', type: 'clearClipboard', seconds: settings.clipboardSeconds });
    onNotice({ kind: 'info', text: field !== 'username' && settings.clipboardSeconds > 0 ? t('copied', { seconds: settings.clipboardSeconds }) : t('copiedKept') });
  }

  /**
   * Fills the entry into the page, after checking again that it fits the page in the tab right now. Asks first when the
   * page is http:// for an https:// entry, when the entry fits only through the registrable domain (another subdomain
   * of the same site), and before reaching a login frame of another site for the first time.
   * @param entry - The entry.
   * @param mode - Username and password, or the TOTP code.
   * @param accepted - The questions the user has already answered with yes.
   */
  async function fill(entry: EntrySummary, mode: 'login' | 'totp', accepted: Confirmation['reason'][] = []) {
    void askBackground({ target: 'background', type: 'activity' });
    const current = await activeTab();
    if (!current?.id || !current.url || !/^https?:/.test(current.url)) {
      onNotice({ kind: 'error', text: t('cannotFill') });
      return;
    }
    const check = await askHost<EntrySummary[]>({ target: 'host', type: 'match', url: current.url });
    if (!check.ok) return fail(check);
    const fresh = check.value.find(/** The same entry. @param e - One match. */ (e) => e.vault === entry.vault && e.id === entry.id);
    if (!fresh) {
      onNotice({ kind: 'error', text: t('noMatches') });
      return;
    }
    if (fresh.insecurePage && !accepted.includes('insecure')) {
      setConfirm({ entry: fresh, mode, reason: 'insecure', accepted });
      return;
    }
    if (fresh.match === 'domain' && !accepted.includes('domain')) {
      setConfirm({ entry: fresh, mode, reason: 'domain', accepted, host: siteHost(fresh.url), pageHost: siteHost(current.url) });
      return;
    }
    setConfirm(null);
    let outcome;
    try {
      outcome = await fillEntry(askHost, current.id, fresh, mode);
    } catch {
      onNotice({ kind: 'error', text: t('cannotFill') });
      return;
    }
    if (outcome.kind === 'failed') return fail(outcome.reply);
    if (outcome.kind === 'needs-access') {
      if (accepted.includes('access')) {
        onNotice({ kind: 'error', text: t('frameAccessDenied') });
        return;
      }
      setConfirm({ entry: fresh, mode, reason: 'access', accepted, host: outcome.host, origin: outcome.origin });
      return;
    }
    const result = outcome.result;
    const texts: Record<FillResult, string> = {
      filled: t('filled'),
      'username-only': t('filledUsername'),
      'password-only': t('filledPassword'),
      totp: t('filledTotp'),
      'no-form': t('noForm'),
      'embedded-frame': t('embeddedFrame')
    };
    const ok = result === 'filled' || result === 'totp';
    onNotice({ kind: ok || result === 'username-only' || result === 'password-only' ? 'info' : 'error', text: texts[result] });
    if (ok) window.close();
  }

  /**
   * Answers a question with yes and fills. For a login frame of another site the browser asks for the permission first;
   * that request has to come straight from the click.
   * @param question - The question the user answered.
   */
  async function accept(question: Confirmation) {
    if (question.reason === 'access' && question.origin && !(await requestHostAccess(question.origin))) {
      setConfirm(null);
      onNotice({ kind: 'error', text: t('frameAccessDenied') });
      return;
    }
    await fill(question.entry, question.mode, [...question.accepted, question.reason]);
  }

  /** Reloads the unlocked vaults from the server. */
  async function reload() {
    const reply = await askHost<HostStatus>({ target: 'host', type: 'reload', settings });
    if (!reply.ok) return fail(reply);
    onStatus(reply.value);
    onNotice({ kind: 'info', text: t('reloaded') });
  }

  /** Locks everything. */
  async function lock() {
    const reply = await askHost<HostStatus>({ target: 'host', type: 'lock' });
    onStatus(reply.ok ? reply.value : { unlocked: [] });
    onNotice(null);
  }

  const list = query.trim() ? results : matches;
  const canWrite = status.unlocked.some(/** A vault that may be changed. @param v - One vault. */ (v) => v.writable);

  const pageHost = useMemo(/** The host of the page, for the heading. */ () => {
    try {
      return tab?.url ? new URL(tab.url).hostname : '';
    } catch {
      return '';
    }
  }, [tab]);

  // After all hooks: the form replaces the list while open.
  if (form) {
    return (
      <EntryForm target={form} settings={settings} status={status} matches={matches} errorText={errorText}
        onCancel={/** Back to the list. */ () => setForm(null)}
        onDone={/**
          * Back to the list with a note; a successful save refreshes the entries.
          * @param result - What happened.
          */ (result) => {
            setForm(null);
            setQuery('');
            onNotice({ kind: result.ok ? 'info' : 'error', text: result.text });
            if (result.status) onStatus(result.status);
            else if (!result.ok) void askHost<HostStatus>({ target: 'host', type: 'status' }).then(/** Shows the newest values. @param reply - The host's answer. */ (reply) => {
              if (reply.ok) onStatus(reply.value);
            });
          }} />
    );
  }

  return (
    <div className="grid gap-3 p-4">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="flex-1">{t('unlockedCount', { count: status.unlocked.length })}</span>
        <Button variant="link" className="h-auto p-0 text-xs" onClick={onUnlockAnother}>{t('unlockAnother')}</Button>
        {canWrite && (
          <Button variant="ghost" size="icon" className="size-7" onClick={/** Opens the form for a new login. */ () => setForm({ mode: 'create' })} aria-label={t('newLogin')} title={t('newLogin')}><PlusIcon /></Button>
        )}
        <Button variant="ghost" size="icon" className="size-7" onClick={reload} aria-label={t('reload')} title={t('reload')}><RefreshCwIcon /></Button>
        <Button variant="ghost" size="icon" className="size-7" onClick={lock} aria-label={t('lock')} title={t('lock')}><LockIcon /></Button>
      </div>
      <Input ref={searchRef} type="search" autoFocus placeholder={t('search')} aria-label={t('search')} value={query} onChange={/**
        * Updates the search.
        * @param event - The change event.
        */ (event) => setQuery(event.target.value)} />
      {confirm && (
        <Alert variant={confirm.reason === 'access' ? 'default' : 'destructive'}>
          <ShieldAlertIcon />
          <AlertTitle>{confirm.reason === 'insecure' ? t('insecureTitle') : confirm.reason === 'domain' ? t('domainTitle') : t('frameAccessTitle')}</AlertTitle>
          <AlertDescription>
            <p>
              {confirm.reason === 'insecure' ? t('insecureText')
                : confirm.reason === 'domain' ? t('domainText', { entryHost: confirm.host ?? '', pageHost: confirm.pageHost ?? '' })
                : t('frameAccessText', { host: confirm.host ?? '' })}
            </p>
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant={confirm.reason === 'access' ? 'default' : 'destructive'} onClick={/** Fills after confirming. */ () => void accept(confirm)}>
                {confirm.reason === 'access' ? t('frameAccessAllow') : t('fillAnyway')}
              </Button>
              <Button size="sm" variant="outline" onClick={/** Cancels. */ () => setConfirm(null)}>{t('cancel')}</Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      <section aria-label={query.trim() ? t('results') : t('forThisPage')} className="grid gap-2">
        <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {query.trim() ? t('results') : `${t('forThisPage')}${pageHost ? ` · ${pageHost}` : ''}`}
        </h2>
        {list.length === 0 && <p className="text-sm text-muted-foreground">{query.trim() ? t('noResults') : t('noMatches')}</p>}
        <ul className="grid max-h-[340px] grid-cols-1 gap-2 overflow-x-hidden overflow-y-auto pe-1 [scrollbar-gutter:stable]">
          {list.map(/** One entry. @param entry - The entry. */ (entry) => (
            <li key={`${entry.vault}/${entry.id}`} className="grid min-w-0 grid-cols-1 gap-2 rounded-lg border p-3">
              <div className="flex min-w-0 items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{entry.title}</p>
                  <p className="truncate text-xs text-muted-foreground">{entry.username || entry.url}</p>
                  {status.unlocked.length > 1 && <p className="truncate text-[11px] text-muted-foreground">{entry.vault}{entry.path ? ` · ${entry.path}` : ''}</p>}
                </div>
                {entry.match && (
                  <Badge variant="secondary" className="shrink-0">
                    {entry.match === 'exact' ? t('matchExact') : entry.match === 'subdomain' ? t('matchSubdomain') : t('matchDomain')}
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {entry.match && (
                  <Button size="sm" onClick={/** Fills username and password. */ () => void fill(entry, 'login')}><WandSparklesIcon /> {t('fill')}</Button>
                )}
                {entry.match && entry.hasTotp && (
                  <Button size="sm" variant="outline" onClick={/** Fills the TOTP code. */ () => void fill(entry, 'totp')}><TimerIcon /> {t('fillTotp')}</Button>
                )}
                <Button size="icon" variant="outline" className="size-8" disabled={!entry.username} aria-label={`${t('copyUsername')}: ${entry.title}`} title={t('copyUsername')} onClick={/** Copies the username. */ () => void copy(entry, 'username')}>
                  <CopyIcon />
                </Button>
                <Button size="icon" variant="outline" className="size-8" disabled={!entry.hasPassword} aria-label={`${t('copyPassword')}: ${entry.title}`} title={t('copyPassword')} onClick={/** Copies the password. */ () => void copy(entry, 'password')}>
                  <KeyRoundIcon />
                </Button>
                {entry.hasTotp && (
                  <Button size="icon" variant="outline" className="size-8" aria-label={`${t('copyTotp')}: ${entry.title}`} title={t('copyTotp')} onClick={/** Copies the TOTP code. */ () => void copy(entry, 'totp')}>
                    <TimerIcon />
                  </Button>
                )}
                {entry.writable && (
                  <Button size="icon" variant="outline" className="size-8" aria-label={`${t('edit')}: ${entry.title}`} title={t('edit')} onClick={/** Opens the entry for editing. */ () => setForm({ mode: 'edit', entry })}>
                    <PencilIcon />
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/**
 * Encodes a key file for the message to the vault host.
 * @param buffer - The file contents.
 */
function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** A question the popup asks before filling. */
interface Confirmation {
  entry: EntrySummary;
  mode: 'login' | 'totp';
  /** http:// page for an https:// entry, a fit only through the registrable domain, or a login frame of another site. */
  reason: 'insecure' | 'domain' | 'access';
  /** The questions already answered with yes for this fill. */
  accepted: Confirmation['reason'][];
  /** The entry's host (domain question) or the frame's host (access question). */
  host?: string;
  /** The page's host, for the domain question. */
  pageHost?: string;
  /** The permission pattern to ask the browser for, for the access question. */
  origin?: string;
}

/**
 * The host name of an address, or the address itself when it has none.
 * @param url - The address.
 */
function siteHost(url: string): string {
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname;
  } catch {
    return url;
  }
}
