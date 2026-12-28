import { useEffect, useState, type FormEvent } from 'react';
import { KeyboardIcon, KeyRoundIcon, PlugIcon } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { askBackground, loadSettings, requestHostAccess, saveSettings } from '@/lib/browser-api';
import { HostError } from '@/lib/messages';
import { normalizeServerUrl, permissionPattern, withDefaults, type Settings } from '@/lib/settings';
import { listVaults } from '@/lib/webdav';
import messages from '@/i18n/extension';
import { useT } from '@shared/i18n/react';

declare const __APP_VERSION__: string;

/** A message under the form. */
type Notice = { kind: 'ok' | 'error'; text: string } | null;

/** The options page: KeePort address, WebDAV credentials, default vault, lock time and clipboard. */
export default function App() {
  const t = useT(messages);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [vaults, setVaults] = useState<string[]>([]);
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const [shortcuts, setShortcuts] = useState<chrome.commands.Command[]>([]);

  useEffect(/** Loads the stored settings and the keyboard shortcuts the browser has set. */ () => {
    void loadSettings().then(setDraft);
    void chrome.commands.getAll().then(setShortcuts).catch(/** Not available: no list. */ () => setShortcuts([]));
  }, []);

  /**
   * Changes one value of the draft.
   * @param patch - The changed values.
   */
  const update = (patch: Partial<Settings>) => setDraft(/** Merges the change. @param current - The draft. */ (current) => (current ? { ...current, ...patch } : current));

  /**
   * Checks the address, asks the browser for access to it and lists the vaults with the app password.
   * @returns The checked settings, or null when something is wrong.
   */
  async function connect(): Promise<Settings | null> {
    if (!draft) return null;
    const checked = normalizeServerUrl(draft.serverUrl);
    if ('problem' in checked) {
      setNotice({ kind: 'error', text: t(`err_${checked.problem}` as 'err_empty') });
      return null;
    }
    const pattern = permissionPattern(checked.origin);
    // Asked straight from the click, before anything else is awaited; an already granted address does not ask again.
    const granted = await requestHostAccess(pattern);
    if (!granted) {
      setNotice({ kind: 'error', text: t('permissionDenied') });
      return null;
    }
    const settings = withDefaults({ ...draft, serverUrl: checked.origin, username: draft.username.trim() });
    try {
      const names = await listVaults(settings);
      setVaults(names);
      setNotice({ kind: 'ok', text: t('connectionOk', { count: names.length }) });
      return settings;
    } catch (error) {
      setNotice({ kind: 'error', text: t(`err_${error instanceof HostError ? error.code : 'unknown'}` as 'err_unknown') });
      return null;
    }
  }

  /** Tests the connection. */
  async function test() {
    setBusy('test');
    setNotice(null);
    await connect();
    setBusy(null);
  }

  /**
   * Saves after a successful connection test and locks unlocked vaults, so new credentials take effect.
   * @param event - The form submission.
   */
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy('save');
    setNotice(null);
    const settings = await connect();
    if (settings) {
      await saveSettings(settings);
      setDraft(settings);
      await askBackground({ target: 'background', type: 'settingsChanged' });
      setNotice({ kind: 'ok', text: t('saved') });
    }
    setBusy(null);
  }

  return (
    <main className="min-h-svh bg-muted/35 px-4 py-10">
      <div className="mx-auto grid max-w-xl gap-6">
        <header className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-lg bg-brand-gradient text-white shadow-sm" aria-hidden>
            <KeyRoundIcon className="size-4" />
          </span>
          <div>
            <h1 className="text-xl font-semibold">{t('settingsTitle')}</h1>
            <p className="font-mono text-xs text-muted-foreground">{t('version', { version: __APP_VERSION__ })}</p>
          </div>
        </header>
        <p className="text-sm text-muted-foreground">{t('settingsIntro')}</p>
        {!draft ? (
          <p className="text-sm text-muted-foreground">{t('loading')}</p>
        ) : (
          <form className="grid gap-6" onSubmit={save}>
            <Card>
              <CardHeader>
                <CardTitle>{t('connection')}</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="server-url">{t('serverUrl')}</FieldLabel>
                    <Input id="server-url" type="url" inputMode="url" placeholder="https://vault.example.com" value={draft.serverUrl} onChange={/**
                      * Updates the address.
                      * @param event - The change event.
                      */ (event) => update({ serverUrl: event.target.value })} />
                    <FieldDescription>{t('serverUrlHelp')}</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="webdav-user">{t('webdavUser')}</FieldLabel>
                    <Input id="webdav-user" autoComplete="off" value={draft.username} onChange={/**
                      * Updates the username.
                      * @param event - The change event.
                      */ (event) => update({ username: event.target.value })} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="app-password">{t('appPassword')}</FieldLabel>
                    <Input id="app-password" type="password" autoComplete="off" value={draft.appPassword} onChange={/**
                      * Updates the app password.
                      * @param event - The change event.
                      */ (event) => update({ appPassword: event.target.value })} />
                    <FieldDescription>{t('appPasswordHelp')}</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="default-vault">{t('defaultVault')}</FieldLabel>
                    <NativeSelect id="default-vault" value={draft.defaultVault} onChange={/**
                      * Picks the default vault.
                      * @param event - The change event.
                      */ (event) => update({ defaultVault: event.target.value })}>
                      <NativeSelectOption value="">{t('firstVault')}</NativeSelectOption>
                      {[...new Set([...vaults, ...(draft.defaultVault ? [draft.defaultVault] : [])])].map(/** One option. @param name - The vault file. */ (name) => (
                        <NativeSelectOption key={name} value={name}>{name}</NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Button type="button" variant="outline" className="w-fit" disabled={busy !== null} onClick={test}>
                    <PlugIcon /> {busy === 'test' ? t('testing') : t('testConnection')}
                  </Button>
                </FieldGroup>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>{t('security')}</CardTitle>
                <CardDescription>{t('lockHelp')}</CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="lock-minutes">{t('lockMinutes')}</FieldLabel>
                    <Input id="lock-minutes" type="number" min={1} max={1440} value={draft.lockMinutes} onChange={/**
                      * Updates the lock time.
                      * @param event - The change event.
                      */ (event) => update({ lockMinutes: Number(event.target.value) })} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="clipboard-seconds">{t('clipboardSeconds')}</FieldLabel>
                    <Input id="clipboard-seconds" type="number" min={0} max={600} value={draft.clipboardSeconds} onChange={/**
                      * Updates the clipboard time.
                      * @param event - The change event.
                      */ (event) => update({ clipboardSeconds: Number(event.target.value) })} />
                    <FieldDescription>{t('clipboardHelp')}</FieldDescription>
                  </Field>
                </FieldGroup>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><KeyboardIcon className="size-4" /> {t('shortcutsTitle')}</CardTitle>
                <CardDescription>{t('shortcutsHelp')}</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 text-sm">
                <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2">
                  {[['fill-login', t('shortcutFill')], ['_execute_action', t('shortcutPopup')]].map(/**
                    * One shortcut with what it does.
                    * @param item - The command's name and its description.
                    */ ([name, label]) => {
                      const key = shortcuts.find(/** The browser's entry. @param c - One command. */ (c) => c.name === name)?.shortcut;
                      return (
                        <div key={name} className="contents">
                          <dt>
                            <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">{key || t('shortcutNotSet')}</kbd>
                          </dt>
                          <dd>{label}</dd>
                        </div>
                      );
                    })}
                </dl>
                <p className="text-muted-foreground">
                  {t('shortcutsChange', { where: chrome.runtime.getURL('').startsWith('moz-extension:') ? t('shortcutsFirefox') : t('shortcutsChromium') })}
                </p>
              </CardContent>
            </Card>
            {notice && (
              <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'} role="status">
                <AlertDescription>{notice.text}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" className="w-fit" disabled={busy !== null}>{t('save')}</Button>
          </form>
        )}
      </div>
    </main>
  );
}
