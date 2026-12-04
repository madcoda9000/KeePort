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

/**
 * Downloads a vault file.
 * @param settings - The connection settings.
 * @param name - The vault file name.
 */
export async function downloadVault(settings: Settings, name: string): Promise<ArrayBuffer> {
  const response = await send(settings, encodeURIComponent(name), { method: 'GET' });
  return response.arrayBuffer();
}
