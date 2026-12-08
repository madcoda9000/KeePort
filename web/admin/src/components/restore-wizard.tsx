import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArchiveRestoreIcon, ArrowLeftIcon, CircleAlertIcon, CircleCheckIcon, DownloadIcon, LoaderCircleIcon, TriangleAlertIcon } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { describeTrigger } from '@/lib/backup-status';
import {
  api,
  ApiError,
  type BackupFileInfo,
  type RestoreItemStatus,
  type RestoreLogMode,
  type RestorePreview,
  type RestoreSelection,
  type RestoreVaultItem
} from '@/lib/api';
import { formatSize } from '@/lib/format-size';
import { cn } from '@/lib/utils';
import { ACCENTS } from '@shared/accent';
import messages from '@/i18n/restore';
import sectionMessages from '@/i18n/settings-sections';
import { formatDateTime, translate } from '@shared/i18n/core';
import { translateServerMessage } from '@shared/i18n/messages/server-errors';
import { useT } from '@shared/i18n/react';

type Step = 'passphrase' | 'preparing' | 'preview' | 'restarting' | 'done';
type Mode = 'full' | 'selection';
type LogName = 'audit' | 'webdav' | 'email';

/** Catalog keys and badge colours of the item states. */
const STATUS: Record<RestoreItemStatus, { label: keyof typeof messages.en; className: string }> = {
  new: { label: 'statusNew', className: ACCENTS.emerald.badge },
  changed: { label: 'statusChanged', className: ACCENTS.amber.badge },
  unchanged: { label: 'statusUnchanged', className: '' },
  removed: { label: 'statusRemoved', className: 'border-destructive/40 bg-destructive/10 text-destructive' },
  kept: { label: 'statusKept', className: ACCENTS.sky.badge }
};

/** Catalog keys of what can differ for an account or a vault. */
const CHANGES: Record<string, keyof typeof messages.en> = {
  role: 'changeRole',
  disabled: 'changeDisabled',
  email: 'changeEmail',
  password: 'changePassword',
  mfa: 'changeMfa',
  passkeys: 'changePasskeys',
  appPasswords: 'changeAppPasswords',
  permissions: 'changePermissions',
  language: 'changeLanguage',
  content: 'changeContent',
  name: 'changeName',
  deleted: 'changeDeleted'
};

/** The settings areas the stored setting names belong to, as keys of the settings menu. */
const SETTING_AREAS: [prefix: string, area: keyof typeof sectionMessages.en][] = [
  ['email_settings', 'email'],
  ['mfa_settings', 'twoFactor'],
  ['share_settings', 'sharing'],
  ['rate_limits', 'rateLimits'],
  ['version_', 'versions'],
  ['update_', 'updates'],
  ['audit_', 'audit'],
  ['backup_', 'backups']
];

/** Catalog keys of the logs. */
const LOGS: Record<LogName, keyof typeof messages.en> = { audit: 'logAudit', webdav: 'logWebDav', email: 'logEmail' };

/**
 * Describes the changes of an item in words.
 * @param changes - The change names from the server.
 */
function describeChanges(changes: string[]) {
  return changes.map(/**
   * Translates one change.
   * @param change - The change name.
   */ (change) => (CHANGES[change] ? translate(messages, CHANGES[change]) : change)).join(', ');
}

/**
 * Names the settings area of a stored setting, e.g. "E-mail" for "email_settings.host".
 * @param key - The setting name.
 */
function settingArea(key: string) {
  const match = SETTING_AREAS.find(/**
   * Finds the area by prefix.
   * @param entry - Prefix and area.
   */ ([prefix]) => key.startsWith(prefix));
  return match ? translate(sectionMessages, match[1]) : '';
}

/**
 * A badge for the state of an item.
 * @param props - The state.
 */
function StatusBadge({ status }: { status: RestoreItemStatus }) {
  const t = useT(messages);
  return <Badge variant="outline" className={STATUS[status].className}>{t(STATUS[status].label)}</Badge>;
}

/**
 * One card of the preview with an optional "restore this" switch in its header.
 * @param props - Title, description, optional switch and content.
 */
function Section({ title, description, toggle, children }: { title: string; description?: string; toggle?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {toggle && <CardAction>{toggle}</CardAction>}
      </CardHeader>
      <CardContent className="px-0">{children}</CardContent>
    </Card>
  );
}

