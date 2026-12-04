import { parse } from 'tldts';
import type { MatchKind } from './messages.ts';

/** The parts of an address that matter for matching. */
interface Site {
  protocol: string;
  /** The host name in lower case, without port. */
  host: string;
  /** The port, or "" for the default port of the scheme. */
  port: string;
  /** The registrable domain (eTLD+1), or null for IP addresses, names without a dot and unknown suffixes. */
  domain: string | null;
}

/**
 * Reads an address; one without a scheme counts as https (KeePass entries often store just "github.com").
 * @param value - The address of a page or an entry.
 */
export function readSite(value: string): Site | null {
  const text = value.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return null;
  const info = parse(host, { allowPrivateDomains: true });
  const domain = info.isIp || !host.includes('.') || !info.domain || !info.isIcann && !info.isPrivate ? null : info.domain;
  return { protocol: url.protocol, host, port: url.port, domain };
}

/**
 * Decides whether an entry's website fits the page, and how well. Hosts are compared by their registrable domain, so
 * "accounts.google.com" fits an entry "https://google.com" but "google.com.evil.example" does not. IP addresses and
 * names without a dot (a router, a NAS) must match exactly, including the port.
 * @param pageUrl - The address of the page in the tab.
 * @param entryUrl - The URL stored in the entry.
 */
export function matchSite(pageUrl: string, entryUrl: string): { kind: MatchKind; insecurePage: boolean } | null {
  const page = readSite(pageUrl);
  const entry = readSite(entryUrl);
  if (!page || !entry) return null;
  const insecurePage = page.protocol === 'http:' && entry.protocol === 'https:';
  if (!page.domain || !entry.domain) {
    return page.host === entry.host && page.port === entry.port ? { kind: 'exact', insecurePage } : null;
  }
  if (page.host === entry.host) return { kind: 'exact', insecurePage };
  if (page.domain !== entry.domain) return null;
  return { kind: page.host.endsWith(`.${entry.host}`) ? 'subdomain' : 'domain', insecurePage };
}

/** The order of match kinds, best first. */
const RANK: Record<MatchKind, number> = { exact: 0, subdomain: 1, domain: 2 };

/**
 * Compares two matches for sorting: better match first, then by title.
 * @param a - The first entry.
 * @param b - The second entry.
 */
export function compareMatches(a: { match?: MatchKind; title: string }, b: { match?: MatchKind; title: string }): number {
  const rank = RANK[a.match ?? 'domain'] - RANK[b.match ?? 'domain'];
  return rank !== 0 ? rank : a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
}
