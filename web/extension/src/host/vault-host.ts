import * as kdbxweb from 'kdbxweb';
import argon2 from 'argon2-browser/dist/argon2-bundled.min.js';
import { parseOtpSecret, totpCode } from '@shared/kdbx/totp';
import { createKdbxUnlock } from '@shared/kdbx/unlock';
import { entryMatchesQuery, fieldText, readEntries, type VaultEntry } from '@/lib/entries';
import { compareMatches, matchSite } from '@/lib/match';
import { HostError, type EntrySummary, type HostRequest, type HostStatus, type Reply } from '@/lib/messages';
import type { Settings } from '@/lib/settings';
import { downloadVault, listVaults } from '@/lib/webdav';

/** How many search results the popup gets at most. */
const MAX_RESULTS = 50;

/** One unlocked vault: the database with its derived credentials, and its entries. */
interface OpenVault {
  db: kdbxweb.Kdbx;
  entries: VaultEntry[];
}

const unlock = createKdbxUnlock(kdbxweb, argon2);

/**
 * Holds the unlocked vaults in memory only and answers the popup. It runs in Chromium's offscreen document or in
 * Firefox's background page; nothing from a vault is ever written to storage.
 */
export class VaultHost {
  private readonly vaults = new Map<string, OpenVault>();
  private clipboardTimer: number | undefined;
  private readonly clearClipboard: () => void;

  /**
   * Creates the host.
   * @param clearClipboard - Empties the clipboard; how depends on the page the host runs in.
   */
  constructor(clearClipboard: () => void) {
    this.clearClipboard = clearClipboard;
  }