/**
 * The restore of one backup: asks for the passphrase if needed, decrypts and checks the backup on the server, shows
 * what a complete or partial restore would add, overwrite or remove, and starts it after the account password is
 * confirmed. KeePort then restarts; the wizard waits and reports when it is back.
 * @param props - The backup, whether a passphrase is configured, and what closing does.
 */
export function RestoreWizard({ backup, passphraseConfigured, onClose }: { backup: BackupFileInfo; passphraseConfigured: boolean; onClose: () => void }) {
  const t = useT(messages);
  const needsPassphrase = !passphraseConfigured || !backup.matchesPassphrase;
  const [step, setStep] = useState<Step>(needsPassphrase ? 'passphrase' : 'preparing');
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [mode, setMode] = useState<Mode>('full');
  const [users, setUsers] = useState<Set<string>>(new Set());
  const [vaults, setVaults] = useState<Map<string, 'overwrite' | 'copy'>>(new Map());
  const [settings, setSettings] = useState(false);
  const [shares, setShares] = useState(false);
  const [logs, setLogs] = useState<Record<LogName, RestoreLogMode>>({ audit: 'keep', webdav: 'keep', email: 'keep' });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [restartFailed, setRestartFailed] = useState(false);
  const started = useRef(false);

  /**
   * Prepares the restore on the server and shows the preview.
   * @param secret - The passphrase, if it was entered.
   */
  async function prepare(secret?: string) {
    setError(null);
    setStep('preparing');
    try {
      setPreview(await api.prepareRestore(backup.name, secret));
      setStep('preview');
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : undefined;
      setError(code === 'wrong_passphrase' ? t('wrongPassphrase') : code === 'passphrase_required' ? t('passphraseRequired')
        : cause instanceof ApiError ? translateServerMessage(cause.message) : t('prepareFailed'));
      setStep(code === 'wrong_passphrase' || code === 'passphrase_required' || needsPassphrase ? 'passphrase' : 'preview');
    }
  }

  /** Prepares right away when the configured passphrase opens the backup; runs once when the wizard opens. */
  useEffect(() => {
    if (started.current || needsPassphrase) return;
    started.current = true;
    void prepare();
  });

  /** While KeePort restarts, asks every two seconds whether it is back. */
  useEffect(() => {
    if (step !== 'restarting') return;
    const startedAt = Date.now();
    let stopped = false;
    /** Asks once and plans the next attempt. */
    async function poll() {
      try {
        const overview = await api.getBackups();
        if (!overview.status.restarting && Date.now() - startedAt > 2000) {
          setStep('done');
          return;
        }
      } catch {
        // KeePort is still restarting.
      }
      if (Date.now() - startedAt > 3 * 60 * 1000) setRestartFailed(true);
      if (!stopped) window.setTimeout(/** Asks again. */ () => void poll(), 2000);
    }
    void poll();
    return /** Stops asking. */ () => { stopped = true; };
  }, [step]);

  /** Discards the prepared restore and closes the wizard. */
  function cancel() {
    if (preview) void api.discardRestore(preview.token).catch(/** Removed by the daily clean-up otherwise. */ () => undefined);
    onClose();
  }

  const selection: RestoreSelection = useMemo(() => ({
    users: [...users],
    vaults: [...vaults].map(/**
     * Converts one chosen vault.
     * @param entry - Key and mode.
     */ ([key, vaultMode]) => ({ key, mode: vaultMode })),
    settings,
    shares,
    auditLog: logs.audit,
    webDavLog: logs.webdav,
    emailLog: logs.email
  }), [users, vaults, settings, shares, logs]);

  const nothingSelected = mode === 'selection' && selection.users.length === 0 && selection.vaults.length === 0 && !settings && !shares &&
    logs.audit === 'keep' && logs.webdav === 'keep' && logs.email === 'keep';

  /**
   * Starts the restore after the confirmation; KeePort restarts.
   * @param password - The account password.
   */
  async function start(password: string) {
    if (!preview) return;
    await api.startRestore(preview.token, { mode, selection: mode === 'selection' ? selection : null, password });
    setConfirmOpen(false);
    setStep('restarting');
  }

  /** Builds a CSV of the preview, for the records, and downloads it. */
  function exportCsv() {
    if (!preview) return;
    const rows: string[][] = [[t('csvArea'), t('csvName'), t('csvStatus'), t('csvDetails')]];
    for (const user of preview.users) rows.push([t('accountsTitle'), user.username, t(STATUS[user.status].label), describeChanges(user.changes)]);
    for (const vault of preview.vaults) {
      rows.push([t('vaultsTitle'), vault.name, t(STATUS[vault.status].label),
        [describeChanges(vault.changes), vault.newerNow ? t('newerNow') : ''].filter(Boolean).join('; ')]);
    }
    for (const setting of preview.settings) {
      rows.push([t('settingsTitle'), setting.key, t(STATUS[setting.status].label), setting.secret ? t('secretHidden') : `${setting.current ?? '–'} → ${setting.backup ?? '–'}`]);
    }
    for (const log of preview.logs) rows.push([t(LOGS[log.log]), '', '', t('logCounts', { current: log.currentCount, backup: log.backupCount })]);
    const csv = rows.map(/**
     * Formats one row.
     * @param row - The cells.
     */ (row) => row.map(/**
       * Quotes one cell; a leading = + - @ tab or CR gets an apostrophe, so a spreadsheet does not run it as a formula
       * (names and values come from the backup).
       * @param cell - The text.
       */ (cell) => `"${(/^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell).replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `keeport-restore-preview-${preview.createdAt.slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const header = (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="ghost" size="sm" onClick={cancel} disabled={step === 'restarting' || step === 'done'}>
        <ArrowLeftIcon /> {t('back')}
      </Button>
      <h2 className="text-lg font-semibold">{t('title', { date: formatDateTime(backup.createdAt) })}</h2>
    </div>
  );

  if (step === 'passphrase') {
    return (
      <>
        {header}
        <Card className="w-full max-w-xl">
          <CardHeader>
            <CardTitle>{t('passphraseTitle')}</CardTitle>
            <CardDescription>{passphraseConfigured ? t('passphraseOtherDescription') : t('passphraseDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4" onSubmit={/**
             * Prepares with the entered passphrase.
             * @param event - The form submission.
             */ (event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();
              if (passphrase) void prepare(passphrase);
            }}>
              {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
              <Field>
                <FieldLabel htmlFor="restore-passphrase">{t('passphrase')}</FieldLabel>
                <Input id="restore-passphrase" type="password" autoComplete="off" required autoFocus value={passphrase} onChange={/**
                 * Updates the passphrase.
                 * @param event - The input change event.
                 */ (event) => setPassphrase(event.target.value)} />
              </Field>
              <Button type="submit" className="w-fit">{t('open')}</Button>
            </form>
          </CardContent>
        </Card>
      </>
    );
  }

  if (step === 'preparing') {
    return (
      <>
        {header}
        <Card className="w-full max-w-xl">
          <CardContent className="flex items-center gap-3 py-2" role="status">
            <LoaderCircleIcon className="size-5 animate-spin text-primary" />
            <div>
              <div className="font-medium">{t('preparing')}</div>
              <div className="text-sm text-muted-foreground">{t('preparingDescription')}</div>
            </div>
          </CardContent>
        </Card>
      </>
    );
  }

  if (step === 'restarting' || step === 'done') {
    return (
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {step === 'done' ? <CircleCheckIcon className="size-5 text-emerald-600" /> : <LoaderCircleIcon className="size-5 animate-spin text-primary" />}
            {step === 'done' ? t('doneTitle') : t('restartingTitle')}
          </CardTitle>
          <CardDescription aria-live="polite">{step === 'done' ? t('doneDescription') : t('restartingDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {restartFailed && step === 'restarting' && (
            <Alert variant="destructive"><CircleAlertIcon /><AlertDescription>{t('restartSlow')}</AlertDescription></Alert>
          )}
          {step === 'done' && <Button className="w-fit" onClick={/** Reloads the admin console. */ () => window.location.reload()}>{t('reload')}</Button>}
        </CardContent>
      </Card>
    );
  }

  if (!preview) {
    return (
      <>
        {header}
        {error && <Alert variant="destructive"><CircleAlertIcon /><AlertDescription>{error}</AlertDescription></Alert>}
      </>
    );
  }

  const selectable = mode === 'selection';
  const selectableUsers = preview.users.filter(/**
   * Accounts that can be chosen.
   * @param user - One account.
   */ (user) => user.status === 'new' || user.status === 'changed' || user.status === 'unchanged');

  /**
   * Chooses or clears one vault, overwriting by default when it exists now.
   * @param vault - The vault.
   * @param checked - Whether it is chosen.
   */
  function toggleVault(vault: RestoreVaultItem, checked: boolean) {
    const next = new Map(vaults);
    if (checked) next.set(vault.key, vault.status === 'new' ? 'overwrite' : (vaults.get(vault.key) ?? 'overwrite'));
    else next.delete(vault.key);
    setVaults(next);
  }

  const counts = {
    newItems: preview.users.filter(/** New accounts. */ (u) => u.status === 'new').length + preview.vaults.filter(/** New vaults. */ (v) => v.status === 'new').length,
    changed: preview.users.filter(/** Changed accounts. */ (u) => u.status === 'changed').length + preview.vaults.filter(/** Changed vaults. */ (v) => v.status === 'changed').length,
    removed: preview.users.filter(/** Removed accounts. */ (u) => u.status === 'removed').length + preview.vaults.filter(/** Removed vaults. */ (v) => v.status === 'removed').length,
    newer: preview.vaults.filter(/** Vaults newer now. */ (v) => v.newerNow).length
  };

  return (
    <>
      {header}
      {error && <Alert variant="destructive"><CircleAlertIcon /><AlertDescription>{error}</AlertDescription></Alert>}

      <Card>
        <CardHeader>
          <CardTitle>{t('whatIfTitle')}</CardTitle>
          <CardDescription>
            {t('whatIfDescription', { version: preview.keePortVersion, trigger: describeTrigger(preview.trigger), file: preview.fileName })}
          </CardDescription>
          <CardAction>
            <Button variant="outline" size="sm" onClick={exportCsv}><DownloadIcon /> {t('exportCsv')}</Button>
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('modeLabel')}>
            <Button variant={mode === 'full' ? 'default' : 'outline'} aria-pressed={mode === 'full'} onClick={/** Chooses the complete restore. */ () => setMode('full')}>
              {t('modeFull')}
            </Button>
            <Button variant={mode === 'selection' ? 'default' : 'outline'} aria-pressed={mode === 'selection'} onClick={/** Chooses the partial restore. */ () => setMode('selection')}>
              {t('modeSelection')}
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">{mode === 'full' ? t('modeFullDescription') : t('modeSelectionDescription')}</p>
          <ul className="flex flex-wrap gap-2 text-sm">
            <li><Badge variant="outline" className={ACCENTS.emerald.badge}>{t('countNew', { count: counts.newItems })}</Badge></li>
            <li><Badge variant="outline" className={ACCENTS.amber.badge}>{t('countChanged', { count: counts.changed })}</Badge></li>
            {mode === 'full' && <li><Badge variant="outline" className={STATUS.removed.className}>{t('countRemoved', { count: counts.removed })}</Badge></li>}
          </ul>
          <Alert>
            <CircleCheckIcon />
            <AlertDescription>{t('keptNote', { name: preview.keptUser })}</AlertDescription>
          </Alert>
          {counts.newer > 0 && (
            <Alert variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>{t('newerTitle')}</AlertTitle>
              <AlertDescription>{t('newerDescription', { count: counts.newer })}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      <Section
        title={t('accountsTitle')}
        description={selectable ? t('accountsSelectionDescription') : t('accountsFullDescription')}
        toggle={selectable && selectableUsers.length > 0 && (
          <Button variant="outline" size="sm" onClick={/** Chooses all or none. */ () => setUsers(users.size === selectableUsers.length ? new Set() : new Set(selectableUsers.map(/** Key. */ (u) => u.key)))}>
            {users.size === selectableUsers.length ? t('selectNone') : t('selectAll')}
          </Button>
        )}
      >
        <Table aria-label={t('accountsTitle')}>
          <TableHeader className="bg-muted/45">
            <TableRow>
              {selectable && <TableHead scope="col" className="w-10 ps-6"><span className="sr-only">{t('restoreThis')}</span></TableHead>}
              <TableHead scope="col" className={cn(!selectable && 'ps-6')}>{t('account')}</TableHead>
              <TableHead scope="col">{t('state')}</TableHead>
              <TableHead scope="col" className="pe-6">{t('differences')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {preview.users.map(/**
             * Shows one account.
             * @param user - The account.
             */ (user) => {
              const canSelect = selectable && selectableUsers.includes(user);
              const shownStatus: RestoreItemStatus = selectable && user.status === 'removed' ? 'unchanged' : user.status;
              return (
                <TableRow key={`${user.status}-${user.key}`} className={cn(user.status === 'unchanged' && 'text-muted-foreground')}>
                  {selectable && (
                    <TableCell className="ps-6">
                      {canSelect && (
                        <Checkbox
                          aria-label={t('restoreItem', { name: user.username })}
                          checked={users.has(user.key)}
                          onCheckedChange={/**
                           * Chooses or clears the account.
                           * @param checked - The new state.
                           */ (checked) => {
                            const next = new Set(users);
                            if (checked === true) next.add(user.key);
                            else next.delete(user.key);
                            setUsers(next);
                          }}
                        />
                      )}
                    </TableCell>
                  )}
                  <TableCell className={cn(!selectable && 'ps-6')}>
                    <div className="font-medium text-foreground">{user.username}</div>
                    <div className="text-xs text-muted-foreground">
                      {[user.role === 'Admin' ? t('roleAdmin') : t('roleUser'), user.email, user.mfa ? t('withMfa') : null,
                        user.appPasswords ? t('appPasswordCount', { count: user.appPasswords }) : null].filter(Boolean).join(' · ')}
                    </div>
                  </TableCell>
                  <TableCell>{selectable && user.status === 'removed' ? <Badge variant="outline">{t('statusStays')}</Badge> : <StatusBadge status={shownStatus} />}</TableCell>
                  <TableCell className="pe-6 text-sm">{user.status === 'kept' ? t('keptDetail') : describeChanges(user.changes)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Section>

      <Section title={t('vaultsTitle')} description={selectable ? t('vaultsSelectionDescription') : t('vaultsFullDescription')}>
        {preview.vaults.length === 0 ? (
          <p className="px-6 text-sm text-muted-foreground">{t('noVaults')}</p>
        ) : (
          <Table aria-label={t('vaultsTitle')}>
            <TableHeader className="bg-muted/45">
              <TableRow>
                {selectable && <TableHead scope="col" className="w-10 ps-6"><span className="sr-only">{t('restoreThis')}</span></TableHead>}
                <TableHead scope="col" className={cn(!selectable && 'ps-6')}>{t('vault')}</TableHead>
                <TableHead scope="col">{t('state')}</TableHead>
                <TableHead scope="col">{t('now')}</TableHead>
                <TableHead scope="col">{t('inBackup')}</TableHead>
                <TableHead scope="col" className="pe-6">{selectable ? t('how') : t('differences')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {preview.vaults.map(/**
               * Shows one vault.
               * @param vault - The vault.
               */ (vault) => {
                const canSelect = selectable && vault.status !== 'removed';
                const chosen = vaults.get(vault.key);
                return (
                  <TableRow key={`${vault.status}-${vault.key}`} className={cn(vault.status === 'unchanged' && 'text-muted-foreground')}>
                    {selectable && (
                      <TableCell className="ps-6">
                        {canSelect && (
                          <Checkbox
                            aria-label={t('restoreItem', { name: vault.name })}
                            checked={chosen !== undefined}
                            onCheckedChange={/**
                             * Chooses or clears the vault.
                             * @param checked - The new state.
                             */ (checked) => toggleVault(vault, checked === true)}
                          />
                        )}
                      </TableCell>
                    )}
                    <TableCell className={cn(!selectable && 'ps-6')}>
                      <div className="font-medium text-foreground">{vault.name}</div>
                      <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                        {vault.deleted && <span>{t('inRecycleBin')}</span>}
                        {vault.versions > 0 && <span>{t('versionCount', { count: vault.versions })}</span>}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {selectable && vault.status === 'removed' ? <Badge variant="outline">{t('statusStays')}</Badge> : <StatusBadge status={vault.status} />}
                        {vault.newerNow && <Badge variant="destructive">{t('newerNow')}</Badge>}
                      </div>
                      {selectable && vault.changes.length > 0 && <div className="mt-1 text-xs text-muted-foreground">{describeChanges(vault.changes)}</div>}
                    </TableCell>
                    <TableCell className="text-sm">
                      {vault.currentRevision !== null ? (
                        <>{t('revision', { revision: vault.currentRevision })}<div className="text-xs text-muted-foreground">{vault.currentUpdatedAt && formatDateTime(vault.currentUpdatedAt)} · {vault.currentSize !== null && formatSize(vault.currentSize)}</div></>
                      ) : '–'}
                    </TableCell>
                    <TableCell className="text-sm">
                      {vault.backupRevision !== null ? (
                        <>{t('revision', { revision: vault.backupRevision })}<div className="text-xs text-muted-foreground">{vault.backupUpdatedAt && formatDateTime(vault.backupUpdatedAt)} · {vault.backupSize !== null && formatSize(vault.backupSize)}</div></>
                      ) : '–'}
                    </TableCell>
                    <TableCell className="pe-6 text-sm">
                      {selectable && canSelect && vault.status !== 'new' ? (
                        <NativeSelect
                          aria-label={t('howFor', { name: vault.name })}
                          disabled={chosen === undefined}
                          value={chosen ?? 'overwrite'}
                          onChange={/**
                           * Chooses overwriting or a copy.
                           * @param event - The change event.
                           */ (event) => setVaults(new Map(vaults).set(vault.key, event.target.value as 'overwrite' | 'copy'))}
                        >
                          <NativeSelectOption value="overwrite">{t('modeOverwrite')}</NativeSelectOption>
                          <NativeSelectOption value="copy">{t('modeCopy')}</NativeSelectOption>
                        </NativeSelect>
                      ) : selectable ? (vault.status === 'new' ? t('modeAdd') : '') : describeChanges(vault.changes)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section
        title={t('settingsTitle')}
        description={preview.settings.length === 0 ? t('settingsSame') : t('settingsDescription', { count: preview.unchangedSettings })}
        toggle={selectable && preview.settings.length > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={settings} onCheckedChange={/**
             * Chooses the settings.
             * @param checked - The new state.
             */ (checked) => setSettings(checked === true)} />
            {t('restoreSettings')}
          </label>
        )}
      >
        {preview.settings.length > 0 && (
          <Table aria-label={t('settingsTitle')}>
            <TableHeader className="bg-muted/45">
              <TableRow>
                <TableHead scope="col" className="ps-6">{t('setting')}</TableHead>
                <TableHead scope="col">{t('now')}</TableHead>
                <TableHead scope="col" className="pe-6">{t('inBackup')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {preview.settings.map(/**
               * Shows one setting.
               * @param setting - The setting.
               */ (setting) => (
                <TableRow key={setting.key}>
                  <TableCell className="ps-6">
                    <div className="text-sm font-medium">{settingArea(setting.key)}</div>
                    <div className="font-mono text-xs text-muted-foreground">{setting.key}</div>
                  </TableCell>
                  <TableCell className="max-w-56 font-mono text-xs break-all">{setting.secret ? t('secretHidden') : setting.current ?? '–'}</TableCell>
                  <TableCell className="max-w-56 pe-6 font-mono text-xs break-all">{setting.secret ? t('secretHidden') : setting.backup ?? '–'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section
        title={t('sharesTitle')}
        description={t('sharesDescription', { added: preview.shares.new, same: preview.shares.unchanged, removed: preview.shares.removed })}
        toggle={selectable && preview.shares.new > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={shares} onCheckedChange={/**
             * Chooses the secret links.
             * @param checked - The new state.
             */ (checked) => setShares(checked === true)} />
            {t('restoreShares')}
          </label>
        )}
      >{null}</Section>

      <Section title={t('logsTitle')} description={selectable ? t('logsSelectionDescription') : t('logsFullDescription')}>
        <Table aria-label={t('logsTitle')}>
          <TableHeader className="bg-muted/45">
            <TableRow>
              <TableHead scope="col" className="ps-6">{t('log')}</TableHead>
              <TableHead scope="col">{t('now')}</TableHead>
              <TableHead scope="col">{t('inBackup')}</TableHead>
              {selectable && <TableHead scope="col" className="pe-6">{t('how')}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {preview.logs.map(/**
             * Shows one log.
             * @param log - The log.
             */ (log) => (
              <TableRow key={log.log}>
                <TableCell className="ps-6 font-medium">{t(LOGS[log.log])}</TableCell>
                <TableCell className="text-sm">
                  {t('entries', { count: log.currentCount })}
                  {log.currentFrom && log.currentTo && <div className="text-xs text-muted-foreground">{formatDateTime(log.currentFrom, { dateStyle: 'short' })} – {formatDateTime(log.currentTo, { dateStyle: 'short' })}</div>}
                </TableCell>
                <TableCell className={cn('text-sm', !selectable && 'pe-6')}>
                  {t('entries', { count: log.backupCount })}
                  {log.backupFrom && log.backupTo && <div className="text-xs text-muted-foreground">{formatDateTime(log.backupFrom, { dateStyle: 'short' })} – {formatDateTime(log.backupTo, { dateStyle: 'short' })}</div>}
                </TableCell>
                {selectable && (
                  <TableCell className="pe-6">
                    <NativeSelect
                      aria-label={t('howFor', { name: t(LOGS[log.log]) })}
                      value={logs[log.log]}
                      onChange={/**
                       * Chooses how to restore the log.
                       * @param event - The change event.
                       */ (event) => setLogs({ ...logs, [log.log]: event.target.value as RestoreLogMode })}
                    >
                      <NativeSelectOption value="keep">{t('logKeep')}</NativeSelectOption>
                      <NativeSelectOption value="merge">{t('logMerge')}</NativeSelectOption>
                      <NativeSelectOption value="replace">{t('logReplace')}</NativeSelectOption>
                    </NativeSelect>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      {mode === 'full' && (
        <Alert>
          <CircleAlertIcon />
          <AlertDescription>{t('fullFilesNote')}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={nothingSelected} onClick={/** Asks for the confirmation. */ () => setConfirmOpen(true)}>
          <ArchiveRestoreIcon /> {mode === 'full' ? t('startFull') : t('startSelection')}
        </Button>
        <Button variant="outline" onClick={cancel}>{t('cancel')}</Button>
        {nothingSelected && <span className="text-sm text-muted-foreground">{t('nothingSelected')}</span>}
      </div>

      <ConfirmDialog
        key={confirmOpen ? 'open' : 'closed'}
        open={confirmOpen}
        mode={mode}
        summary={mode === 'full'
          ? t('confirmFull', { added: counts.newItems, changed: counts.changed, removed: counts.removed })
          : t('confirmSelection', { users: selection.users.length, vaults: selection.vaults.length })}
        onOpenChange={setConfirmOpen}
        onConfirm={start}
      />
    </>
  );
}

/**
 * Asks for the account password and the confirmation word before a restore.
 * @param props - Whether it is open, the kind of restore, a summary, and what confirming and closing do.
 */
function ConfirmDialog({ open, mode, summary, onOpenChange, onConfirm }: {
  open: boolean;
  mode: Mode;
  summary: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: (password: string) => Promise<void>;
}) {
  const t = useT(messages);
  const [password, setPassword] = useState('');
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const expected = t('confirmWord');

  /**
   * Starts the restore.
   * @param event - The form submission.
   */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (word.trim().toLocaleUpperCase() !== expected.toLocaleUpperCase()) {
      setError(t('confirmWordWrong', { word: expected }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(password);
    } catch (cause) {
      setError(cause instanceof ApiError && cause.code === 'wrong_password' ? t('wrongPassword')
        : cause instanceof ApiError ? translateServerMessage(cause.message) : t('startFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={/**
     * Closes unless a restore is starting.
     * @param next - Whether it stays open.
     */ (next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent>
        <form className="grid gap-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{mode === 'full' ? t('confirmFullTitle') : t('confirmSelectionTitle')}</DialogTitle>
            <DialogDescription>{summary} {t('confirmRestart')}</DialogDescription>
          </DialogHeader>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="restore-password">{t('accountPassword')}</FieldLabel>
              <Input id="restore-password" type="password" autoComplete="current-password" required value={password} disabled={busy} onChange={/**
               * Updates the password.
               * @param event - The input change event.
               */ (event) => setPassword(event.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="restore-word">{t('confirmWordLabel', { word: expected })}</FieldLabel>
              <Input id="restore-word" autoComplete="off" required value={word} disabled={busy} onChange={/**
               * Updates the confirmation word.
               * @param event - The input change event.
               */ (event) => setWord(event.target.value)} />
              <FieldDescription>{t('confirmWordHelp')}</FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={/** Closes the dialog. */ () => onOpenChange(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="destructive" disabled={busy}>
              {busy ? <LoaderCircleIcon className="animate-spin" /> : <ArchiveRestoreIcon />} {busy ? t('starting') : t('confirmButton')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
