import * as kdbxweb from 'kdbxweb';

/** One entry as the host keeps it while the vault is unlocked; secrets stay ProtectedValues until they are needed. */
export interface VaultEntry {
  id: string;
  title: string;
  username: string;
  url: string;
  path: string;
  /** The raw KDBX entry, for reading the password and the TOTP secret on request. */
  entry: kdbxweb.KdbxEntry;
}

/**
 * Reads a KDBX field as text; protected values are decrypted only here.
 * @param value - The field value.
 */
export function fieldText(value: kdbxweb.KdbxEntryField | undefined): string {
  if (value === undefined) return '';
  return value instanceof kdbxweb.ProtectedValue ? value.getText() : String(value);
}

/**
 * Lists the entries of an unlocked vault, without the recycle bin and the templates, as the web vault does.
 * @param db - The unlocked database.
 */
export function readEntries(db: kdbxweb.Kdbx): VaultEntry[] {
  const out: VaultEntry[] = [];
  /**
   * Visits a group and its subgroups.
   * @param group - The group.
   * @param parent - The path of the parent group.
   * @param isRoot - Whether the group is the root group, whose name is not part of the path.
   */
  const walk = (group: kdbxweb.KdbxGroup, parent: string, isRoot: boolean) => {
    if (isSpecial(db, group)) return;
    const path = isRoot ? '' : parent ? `${parent} / ${group.name ?? ''}` : group.name ?? '';
    for (const entry of group.entries) {
      out.push({
        id: entry.uuid.id,
        title: fieldText(entry.fields.get('Title')).trim() || 'Untitled',
        username: fieldText(entry.fields.get('UserName')),
        url: fieldText(entry.fields.get('URL')).trim(),
        path,
        entry
      });
    }
    for (const child of group.groups) walk(child, path, false);
  };
  for (const group of db.groups) walk(group, '', true);
  return out;
}

/**
 * Whether a group is the recycle bin or the templates group.
 * @param db - The database with the references.
 * @param group - The group.
 */
function isSpecial(db: kdbxweb.Kdbx, group: kdbxweb.KdbxGroup): boolean {
  return [db.meta.recycleBinUuid, db.meta.entryTemplatesGroup].some(/**
   * Compares with one reference.
   * @param uuid - The reference, if any.
   */ (uuid) => Boolean(uuid && !uuid.empty && group.uuid.equals(uuid)));
}

/**
 * Whether an entry fits a search: title, username, URL and folder, never passwords or secrets.
 * @param entry - The entry.
 * @param query - The search text.
 */
export function entryMatchesQuery(entry: Pick<VaultEntry, 'title' | 'username' | 'url' | 'path'>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [entry.title, entry.username, entry.url, entry.path].join('\n').toLowerCase().includes(q);
}
