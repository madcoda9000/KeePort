import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeftIcon, DicesIcon, DownloadIcon, EyeIcon, EyeOffIcon } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { activeTab, askHost } from '@/lib/browser-api';
import { readTypedLogin } from '@/lib/autofill';
import type { PageLogin } from '@/lib/fill';
import type { EntryChange, EntryDraft, EntrySummary, ErrorCode, FolderOption, HostStatus, SaveResult } from '@/lib/messages';
import type { Settings } from '@/lib/settings';
import { generatePassword } from '@shared/kdbx/password';
import messages from '@/i18n/extension';
import { useT } from '@shared/i18n/react';

/** What the form edits: a new login, or an existing entry. */
export type FormTarget = { mode: 'create' } | { mode: 'edit'; entry: EntrySummary };

const EMPTY: EntryDraft = { title: '', username: '', password: '', url: '', notes: '', otp: '' };

/**
 * The form for a new login or for editing an entry: title, username, password (with generator), website, notes and
 * TOTP secret. "Take from this page" reads what was typed into the page's form. Saving goes through the vault host.
 * @param props - The target, the settings, the host state, the entries for this page and what happens afterwards.
 */
export function EntryForm({ target, settings, status, matches, errorText, onDone, onCancel }: {
  target: FormTarget;
  settings: Settings;
  status: HostStatus;
  /** The entries that fit the page, for noticing a duplicate. */
  matches: EntrySummary[];
  errorText: (code: ErrorCode) => string;
  /** Called after saving, with the message for the list. */
  onDone: (result: { ok: boolean; text: string; status?: HostStatus }) => void;
  onCancel: () => void;
}) {
  const t = useT(messages);
  const writable = status.unlocked.filter(/** Vaults that may be changed. @param v - One vault. */ (v) => v.writable).map(/** Its name. @param v - One vault. */ (v) => v.name);
  const [vault, setVault] = useState(target.mode === 'edit' ? target.entry.vault : writable.includes(settings.defaultVault) ? settings.defaultVault : writable[0] ?? '');
  const [folders, setFolders] = useState<FolderOption[]>([]);
  const [groupId, setGroupId] = useState('');
  const [draft, setDraft] = useState<EntryDraft | null>(target.mode === 'create' ? EMPTY : null);
  const [base, setBase] = useState<EntryDraft | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showTotp, setShowTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [duplicate, setDuplicate] = useState<EntrySummary | null>(null);

  useEffect(/** Loads the entry to edit, or prefills a new login from the page in the tab. */ () => {
    if (target.mode === 'edit') {
      void askHost<EntryDraft>({ target: 'host', type: 'entry', vault: target.entry.vault, id: target.entry.id }).then(/**
        * Shows the entry's values.
        * @param reply - The host's answer.
        */ (reply) => {
          if (!reply.ok) return onDone({ ok: false, text: errorText(reply.error) });
          setDraft(reply.value);
          setBase(reply.value);
        });
      return;
    }
    void activeTab().then(/** Prefills title and website. @param tab - The tab. */ (tab) => {
      if (!tab?.url || !/^https?:/.test(tab.url)) return;
      const url = new URL(tab.url);
      setDraft(/** Fills in the page. @param current - The draft. */ (current) => ({ ...(current ?? EMPTY), title: (current?.title || tab.title || url.hostname).slice(0, 200), url: current?.url || url.origin }));
    });
    // Only once when the form opens.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(/** Lists the folders of the chosen vault for a new login. */ () => {
    if (target.mode !== 'create' || !vault) return;
    void askHost<FolderOption[]>({ target: 'host', type: 'folders', vault }).then(/**
      * Shows the folders.
      * @param reply - The host's answer.
      */ (reply) => {
        if (!reply.ok) return;
        setFolders(reply.value);
        setGroupId(reply.value[0]?.id ?? '');
      });
  }, [vault, target.mode]);

  /**
   * Changes one value of the draft.
   * @param patch - The changed values.
   */
  const update = (patch: Partial<EntryDraft>) => setDraft(/** Merges the change. @param current - The draft. */ (current) => ({ ...(current ?? EMPTY), ...patch }));

  /** Reads what was typed into the page's login form: username and password for a new login, the new password for an edit. */
  async function takeFromPage() {
    const tab = await activeTab();
    let login: PageLogin | undefined;
    try {
      login = tab?.id && tab.url ? await readTypedLogin(tab.id, tab.url) : undefined;
    } catch {
      login = undefined;
    }
    const password = login?.newPassword || login?.password || '';
    if (!login || (!password && !login.username)) {
      setNote({ kind: 'error', text: t('nothingOnPage') });
      return;
    }
    if (target.mode === 'create') update({ username: login.username || draft?.username || '', password: password || draft?.password || '' });
    else update({ password: password || draft?.password || '' });
    setShowPassword(true);
    setNote({ kind: 'info', text: t('takenFromPage') });
  }

  /**
   * Sends the change to the vault host.
   * @param change - The new or changed entry.
   * @param vaultName - The vault to save in.
   */
  async function send(change: EntryChange, vaultName: string) {
    setBusy(true);
    setNote(null);
    const reply = await askHost<SaveResult>({ target: 'host', type: 'save', settings, vault: vaultName, change });
    setBusy(false);
    if (reply.ok) return onDone({ ok: true, text: t('savedEntry', { vault: vaultName }), status: reply.value.status });
    if (reply.error === 'entry_conflict') return onDone({ ok: false, text: errorText(reply.error) });
    setNote({ kind: 'error', text: errorText(reply.error) });
  }

  /**
   * Saves; a new login whose username already exists for this site first asks whether to update that entry.
   * @param event - The form submission.
   * @param asNew - Whether the user chose to save a new entry despite a duplicate.
   */
  async function save(event?: FormEvent, asNew = false) {
    event?.preventDefault();
    if (!draft || busy) return;
    if (target.mode === 'edit') {
      if (base) await send({ kind: 'update', id: target.entry.id, base, draft }, target.entry.vault);
      return;
    }
    const existing = !asNew && draft.username
      ? matches.find(/** The same username for this site in a vault that may be changed. @param m - One match. */ (m) => m.username === draft.username && m.writable)
      : undefined;
    if (existing) {
      setDuplicate(existing);
      return;
    }
    await send({ kind: 'create', groupId: groupId || null, draft }, vault);
  }

  /** Updates the existing entry with the new password instead of creating a duplicate. */
  async function updateDuplicate() {
    if (!duplicate || !draft) return;
    const reply = await askHost<EntryDraft>({ target: 'host', type: 'entry', vault: duplicate.vault, id: duplicate.id });
    if (!reply.ok) return setNote({ kind: 'error', text: errorText(reply.error) });
    const current = reply.value;
    setDuplicate(null);
    await send({ kind: 'update', id: duplicate.id, base: current, draft: { ...current, password: draft.password, url: current.url || draft.url } }, duplicate.vault);
  }

  if (!draft) return <p className="p-4 text-sm text-muted-foreground">{t('loading')}</p>;
  return (
    <form className="grid gap-3 p-4" onSubmit={save}>
      <div className="flex items-center gap-2">
        <Button type="button" variant="ghost" size="icon" className="size-7" onClick={onCancel} aria-label={t('back')} title={t('back')}>
          <ArrowLeftIcon />
        </Button>
        <h1 className="flex-1 text-sm font-semibold">{target.mode === 'edit' ? t('editTitle') : t('newTitle')}</h1>
      </div>
      {duplicate && (
        <Alert>
          <AlertTitle>{t('duplicateTitle')}</AlertTitle>
          <AlertDescription>
            <p>{t('duplicateText', { title: duplicate.title, vault: duplicate.vault })}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={updateDuplicate}>{t('updateExisting')}</Button>
              <Button type="button" size="sm" variant="outline" onClick={/** Saves a separate entry. */ () => { setDuplicate(null); void save(undefined, true); }}>{t('saveAsNew')}</Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      <Button type="button" variant="outline" size="sm" className="w-fit" onClick={takeFromPage}>
        <DownloadIcon /> {target.mode === 'edit' ? t('takePassword') : t('takeFromPage')}
      </Button>
      {target.mode === 'create' && (
        <div className="grid grid-cols-2 gap-2">
          <Field>
            <FieldLabel htmlFor="entry-vault">{t('vault')}</FieldLabel>
            <NativeSelect id="entry-vault" value={vault} onChange={/** Picks the vault. @param event - The change event. */ (event) => setVault(event.target.value)}>
              {writable.map(/** One vault. @param name - The vault file. */ (name) => <NativeSelectOption key={name} value={name}>{name}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="entry-folder">{t('folder')}</FieldLabel>
            <NativeSelect id="entry-folder" value={groupId} onChange={/** Picks the folder. @param event - The change event. */ (event) => setGroupId(event.target.value)}>
              {folders.map(/** One folder. @param folder - The folder. */ (folder) => <NativeSelectOption key={folder.id} value={folder.id}>{folder.path || t('topLevel')}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
        </div>
      )}
      <Field>
        <FieldLabel htmlFor="entry-title">{t('fieldTitle')}</FieldLabel>
        <Input id="entry-title" value={draft.title} onChange={/** Updates the title. @param event - The change event. */ (event) => update({ title: event.target.value })} />
      </Field>
      <Field>
        <FieldLabel htmlFor="entry-username">{t('fieldUsername')}</FieldLabel>
        <Input id="entry-username" autoComplete="off" value={draft.username} onChange={/** Updates the username. @param event - The change event. */ (event) => update({ username: event.target.value })} />
      </Field>
      <Field>
        <FieldLabel htmlFor="entry-password">{t('fieldPassword')}</FieldLabel>
        <div className="flex gap-1.5">
          <Input id="entry-password" type={showPassword ? 'text' : 'password'} autoComplete="off" className="font-mono" value={draft.password} onChange={/** Updates the password. @param event - The change event. */ (event) => update({ password: event.target.value })} />
          <Button type="button" variant="outline" size="icon" className="shrink-0" onClick={/** Shows or hides the password. */ () => setShowPassword(!showPassword)} aria-label={showPassword ? t('hide') : t('show')} title={showPassword ? t('hide') : t('show')}>
            {showPassword ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
          <Button type="button" variant="outline" size="icon" className="shrink-0" aria-label={t('generate')} title={t('generate')} onClick={/** Fills in a new random password. */ () => {
            update({ password: generatePassword({ length: 20, sets: ['lower', 'upper', 'digits', 'symbols'], avoidLookAlikes: true }) });
            setShowPassword(true);
          }}>
            <DicesIcon />
          </Button>
        </div>
      </Field>
      <Field>
        <FieldLabel htmlFor="entry-url">{t('fieldUrl')}</FieldLabel>
        <Input id="entry-url" type="url" value={draft.url} onChange={/** Updates the website. @param event - The change event. */ (event) => update({ url: event.target.value })} />
      </Field>
      <Field>
        <FieldLabel htmlFor="entry-totp">{t('fieldTotp')}</FieldLabel>
        <div className="flex gap-1.5">
          <Input id="entry-totp" type={showTotp ? 'text' : 'password'} autoComplete="off" className="font-mono" value={draft.otp} onChange={/** Updates the TOTP secret. @param event - The change event. */ (event) => update({ otp: event.target.value })} />
          <Button type="button" variant="outline" size="icon" className="shrink-0" onClick={/** Shows or hides the secret. */ () => setShowTotp(!showTotp)} aria-label={showTotp ? t('hide') : t('show')} title={showTotp ? t('hide') : t('show')}>
            {showTotp ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
        </div>
        <FieldDescription>{t('totpHelp')}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="entry-notes">{t('fieldNotes')}</FieldLabel>
        <Textarea id="entry-notes" rows={3} value={draft.notes} onChange={/** Updates the notes. @param event - The change event. */ (event) => update({ notes: event.target.value })} />
      </Field>
      {note && <p role="status" className={`text-xs ${note.kind === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}>{note.text}</p>}
      <Button type="submit" disabled={busy || !vault}>{busy ? t('saving') : t('saveEntry')}</Button>
    </form>
  );
}
