import type { BackupStatus } from '@/lib/api';
import messages from '@/i18n/backups';
import { formatDateTime, formatRelative, translate } from '@shared/i18n/core';

/** Catalog keys of what started a run. */
const TRIGGERS: Record<string, keyof typeof messages.en> = {
  schedule: 'triggerSchedule',
  manual: 'triggerManual',
  beforeRestore: 'triggerBeforeRestore',
  weekly: 'triggerWeekly'
};

/**
 * Describes what started a run, in words.
 * @param trigger - The trigger from the server.
 */
export function describeTrigger(trigger: string) {
  const key = TRIGGERS[trigger];
  return key ? translate(messages, key) : trigger;
}

/**
 * Lists what keeps backups from working or makes them less safe, for the backup page and the dashboard.
 * @param status - The state of the backups.
 * @param now - The current time.
 */
export function backupProblems(status: BackupStatus, now: Date = new Date()): string[] {
  const problems: string[] = [];
  if (status.passphrase === 'missing') problems.push(translate(messages, 'problemNoPassphrase'));
  if (status.passphrase === 'tooShort') problems.push(translate(messages, 'problemShortPassphrase'));
  if (status.passphrase === 'fileUnreadable') problems.push(translate(messages, 'problemPassphraseFile'));
  if (!status.writable) problems.push(translate(messages, 'problemNotWritable', { folder: status.directory }));
  if (status.passphrase === 'ok' && status.lastRun?.success === false) {
    problems.push(translate(messages, 'problemLastFailed', { time: formatDateTime(status.lastRun.startedAt) }));
  }
  const lastSuccess = status.lastSuccess?.finishedAt ? new Date(status.lastSuccess.finishedAt) : null;
  if (status.passphrase === 'ok' && lastSuccess && now.getTime() - lastSuccess.getTime() > 2 * 24 * 3600 * 1000) {
    problems.push(translate(messages, 'problemTooOld', { when: formatRelative(lastSuccess, now) }));
  }
  return problems;
}

/**
 * Lists the weaker points of the backup folder: not a folder of the host, or on the same disk as the data.
 * @param status - The state of the backups.
 */
export function backupHints(status: BackupStatus): string[] {
  const hints: string[] = [];
  if (status.storageKind === 'notMounted') hints.push(translate(messages, 'hintNotMounted'));
  else if (status.storageKind === 'dockerVolume') hints.push(translate(messages, 'hintDockerVolume'));
  if (status.sameDiskAsData && status.storageKind !== 'notMounted') hints.push(translate(messages, 'hintSameDisk'));
  return hints;
}
