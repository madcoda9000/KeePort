import { HostError } from './messages.ts';
import type { Settings } from './settings.ts';

/** Asks KeePort to leave out "WWW-Authenticate" on a 401, so the browser shows no sign-in dialog of its own. */
const CLIENT_HEADER = { 'X-KeePort-Client': 'extension' };

/**
 * Builds the Basic authorization header from the WebDAV username and app password.
 * @param settings - The connection settings.
 */
function authorization(settings: Settings): string {
  const bytes = new TextEncoder().encode(`${settings.username}:${settings.appPassword}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

/**
 * Sends a WebDAV request and turns failures into codes for the popup.
 * @param settings - The connection settings.
 * @param path - The path below /webdav/.
 * @param init - Method and headers.
 */
async function send(settings: Settings, path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${settings.serverUrl}/webdav/${path}`, {
      ...init,
      credentials: 'omit',
      cache: 'no-store',
      headers: { ...CLIENT_HEADER, Authorization: authorization(settings), ...init.headers }
    });
  } catch (error) {
    throw new HostError('network', error instanceof Error ? error.message : String(error));
  }
  if (response.ok || response.status === 207) return response;
  switch (response.status) {
    case 401: throw new HostError('unauthorized');
    case 403: throw new HostError('forbidden');
    case 404: throw new HostError('not_found');
    case 412:
    case 428: throw new HostError('conflict');
    case 429: throw new HostError('rate_limited');
    default: throw new HostError('server', `HTTP ${response.status}`);
  }
}

/**
 * Lists the vault files the app password may read, with PROPFIND on /webdav/.
 * @param settings - The connection settings.
 */
export async function listVaults(settings: Settings): Promise<string[]> {
  const response = await send(settings, '', { method: 'PROPFIND', headers: { Depth: '1', 'Content-Type': 'application/xml' } });
  return parseVaultList(await response.text());
}

/**
 * Reads the .kdbx file names from a PROPFIND answer.
 * @param xml - The multistatus XML.
 */
export function parseVaultList(xml: string): string[] {
  const names = new Set<string>();
  for (const match of xml.matchAll(/<(?:[a-z0-9]+:)?href>([^<]+)<\/(?:[a-z0-9]+:)?href>/gi)) {
    const href = match[1].trim();
    const last = href.replace(/\/+$/, '').split('/').pop() ?? '';
    let name: string;
    try {
      name = decodeURIComponent(last);
    } catch {
      continue;
    }
    if (name.toLowerCase().endsWith('.kdbx')) names.add(name);
  }
  return [...names].sort(/** Sorts by name. @param a - One name. @param b - The other name. */ (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/** A downloaded vault file with what is needed to write it back. */
export interface VaultFile {
  bytes: ArrayBuffer;
  /** The ETag of this version, for If-Match when saving. */
  etag: string | null;
  /** Whether the app password may write the vault (KeePort's X-KeePort-Access header; assumed true if missing). */
  writable: boolean;
}

/**
 * Downloads a vault file with its ETag and whether it may be written.
 * @param settings - The connection settings.
 * @param name - The vault file name.
 */
export async function downloadVault(settings: Settings, name: string): Promise<VaultFile> {
  const response = await send(settings, encodeURIComponent(name), { method: 'GET' });
  return {
    bytes: await response.arrayBuffer(),
    etag: response.headers.get('ETag'),
    writable: response.headers.get('X-KeePort-Access') !== 'read'
  };
}

/**
 * Reads the current ETag of a vault file without downloading it.
 * @param settings - The connection settings.
 * @param name - The vault file name.
 */
export async function currentETag(settings: Settings, name: string): Promise<string | null> {
  const response = await send(settings, encodeURIComponent(name), { method: 'HEAD' });
  return response.headers.get('ETag');
}

/**
 * Writes a vault file, but only if it is still the version with this ETag; a newer version on the server makes it
 * fail with "conflict" (KeePort then keeps the refused file as a conflict copy for administrators).
 * @param settings - The connection settings.
 * @param name - The vault file name.
 * @param bytes - The encrypted vault.
 * @param etag - The ETag of the version the change is based on.
 * @returns The ETag of the new version.
 */
export async function uploadVault(settings: Settings, name: string, bytes: ArrayBuffer, etag: string | null): Promise<string | null> {
  const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream' };
  if (etag) headers['If-Match'] = etag;
  const response = await send(settings, encodeURIComponent(name), { method: 'PUT', body: bytes, headers });
  return response.headers.get('ETag') ?? (await currentETag(settings, name));
}
