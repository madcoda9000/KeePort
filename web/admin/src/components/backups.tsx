import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArchiveRestoreIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  DownloadIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  PlayIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UploadIcon
} from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RestoreWizard } from '@/components/restore-wizard';
import { api, ApiError, type BackupFileInfo, type BackupOverview, type BackupRun } from '@/lib/api';
import { backupHints, backupProblems, describeTrigger } from '@/lib/backup-status';
import { formatSize } from '@/lib/format-size';
import { cn } from '@/lib/utils';
import { ACCENTS } from '@shared/accent';
import messages from '@/i18n/backups';
import { formatDateTime, formatRelative, translate } from '@shared/i18n/core';
import { translateServerMessage } from '@shared/i18n/messages/server-errors';
import { useT } from '@shared/i18n/react';

/**
 * The backup page of the admin console: state and problems, the daily schedule, the backup files with check, download,
 * delete and restore, uploading a backup from elsewhere, and the history of runs.
 */
export function BackupsPanel() {
  const t = useT(messages);
  const [overview, setOverview] = useState<BackupOverview | null>(null);
  const [draft, setDraft] = useState<{ time: string; days: string } | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<BackupFileInfo | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<BackupFileInfo | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  /**
   * Loads the overview; keeps the previous one on failure.
   * @param signal - Aborts the request.
   */
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await api.getBackups(signal);
      if (signal?.aborted) return;
      setOverview(next);
      setDraft(/**
       * Fills the form once with the stored schedule.
       * @param current - The current draft.
       */ (current) => current ?? { time: next.status.time, days: String(next.status.retentionDays) });
    } catch (error) {
      if (signal?.aborted) return;
      setMessage({ text: error instanceof Error ? error.message : t('loadFailed'), error: true });
    }
  }, [t]);

  /** Loads the overview when the page opens. */
  useEffect(() => {
    const controller = new AbortController();
    api.getBackups(controller.signal).then(
      /**
       * Shows the overview and fills the schedule form.
       * @param next - The overview.
       */
      (next) => {
        if (controller.signal.aborted) return;
        setOverview(next);
        setDraft({ time: next.status.time, days: String(next.status.retentionDays) });
      },
      /**
       * Reports a loading error unless the request was aborted.
       * @param error - The caught error.
       */
      (error: unknown) => {
        if (!controller.signal.aborted) setMessage({ text: error instanceof Error ? error.message : translate(messages, 'loadFailed'), error: true });
      }
    );
    return /** Cancels the pending request. */ () => controller.abort();
  }, []);

  const running = overview?.status.running ?? false;

  /** Follows a running backup or check until it ends, then shows its result. */
  useEffect(() => {
    if (!running && !waiting) return;
    const timer = window.setTimeout(/** Reloads the overview. */ () => {
      void load().then(/** Ends the waiting once nothing runs and drops the "started" notice. */ () => {
        setWaiting(false);
        setMessage(/**
         * Keeps errors, removes progress notices.
         * @param current - The shown message.
         */ (current) => (current && !current.error ? null : current));
      });
    }, 1500);
    return /** Stops the timer. */ () => window.clearTimeout(timer);
  }, [running, waiting, overview, load]);

  /**
   * Shows an error from the server, translated when it is a known one.
   * @param error - The caught error.
   * @param fallback - The catalog key of the general message.
   */
  function showError(error: unknown, fallback: keyof typeof messages.en) {
    setMessage({ text: error instanceof ApiError ? translateServerMessage(error.message) : t(fallback), error: true });
  }

  /** Starts a backup and follows it. */
  async function runNow() {
    setMessage(null);
    try {
      await api.runBackup();
      setWaiting(true);
      setMessage({ text: t('backupStarted'), error: false });
    } catch (error) {
      showError(error, 'runFailed');
    }
  }

  /**
   * Starts a complete check of a backup and follows it.
   * @param backup - The backup to check.
   */
  async function verify(backup: BackupFileInfo) {
    setMessage(null);
    try {
      await api.verifyBackup(backup.name);
      setWaiting(true);
      setMessage({ text: t('checkStarted', { name: backup.name }), error: false });
    } catch (error) {
      showError(error, 'checkFailed');
    }
  }

  /**
   * Deletes a backup file after confirmation.
   * @param backup - The backup to delete.
   */
  async function remove(backup: BackupFileInfo) {
    setMessage(null);
    try {
      await api.deleteBackup(backup.name);
      setMessage({ text: t('deleted', { name: backup.name }), error: false });
      await load();
    } catch (error) {
      showError(error, 'deleteFailed');
    }
  }

  /**
   * Uploads a backup from this computer and opens the restore for it.
   * @param file - The chosen file.
   */
  async function upload(file: File) {
    setMessage(null);
    setUploading(true);
    try {
      const { name } = await api.uploadBackup(file);
      const next = await api.getBackups();
      setOverview(next);
      const uploaded = next.backups.find(/**
       * Finds the uploaded file.
       * @param backup - One backup.
       */ (backup) => backup.name === name);
      if (uploaded) setRestoreTarget(uploaded);
    } catch (error) {
      showError(error, 'uploadFailed');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  /**
   * Saves the time and the retention.
   * @param event - The form submission.
   */
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    const days = Number(draft.days);
    if (!/^\d{2}:\d{2}$/.test(draft.time) || !Number.isInteger(days) || days < 1 || days > 3650) {
      setMessage({ text: t('settingsInvalid'), error: true });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const next = await api.updateBackupSettings({ time: draft.time, retentionDays: days });
      setOverview(next);
      setDraft({ time: next.status.time, days: String(next.status.retentionDays) });
      setMessage({ text: t('settingsSaved'), error: false });
    } catch (error) {
      showError(error, 'settingsSaveFailed');
    } finally {
      setSaving(false);
    }
  }

  if (restoreTarget && overview) {
    return (
      <RestoreWizard
        backup={restoreTarget}
        passphraseConfigured={overview.status.passphrase === 'ok'}
        onClose={/** Returns to the list and reloads it. */ () => {
          setRestoreTarget(null);
          void load();
        }}
      />
    );
  }

  const status = overview?.status;
  const problems = status ? backupProblems(status) : [];
  const hints = status ? backupHints(status) : [];

  return (
    <>
      {message && (
        <Alert variant={message.error ? 'destructive' : 'default'}>
          <AlertDescription>{message.text}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><ShieldCheckIcon className="size-4 text-primary" /> {t('title')}</CardTitle>
          <CardDescription>{t('description')}</CardDescription>
          <CardAction>
            <Button size="sm" disabled={!status || status.passphrase !== 'ok' || running || waiting} onClick={/** Starts a backup. */ () => void runNow()}>
              {running || waiting ? <LoaderCircleIcon className="animate-spin" /> : <PlayIcon />} {running || waiting ? t('running') : t('runNow')}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-4">
          {!status ? (
            !message && <p role="status" className="text-sm text-muted-foreground">{t('loading')}</p>
          ) : (
            <>
              {problems.length > 0 && (
                <Alert variant="destructive">
                  <CircleAlertIcon />
                  <AlertTitle>{t('problemsTitle')}</AlertTitle>
                  <AlertDescription>
                    <ul className="grid gap-1">{problems.map(/**
                     * Shows one problem.
                     * @param problem - The text.
                     */ (problem) => <li key={problem}>{problem}</li>)}</ul>
                  </AlertDescription>
                </Alert>
              )}
              {hints.length > 0 && (
                <Alert>
                  <CircleAlertIcon />
                  <AlertTitle>{t('hintsTitle')}</AlertTitle>
                  <AlertDescription>
                    <ul className="grid gap-1">{hints.map(/**
                     * Shows one hint.
                     * @param hint - The text.
                     */ (hint) => <li key={hint}>{hint}</li>)}</ul>
                  </AlertDescription>
                </Alert>
              )}
              <dl className="grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-[max-content_1fr]">
                <dt className="text-muted-foreground">{t('passphrase')}</dt>
                <dd>
                  {status.passphrase === 'ok'
                    ? <span className="inline-flex flex-wrap items-center gap-2"><Badge variant="outline" className={ACCENTS.emerald.badge}>{t('passphraseOk')}</Badge><span className="text-muted-foreground">{t('keyId', { id: status.keyId ?? '' })}</span></span>
                    : <Badge variant="destructive">{t(status.passphrase === 'missing' ? 'passphraseMissing' : status.passphrase === 'tooShort' ? 'passphraseTooShort' : 'passphraseUnreadable')}</Badge>}
                </dd>
                <dt className="text-muted-foreground">{t('folder')}</dt>
                <dd className="break-all">{status.directory}{status.storageSource && status.storageSource !== '/' && <span className="text-muted-foreground"> ({status.storageSource})</span>}{status.freeBytes !== null && <span className="text-muted-foreground"> · {t('free', { size: formatSize(status.freeBytes) })}</span>}</dd>
                <dt className="text-muted-foreground">{t('lastBackup')}</dt>
                <dd>{status.lastSuccess?.finishedAt ? `${formatDateTime(status.lastSuccess.finishedAt)} (${formatRelative(status.lastSuccess.finishedAt)})` : t('never')}</dd>
                <dt className="text-muted-foreground">{t('nextBackup')}</dt>
                <dd>{status.nextRunAt ? formatDateTime(status.nextRunAt) : t('off')}</dd>
              </dl>
            </>
          )}
        </CardContent>
      </Card>

      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle>{t('scheduleTitle')}</CardTitle>
          <CardDescription>{t('scheduleDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          {draft && status && (
            <form className="grid gap-5" onSubmit={save}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="backup-time">{t('time')}</FieldLabel>
                  <Input
                    id="backup-time"
                    type="time"
                    aria-describedby="backup-time-help"
                    required
                    disabled={saving}
                    value={draft.time}
                    className="w-40"
                    onChange={/**
                     * Updates the draft time.
                     * @param event - The input change event.
                     */ (event) => setDraft({ ...draft, time: event.target.value })}
                  />
                  <FieldDescription id="backup-time-help">{t('timeHelp', { zone: status.timeZone })}</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor="backup-days">{t('retention')}</FieldLabel>
                  <Input
                    id="backup-days"
                    type="number"
                    min={1}
                    max={3650}
                    step={1}
                    required
                    aria-describedby="backup-days-help"
                    disabled={saving}
                    value={draft.days}
                    className="w-40"
                    onChange={/**
                     * Updates the draft retention.
                     * @param event - The input change event.
                     */ (event) => setDraft({ ...draft, days: event.target.value })}
                  />
                  <FieldDescription id="backup-days-help">{t('retentionHelp')}</FieldDescription>
                </Field>
              </FieldGroup>
              <Button type="submit" className="w-fit" disabled={saving}>{saving ? t('saving') : t('save')}</Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('filesTitle')}</CardTitle>
          <CardDescription>{t('filesDescription')}</CardDescription>
          <CardAction className="flex gap-2">
            <input
              ref={fileInput}
              type="file"
              accept=".kpbak"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={/**
               * Uploads the chosen file.
               * @param event - The change event of the file input.
               */ (event) => {
                const file = event.target.files?.[0];
                if (file) void upload(file);
              }}
            />
            <Button variant="outline" size="sm" disabled={uploading} onClick={/** Opens the file chooser. */ () => fileInput.current?.click()}>
              {uploading ? <LoaderCircleIcon className="animate-spin" /> : <UploadIcon />} {uploading ? t('uploading') : t('upload')}
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label={t('refresh')} title={t('refresh')} onClick={/** Reloads the list. */ () => void load()}>
              <RefreshCwIcon />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="px-0">
          {overview && overview.backups.length === 0 ? (
            <p className="px-6 text-sm text-muted-foreground">{t('noBackups')}</p>
          ) : (
            <Table aria-label={t('filesTitle')}>
              <TableHeader className="bg-muted/45">
                <TableRow>
                  <TableHead scope="col" className="ps-6">{t('created')}</TableHead>
                  <TableHead scope="col">{t('size')}</TableHead>
                  <TableHead scope="col">{t('version')}</TableHead>
                  <TableHead scope="col">{t('check')}</TableHead>
                  <TableHead scope="col" className="pe-6 text-end">{t('actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {overview?.backups.map(/**
                 * Shows one backup file.
                 * @param backup - The backup.
                 */ (backup) => (
                  <TableRow key={backup.name}>
                    <TableCell className="ps-6">
                      <div className="font-medium">{formatDateTime(backup.createdAt)}</div>
                      <div className="text-xs break-all text-muted-foreground">{backup.name}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {backup.uploaded && <Badge variant="secondary">{t('uploaded')}</Badge>}
                        {!backup.matchesPassphrase && <Badge variant="outline" className={ACCENTS.amber.badge}>{t('otherPassphrase')}</Badge>}
                      </div>
                    </TableCell>
                    <TableCell>{formatSize(backup.size)}</TableCell>
                    <TableCell>{backup.keePortVersion}</TableCell>
                    <TableCell>
                      {backup.checkOk === null ? (
                        <span className="text-muted-foreground">{t('notChecked')}</span>
                      ) : (
                        <span className={cn('inline-flex items-center gap-1.5', backup.checkOk ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive')}>
                          {backup.checkOk ? <CircleCheckIcon className="size-4" /> : <CircleAlertIcon className="size-4" />}
                          {backup.checkOk ? t('checkOk') : t('checkBad')}
                          {backup.checkedAt && <span className="text-muted-foreground">· {formatRelative(backup.checkedAt)}</span>}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="pe-6">
                      <div className="flex items-center justify-end gap-1">
                        <Button variant="outline" size="sm" disabled={running || waiting} onClick={/** Opens the restore. */ () => setRestoreTarget(backup)}>
                          <ArchiveRestoreIcon /> {t('restore')}
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label={t('actionsFor', { name: backup.name })} title={t('actionsFor', { name: backup.name })}>
                              <EllipsisIcon />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="min-w-48">
                            <DropdownMenuItem disabled={running || waiting || !backup.matchesPassphrase} onSelect={/** Checks the backup. */ () => void verify(backup)}>
                              <ShieldCheckIcon /> {t('checkNow')}
                            </DropdownMenuItem>
                            <DropdownMenuItem asChild>
                              <a href={api.backupDownloadUrl(backup.name)} download={backup.name.split('/').pop()}>
                                <DownloadIcon /> {t('download')}
                              </a>
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onSelect={/** Asks before deleting. */ () => setDeleteTarget(backup)}>
                              <Trash2Icon /> {t('delete')}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('historyTitle')}</CardTitle>
          <CardDescription>{t('historyDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          {overview && overview.runs.length === 0 ? (
            <p className="px-6 text-sm text-muted-foreground">{t('noRuns')}</p>
          ) : (
            <Table aria-label={t('historyTitle')}>
              <TableHeader className="bg-muted/45">
                <TableRow>
                  <TableHead scope="col" className="ps-6">{t('started')}</TableHead>
                  <TableHead scope="col">{t('what')}</TableHead>
                  <TableHead scope="col">{t('result')}</TableHead>
                  <TableHead scope="col" className="pe-6">{t('details')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {overview?.runs.slice(0, 30).map(/**
                 * Shows one run.
                 * @param run - The run.
                 */ (run) => <RunRow key={run.id} run={run} />)}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={deleteTarget !== null} onOpenChange={/**
       * Closes the confirmation.
       * @param open - Whether it stays open.
       */ (open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('deleteDescription', { name: deleteTarget?.name ?? '' })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={/** Deletes after confirmation. */ () => { if (deleteTarget) void remove(deleteTarget); setDeleteTarget(null); }}>
              {t('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * One row of the history: when, what, the result and why it failed.
 * @param props - The run.
 */
function RunRow({ run }: { run: BackupRun }) {
  const t = useT(messages);
  const duration = run.finishedAt ? Math.max(0, Math.round((new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()) / 1000)) : null;
  return (
    <TableRow>
      <TableCell className="ps-6 whitespace-nowrap">{formatDateTime(run.startedAt)}</TableCell>
      <TableCell>
        <div>{run.kind === 'backup' ? t('kindBackup') : t('kindCheck')}</div>
        <div className="text-xs text-muted-foreground">{describeTrigger(run.trigger)}{run.actorName ? ` · ${run.actorName}` : ''}</div>
      </TableCell>
      <TableCell>
        {run.success === null ? (
          <Badge variant="secondary" className="gap-1"><LoaderCircleIcon className="animate-spin" /> {t('running')}</Badge>
        ) : run.success ? (
          <Badge variant="outline" className={ACCENTS.emerald.badge}>{t('ok')}</Badge>
        ) : (
          <Badge variant="destructive">{t('failed')}</Badge>
        )}
      </TableCell>
      <TableCell className="pe-6 text-sm">
        {run.error ? (
          <span className="text-destructive">{translateServerMessage(run.error)}</span>
        ) : (
          <span className="text-muted-foreground">
            {[run.fileName, run.size !== null ? formatSize(run.size) : null, duration !== null ? t('seconds', { count: duration }) : null].filter(Boolean).join(' · ')}
          </span>
        )}
      </TableCell>
    </TableRow>
  );
}
