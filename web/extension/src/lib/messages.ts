/**
 * The messages between the popup and the vault host. The host is the offscreen document in Chromium and the background
 * page in Firefox; it alone holds the unlocked vaults. Every message to it carries `target: 'host'`. Requests that reach
 * the server carry the connection settings, because Chromium's offscreen document cannot read the extension storage.
 */
import type { EntryChange, EntryDraft, FolderOption } from './edit.ts';
import type { Settings } from './settings.ts';

/** How well an entry's website fits the page: the same host, a subdomain of it, or only the same registrable domain. */
export type MatchKind = 'exact' | 'subdomain' | 'domain';

/** An entry as the popup lists it; passwords and TOTP secrets are never part of it. */
export interface EntrySummary {
  /** The vault file the entry is in, e.g. "family.kdbx". */
  vault: string;
  /** The entry's UUID. */
  id: string;
  title: string;
  username: string;
  url: string;
  /** The folder path, e.g. "Family / Banking". */
  path: string;
  /** Whether the entry has a TOTP secret. */
  hasTotp: boolean;
  /** Whether it has a password. */
  hasPassword: boolean;
  /** Whether the app password may change the vault. */
  writable: boolean;
  /** For entries that fit the current page: how well. */
  match?: MatchKind;
  /** For matches: the entry's website uses HTTPS but the page does not. */
  insecurePage?: boolean;
}

/** The state of the host for the popup. */
export interface HostStatus {
  /** The unlocked vaults with their entry counts. */
  unlocked: { name: string; entries: number; writable: boolean }[];
}

/** A request to the vault host. */
export type HostRequest =
  | { target: 'host'; type: 'status' }
  | { target: 'host'; type: 'listVaults'; settings: Settings }
  | { target: 'host'; type: 'unlock'; settings: Settings; vault: string; password: string; keyFile: string | null }
  | { target: 'host'; type: 'lock' }
  | { target: 'host'; type: 'reload'; settings: Settings }
  | { target: 'host'; type: 'match'; url: string }
  | { target: 'host'; type: 'search'; query: string }
  | { target: 'host'; type: 'reveal'; vault: string; id: string; field: 'username' | 'password' }
  | { target: 'host'; type: 'totp'; vault: string; id: string }
  | { target: 'host'; type: 'clearClipboard'; seconds: number }
  | { target: 'host'; type: 'entry'; vault: string; id: string }
  | { target: 'host'; type: 'folders'; vault: string }
  | { target: 'host'; type: 'save'; settings: Settings; vault: string; change: EntryChange };

/** The answer to a "save" request. */
export interface SaveResult {
  status: HostStatus;
  /** The ID of the new or changed entry. */
  id: string;
}

export type { EntryChange, EntryDraft, FolderOption };

/** A request to the background script. */
export type BackgroundRequest =
  | { target: 'background'; type: 'ensureHost' }
  | { target: 'background'; type: 'activity' }
  | { target: 'background'; type: 'settingsChanged' };

/** The answer of the host or the background script: a result, or an error with a code the popup translates. */
export type Reply<T> = { ok: true; value: T } | { ok: false; error: ErrorCode; detail?: string };

/** Errors the popup and the options page show in the user's language. */
export type ErrorCode =
  | 'not_configured'
  | 'no_permission'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'network'
  | 'server'
  | 'rate_limited'
  | 'wrong_credentials'
  | 'not_unlocked'
  | 'conflict'
  | 'entry_conflict'
  | 'invalid_totp'
  | 'read_only'
  | 'unknown';

/** Thrown inside the host with a code for the popup. */
export class HostError extends Error {
  /** The code the popup translates. */
  readonly code: ErrorCode;

  /**
   * Creates an error with a code.
   * @param code - The code for the popup.
   * @param detail - A technical detail for the console.
   */
  constructor(code: ErrorCode, detail?: string) {
    super(detail ?? code);
    this.name = 'HostError';
    this.code = code;
  }
}
