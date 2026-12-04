import type * as KdbxWeb from 'kdbxweb';

/** Keeping the history of an entry within the vault's limits, shared by the web vault and the browser extension. */
export interface HistoryLimit {
  /**
   * Removes the oldest versions of an entry until it keeps at most `Meta/HistoryMaxItems` versions and their estimated
   * size stays within `Meta/HistoryMaxSize`, like KeePass. Negative limits mean unlimited. Returns how many versions
   * were removed. Removal goes through kdbxweb so merges with other clients do not bring the versions back.
   * @param db - The database providing the limits.
   * @param entry - The entry whose history is trimmed.
   */
  trimHistory(db: KdbxWeb.Kdbx, entry: KdbxWeb.KdbxEntry): number;
  /**
   * Saves the current state of an entry as a version and trims the history to the vault's limits.
   * @param db - The database providing the limits.
   * @param entry - The entry about to be changed.
   */
  backupEntry(db: KdbxWeb.Kdbx, entry: KdbxWeb.KdbxEntry): void;
}

/**
 * Builds the history functions around the app's own copy of kdbxweb, which is passed in because the shared folder has
 * no packages of its own.
 * @param kdbxweb - The kdbxweb module of the app.
 */
export function createHistoryLimit(kdbxweb: typeof KdbxWeb): HistoryLimit {
  /**
   * Reads a plain or protected field as text.
   * @param value - The raw field value.
   */
  const text = (value: KdbxWeb.KdbxEntryField | undefined): string => {
    if (value === undefined) return '';
    return value instanceof kdbxweb.ProtectedValue ? value.getText() : String(value);
  };

  /**
   * Estimates the size of a state in bytes the way KeePass does: field names and values as UTF-16 plus attachments.
   * @param db - The database holding shared attachments.
   * @param entry - The state to measure.
   */
  const estimateSize = (db: KdbxWeb.Kdbx, entry: KdbxWeb.KdbxEntry): number => {
    let size = 0;
    for (const [name, value] of entry.fields) size += (name.length + text(value).length) * 2;
    for (const binary of entry.binaries.values()) {
      const value = kdbxweb.KdbxBinaries.isKdbxBinaryWithHash(binary) ? db.binaries.getValueByHash(binary.hash) ?? binary.value : binary;
      if (value) size += value.byteLength;
    }
    for (const tag of entry.tags) size += tag.length * 2;
    return size;
  };

  /**
   * Trims an entry's history to the vault's limits.
   * @param db - The database providing the limits.
   * @param entry - The entry whose history is trimmed.
   */
  const trimHistory = (db: KdbxWeb.Kdbx, entry: KdbxWeb.KdbxEntry): number => {
    let removed = 0;
    const maxItems = db.meta.historyMaxItems;
    if (maxItems !== undefined && maxItems >= 0) {
      const excess = entry.history.length - maxItems;
      if (excess > 0) {
        entry.removeHistory(0, excess);
        removed += excess;
      }
    }
    const maxSize = db.meta.historyMaxSize;
    if (maxSize !== undefined && maxSize >= 0) {
      let total = entry.history.reduce(/**
       * Adds the size of one version.
       * @param sum - The size so far.
       * @param version - One version.
       */ (sum, version) => sum + estimateSize(db, version), 0);
      while (entry.history.length > 0 && total > maxSize) {
        total -= estimateSize(db, entry.history[0]);
        entry.removeHistory(0);
        removed += 1;
      }
    }
    return removed;
  };

  /**
   * Saves the current state as a version and trims the history.
   * @param db - The database providing the limits.
   * @param entry - The entry about to be changed.
   */
  const backupEntry = (db: KdbxWeb.Kdbx, entry: KdbxWeb.KdbxEntry) => {
    entry.pushHistory();
    trimHistory(db, entry);
  };

  return { trimHistory, backupEntry };
}
