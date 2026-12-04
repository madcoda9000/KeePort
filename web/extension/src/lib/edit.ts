import * as kdbxweb from 'kdbxweb';
import { createHistoryLimit } from '../../../shared/kdbx/history-limit.ts';
import { storedOtpValue, totpUri } from '../../../shared/kdbx/totp.ts';
import { HostError } from './messages.ts';

/** The fields KeePort Connect can set on an entry; everything else on the entry stays as it is. */
export interface EntryDraft {
  title: string;
  username: string;
  password: string;
  url: string;
  notes: string;
  /** An otpauth:// address, a Base32 secret, or "" for no TOTP. */
  otp: string;
}

/** A new entry or a change to an existing one, as the popup sends it. */
export type EntryChange =
  | { kind: 'create'; groupId: string | null; draft: EntryDraft }
  | {
      kind: 'update';
      id: string;
      draft: EntryDraft;
      /** The fields as the popup showed them; if the server's entry differs, someone else changed it meanwhile. */
      base: EntryDraft;
    };

const historyLimit = createHistoryLimit(kdbxweb);

/**
 * Reads a field as text.
 * @param value - The field value.
 */
function text(value: kdbxweb.KdbxEntryField | undefined): string {
  if (value === undefined) return '';
  return value instanceof kdbxweb.ProtectedValue ? value.getText() : String(value);
}

/**
 * Reads the editable fields of an entry.
 * @param entry - The entry.
 */
export function readDraft(entry: kdbxweb.KdbxEntry): EntryDraft {
  return {
    title: text(entry.fields.get('Title')),
    username: text(entry.fields.get('UserName')),
    password: text(entry.fields.get('Password')),
    url: text(entry.fields.get('URL')),
    notes: text(entry.fields.get('Notes')),
    otp: text(entry.fields.get('otp'))
  };
}

/**
 * Whether two drafts hold the same values.
 * @param a - One draft.
 * @param b - The other draft.
 */
export function sameDraft(a: EntryDraft, b: EntryDraft): boolean {
  return (['title', 'username', 'password', 'url', 'notes', 'otp'] as const).every(/** Compares one field. @param key - The field. */ (key) => a[key] === b[key]);
}

/**
 * Finds an entry anywhere in the database.
 * @param db - The database.
 * @param id - The entry's UUID.
 */
export function findEntry(db: kdbxweb.Kdbx, id: string): kdbxweb.KdbxEntry | null {
  for (const group of db.groups) {
    for (const entry of group.allEntries()) if (entry.uuid.id === id) return entry;
  }
  return null;
}

/**
 * Finds a group anywhere in the database.
 * @param db - The database.
 * @param id - The group's UUID.
 */
function findGroup(db: kdbxweb.Kdbx, id: string): kdbxweb.KdbxGroup | null {
  for (const root of db.groups) {
    for (const group of root.allGroups()) if (group.uuid.id === id) return group;
  }
  return null;
}

/**
 * Writes a draft into an entry: the standard fields, protected where KeePass protects them, and the TOTP secret in the
 * `otp` field as other KeePass apps expect it.
 * @param entry - The entry.
 * @param draft - The values.
 */
function writeDraft(entry: kdbxweb.KdbxEntry, draft: EntryDraft) {
  const otp = draft.otp.trim();
  // totpUri accepts only a clean Base32 secret or a valid otpauth:// address.
  if (otp && !totpUri(otp, draft.title)) throw new HostError('invalid_totp');
  entry.fields.set('Title', draft.title.trim() || 'Untitled');
  entry.fields.set('UserName', draft.username);
  entry.fields.set('Password', kdbxweb.ProtectedValue.fromString(draft.password));
  entry.fields.set('URL', draft.url.trim());
  entry.fields.set('Notes', draft.notes);
  if (otp) entry.fields.set('otp', kdbxweb.ProtectedValue.fromString(storedOtpValue(otp, draft.title)));
  else entry.fields.delete('otp');
  entry.times.update();
}

/**
 * Applies a change to an unlocked database. An edit keeps the previous state in the entry's history (within the
 * vault's limits) and is refused when the entry on the server no longer has the values the popup started from.
 * @param db - The database, freshly opened from the version on the server.
 * @param change - The change.
 * @returns The ID of the new or changed entry.
 */
export function applyChange(db: kdbxweb.Kdbx, change: EntryChange): string {
  if (change.kind === 'create') {
    const group = (change.groupId ? findGroup(db, change.groupId) : null) ?? db.getDefaultGroup();
    if (isSpecialGroup(db, group)) throw new HostError('not_found', 'cannot create entries in the recycle bin or templates');
    const entry = db.createEntry(group);
    writeDraft(entry, change.draft);
    return entry.uuid.id;
  }
  const entry = findEntry(db, change.id);
  if (!entry) throw new HostError('entry_conflict', 'the entry no longer exists');
  if (!sameDraft(readDraft(entry), change.base)) throw new HostError('entry_conflict');
  historyLimit.backupEntry(db, entry);
  writeDraft(entry, change.draft);
  return entry.uuid.id;
}

/** A folder a new entry can go to. */
export interface FolderOption {
  id: string;
  /** The path, e.g. "Work / Cloud"; "" for the top level. */
  path: string;
}

/**
 * Lists the folders for new entries, without the recycle bin and the templates.
 * @param db - The database.
 */
export function listFolders(db: kdbxweb.Kdbx): FolderOption[] {
  const out: FolderOption[] = [];
  /**
   * Visits a group and its subgroups.
   * @param group - The group.
   * @param path - Its path.
   */
  const walk = (group: kdbxweb.KdbxGroup, path: string) => {
    if (isSpecialGroup(db, group)) return;
    out.push({ id: group.uuid.id, path });
    for (const child of group.groups) walk(child, path ? `${path} / ${child.name ?? ''}` : child.name ?? '');
  };
  walk(db.getDefaultGroup(), '');
  return out;
}

/**
 * Whether a group is the recycle bin or the templates group.
 * @param db - The database with the references.
 * @param group - The group.
 */
function isSpecialGroup(db: kdbxweb.Kdbx, group: kdbxweb.KdbxGroup): boolean {
  return [db.meta.recycleBinUuid, db.meta.entryTemplatesGroup].some(/** Compares one reference. @param uuid - The reference. */ (uuid) =>
    Boolean(uuid && !uuid.empty && group.uuid.equals(uuid)));
}