  /**
   * Answers one request; errors become codes the popup translates.
   * @param request - The request from the popup or the background script.
   */
  async handle(request: HostRequest): Promise<Reply<unknown>> {
    try {
      return { ok: true, value: await this.dispatch(request) };
    } catch (error) {
      if (error instanceof HostError) return { ok: false, error: error.code, detail: error.message };
      if (unlock.isWrongCredentials(error)) return { ok: false, error: 'wrong_credentials' };
      console.warn('KeePort Connect:', error);
      return { ok: false, error: 'unknown', detail: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Forgets every unlocked vault. */
  lock() {
    for (const { db } of this.vaults.values()) {
      // Drops the derived key material held by the credentials.
      db.credentials.passwordHash = undefined;
      db.credentials.keyFileHash = undefined;
    }
    this.vaults.clear();
  }

  /**
   * Runs one request.
   * @param request - The request.
   */
  private async dispatch(request: HostRequest): Promise<unknown> {
    switch (request.type) {
      case 'status':
        return this.status();
      case 'listVaults':
        return listVaults(request.settings);
      case 'unlock':
        return this.unlockVault(request.settings, request.vault, request.password, request.keyFile);
      case 'lock':
        this.lock();
        return this.status();
      case 'reload':
        return this.reload(request.settings);
      case 'match':
        return this.match(request.url);
      case 'search':
        return this.search(request.query);
      case 'reveal':
        return fieldText(this.entry(request.vault, request.id).entry.fields.get(request.field === 'username' ? 'UserName' : 'Password'));
      case 'totp':
        return this.totp(request.vault, request.id);
      case 'clearClipboard':
        this.scheduleClipboardClear(request.seconds);
        return null;
    }
  }

  /** The unlocked vaults with their entry counts. */
  private status(): HostStatus {
    return { unlocked: [...this.vaults].map(/** Describes one vault. @param pair - Name and vault. */ ([name, vault]) => ({ name, entries: vault.entries.length })) };
  }

  /**
   * Downloads and unlocks a vault; the master password is only turned into derived credentials and then dropped.
   * @param settings - The connection settings.
   * @param name - The vault file name.
   * @param password - The master password.
   * @param keyFile - The key file as base64, or null.
   */
  private async unlockVault(settings: Settings, name: string, password: string, keyFile: string | null): Promise<HostStatus> {
    const bytes = await downloadVault(settings, name);
    const db = await unlock.openKdbx(bytes, password, keyFile ? base64ToBuffer(keyFile) : null);
    this.vaults.set(name, { db, entries: readEntries(db) });
    return this.status();
  }

  /**
   * Downloads the unlocked vaults again and opens them with the credentials already held, without asking again.
   * @param settings - The connection settings.
   */
  private async reload(settings: Settings): Promise<HostStatus> {
    for (const [name, vault] of this.vaults) {
      const bytes = await downloadVault(settings, name);
      const db = await kdbxweb.Kdbx.load(bytes, vault.db.credentials);
      this.vaults.set(name, { db, entries: readEntries(db) });
    }
    return this.status();
  }

  /**
   * The entries whose website fits the page, best first.
   * @param url - The address of the page.
   */
  private match(url: string): EntrySummary[] {
    const out: EntrySummary[] = [];
    for (const [vault, open] of this.vaults) {
      for (const entry of open.entries) {
        if (!entry.url) continue;
        const result = matchSite(url, entry.url);
        if (result) out.push({ ...summarize(vault, entry), match: result.kind, insecurePage: result.insecurePage });
      }
    }
    return out.sort(compareMatches);
  }

  /**
   * The entries that fit a search text, by title.
   * @param query - The search text.
   */
  private search(query: string): EntrySummary[] {
    const out: EntrySummary[] = [];
    for (const [vault, open] of this.vaults) {
      for (const entry of open.entries) {
        if (entryMatchesQuery(entry, query)) out.push(summarize(vault, entry));
      }
    }
    return out
      .sort(/** Sorts by title. @param a - One entry. @param b - The other entry. */ (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))
      .slice(0, MAX_RESULTS);
  }

  /**
   * The current TOTP code of an entry.
   * @param vault - The vault file name.
   * @param id - The entry ID.
   */
  private async totp(vault: string, id: string): Promise<{ code: string; secondsLeft: number }> {
    const config = parseOtpSecret(fieldText(this.entry(vault, id).entry.fields.get('otp')));
    if (!config) throw new HostError('not_found', 'no TOTP');
    return totpCode(config);
  }

  /**
   * Finds an entry of an unlocked vault.
   * @param vault - The vault file name.
   * @param id - The entry ID.
   */
  private entry(vault: string, id: string): VaultEntry {
    const entry = this.vaults.get(vault)?.entries.find(/** Compares the ID. @param e - One entry. */ (e) => e.id === id);
    if (!entry) throw new HostError('not_unlocked');
    return entry;
  }

  /**
   * Empties the clipboard after some seconds; a newer copy restarts the timer.
   * @param seconds - The delay; 0 keeps the clipboard.
   */
  private scheduleClipboardClear(seconds: number) {
    window.clearTimeout(this.clipboardTimer);
    if (seconds > 0) this.clipboardTimer = window.setTimeout(this.clearClipboard, seconds * 1000);
  }
}

/**
 * Describes an entry for the popup, without secrets.
 * @param vault - The vault file name.
 * @param entry - The entry.
 */
function summarize(vault: string, entry: VaultEntry): EntrySummary {
  return {
    vault,
    id: entry.id,
    title: entry.title,
    username: entry.username,
    url: entry.url,
    path: entry.path,
    hasPassword: Boolean(fieldText(entry.entry.fields.get('Password'))),
    hasTotp: Boolean(parseOtpSecret(fieldText(entry.entry.fields.get('otp'))))
  };
}

/**
 * Decodes a key file sent as base64.
 * @param value - The base64 text.
 */
function base64ToBuffer(value: string): ArrayBuffer {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/**
 * Empties the clipboard from a page without focus (offscreen document, background page) through a copy event.
 */
export function clearClipboardWithCopyEvent() {
  /**
   * Replaces the copied text with nothing.
   * @param event - The copy event.
   */
  const onCopy = (event: ClipboardEvent) => {
    event.clipboardData?.setData('text/plain', '');
    event.preventDefault();
  };
  document.addEventListener('copy', onCopy);
  try {
    document.execCommand('copy');
  } finally {
    document.removeEventListener('copy', onCopy);
  }
}
