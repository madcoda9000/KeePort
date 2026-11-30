import { useEffect, useState, type FormEvent } from 'react';
import { ExternalLinkIcon, RefreshCwIcon } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { api, type UpdateInfo } from '@/lib/api';
import messages from '@/i18n/update-settings';
import { formatDateTime, formatRelative, translate } from '@shared/i18n/core';
import { useT } from '@shared/i18n/react';

/** The settings area "Updates": turns the check and the vault notice on or off, shows the last result and checks by hand. */
export function UpdateSettingsPanel() {
  const t = useT(messages);
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [draft, setDraft] = useState<{ enabled: boolean; showInVault: boolean } | null>(null);
  const [busy, setBusy] = useState<'save' | 'check' | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  /** Loads the state on mount, aborting an obsolete request. */
  useEffect(() => {
    const controller = new AbortController();
    void api.getUpdate(controller.signal).then(
      /**
       * Shows the stored settings and the last result.
       * @param result - The update state returned by the Admin API.
       */
      (result) => {
        if (controller.signal.aborted) return;
        setInfo(result);
        setDraft({ enabled: result.enabled, showInVault: result.showInVault });
      },
      /**
       * Reports a loading error unless the request was aborted.
       * @param error - The caught error to inspect.
       */
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setMessage({ text: error instanceof Error ? error.message : translate(messages, 'loadFailed'), error: true });
        }
      }
    );
    return /** Aborts the pending request when the effect is cleaned up. */ () => controller.abort();
  }, []);

  /**
   * Saves the switches.
   * @param event - The form submission event.
   */
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy) return;
    setBusy('save');
    setMessage(null);
    try {
      const result = await api.updateUpdateSettings(draft);
      setInfo(result);
      setDraft({ enabled: result.enabled, showInVault: result.showInVault });
      setMessage({ text: t('saved'), error: false });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : t('saveFailed'), error: true });
    } finally {
      setBusy(null);
    }
  }

  /** Asks GitHub right away and shows the result. */
  async function checkNow() {
    if (busy) return;
    setBusy('check');
    setMessage(null);
    try {
      setInfo(await api.checkForUpdates());
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : t('checkFailed'), error: true });
    } finally {
      setBusy(null);
    }
  }

  const active = info !== null && info.enabled && !info.lockedByServer;
  return (
    <Card className="w-full max-w-xl">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5">
        {message && (
          <Alert variant={message.error ? 'destructive' : 'default'}>
            <AlertDescription>{message.text}</AlertDescription>
          </Alert>
        )}
        {info === null || draft === null ? (
          !message && <p role="status" className="text-sm text-muted-foreground">{t('loading')}</p>
        ) : (
          <>
            {info.lockedByServer && (
              <Alert>
                <AlertDescription>{t('lockedByServer')}</AlertDescription>
              </Alert>
            )}
            {active && <UpdateStatus info={info} />}
            <form className="grid gap-5" onSubmit={save}>
              <FieldGroup>
                <Field orientation="horizontal">
                  <Checkbox
                    id="update-enabled"
                    aria-describedby="update-enabled-help"
                    checked={draft.enabled}
                    disabled={busy !== null || info.lockedByServer}
                    onCheckedChange={/**
                     * Turns the check on or off.
                     * @param checked - The new checkbox state.
                     */ (checked) => setDraft({ ...draft, enabled: checked === true })}
                  />
                  <div className="grid gap-1">
                    <FieldLabel htmlFor="update-enabled" className="font-normal">{t('enabled')}</FieldLabel>
                    <FieldDescription id="update-enabled-help">{t('enabledHelp')}</FieldDescription>
                  </div>
                </Field>
                <Field orientation="horizontal">
                  <Checkbox
                    id="update-vault"
                    aria-describedby="update-vault-help"
                    checked={draft.showInVault}
                    disabled={busy !== null || info.lockedByServer || !draft.enabled}
                    onCheckedChange={/**
                     * Turns the notice in the web vault on or off.
                     * @param checked - The new checkbox state.
                     */ (checked) => setDraft({ ...draft, showInVault: checked === true })}
                  />
                  <div className="grid gap-1">
                    <FieldLabel htmlFor="update-vault" className="font-normal">{t('showInVault')}</FieldLabel>
                    <FieldDescription id="update-vault-help">{t('showInVaultHelp')}</FieldDescription>
                  </div>
                </Field>
              </FieldGroup>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy !== null || info.lockedByServer}>{busy === 'save' ? t('saving') : t('save')}</Button>
                <Button type="button" variant="outline" disabled={busy !== null || !active} onClick={checkNow}>
                  <RefreshCwIcon className={busy === 'check' ? 'animate-spin motion-reduce:animate-none' : undefined} />
                  {busy === 'check' ? t('checking') : t('checkNow')}
                </Button>
              </div>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The result of the last check: up to date, a new version with its link, or the last error.
 * @param props - The update state.
 */
function UpdateStatus({ info }: { info: UpdateInfo }) {
  const t = useT(messages);
  return (
    <div role="status" className="grid gap-1 rounded-lg border bg-muted/40 p-3 text-sm">
      <p className="font-medium">
        {info.latest
          ? t('statusAvailable', { latest: info.latest, current: info.current })
          : info.checkedAt ? t('statusUpToDate', { current: info.current }) : t('statusNever')}
      </p>
      {info.checkedAt && <p className="text-muted-foreground">{t('lastCheck', { when: formatDateTime(info.checkedAt) })}</p>}
      {info.lastError && info.lastAttemptAt && (
        <p className="text-destructive">{t('lastError', { when: formatRelative(info.lastAttemptAt), error: info.lastError })}</p>
      )}
      {info.latest && info.releaseUrl && (
        <a className="w-fit text-primary underline-offset-4 hover:underline" href={info.releaseUrl} target="_blank" rel="noopener noreferrer">
          {t('whatsNew')} <ExternalLinkIcon className="inline size-3.5 align-[-2px]" aria-hidden />
        </a>
      )}
    </div>
  );
}
