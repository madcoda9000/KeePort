/** What the extension keeps in its local storage: never the master password or anything from a vault. */
export interface Settings {
  /** The KeePort address, e.g. "https://vault.example.com". */
  serverUrl: string;
  /** The WebDAV username of the app password. */
  username: string;
  /** The WebDAV app password; it opens only the encrypted files. */
  appPassword: string;
  /** The vault preselected for unlocking, or "" for the first one. */
  defaultVault: string;
  /** Minutes without using the extension until it locks. */
  lockMinutes: number;
  /** Seconds until a copied password or code is removed from the clipboard; 0 keeps it. */
  clipboardSeconds: number;
}

/** The settings before anything was entered. */
export const DEFAULT_SETTINGS: Settings = {
  serverUrl: '',
  username: '',
  appPassword: '',
  defaultVault: '',
  lockMinutes: 15,
  clipboardSeconds: 30
};

/** Why an address cannot be used. */
export type ServerUrlProblem = 'empty' | 'invalid' | 'insecure';

/**
 * Checks and normalizes the KeePort address: HTTPS only, except http://localhost; no path, query or fragment.
 * @param input - The address as typed.
 * @returns The origin, e.g. "https://vault.example.com", or the reason it is refused.
 */
export function normalizeServerUrl(input: string): { origin: string } | { problem: ServerUrlProblem } {
  const text = input.trim();
  if (!text) return { problem: 'empty' };
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { problem: 'invalid' };
  }
  if (url.username || url.password || !url.hostname) return { problem: 'invalid' };
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol === 'http:' && !local) return { problem: 'insecure' };
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { problem: 'invalid' };
  return { origin: url.origin };
}

/**
 * The host permission pattern for a KeePort address, e.g. "https://vault.example.com/*".
 * @param origin - The normalized origin.
 */
export function permissionPattern(origin: string): string {
  return `${origin}/*`;
}

/**
 * Keeps numbers in their allowed ranges and fills missing values with the defaults.
 * @param stored - The values read from storage.
 */
export function withDefaults(stored: Partial<Settings> | undefined): Settings {
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  return {
    ...merged,
    lockMinutes: clamp(merged.lockMinutes, 1, 1440, DEFAULT_SETTINGS.lockMinutes),
    clipboardSeconds: clamp(merged.clipboardSeconds, 0, 600, DEFAULT_SETTINGS.clipboardSeconds)
  };
}

/**
 * Whether the connection is set up.
 * @param settings - The settings.
 */
export function isConfigured(settings: Settings): boolean {
  return Boolean(settings.serverUrl && settings.username && settings.appPassword);
}

/**
 * Limits a whole number to a range.
 * @param value - The value.
 * @param min - The smallest value.
 * @param max - The largest value.
 * @param fallback - The value for anything that is not a number.
 */
function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, number));
}
