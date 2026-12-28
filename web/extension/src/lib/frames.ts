import { matchSite, readSite } from './match.ts';
import type { FrameProbe } from './fill.ts';
import type { EntrySummary, MatchKind } from './messages.ts';

/** One frame the extension could reach, with what it offers. */
export interface ReachableFrame {
  /** The browser's ID of the frame; 0 is the top document. */
  frameId: number;
  probe: FrameProbe;
}

/** What to fill: logins, a one-time code, or reading a typed login for "Take from this page". */
export type FrameTask = 'login' | 'totp' | 'read';

/** Where filling goes, or why it cannot. */
export type FramePick =
  /** Fill this frame; `match` says how well the frame's own address fits the entry. */
  | { kind: 'frame'; frameId: number; match: MatchKind }
  /** A login frame of another site fits the entry, but the extension may not reach it yet: ask for `origin`. */
  | { kind: 'needs-access'; origin: string; host: string }
  /** Nothing to fill; `embedded` when the page has a frame the extension cannot use. */
  | { kind: 'none'; embedded: boolean };

/**
 * Whether a frame has fields for the task.
 * @param probe - What the frame offers.
 * @param task - What should be done.
 */
function offers(probe: FrameProbe, task: FrameTask): boolean {
  if (task === 'totp') return probe.hasOtp;
  if (task === 'read') return probe.hasTypedPassword;
  return probe.hasPassword || probe.hasUser;
}

/**
 * Chooses the frame to fill. The top document comes first. Otherwise a visible frame with a login form whose own address
 * fits the entry, the largest of them: a frame of another site never gets the entry's values, even when the page around
 * it fits (and the caller has already checked that the page itself fits, so a page that embeds a real login cannot get
 * them either). A fitting login frame the extension may not reach yet is reported, so the user can allow it.
 * @param frames - The frames the extension reached, the top document with frameId 0 among them.
 * @param target - The address the frame must fit: the entry's website, or for "read" the page's own address.
 * @param task - What should be done.
 */
export function pickFrame(frames: ReachableFrame[], target: string, task: FrameTask): FramePick {
  const top = frames.find(/** The top document. @param f - One frame. */ (f) => f.frameId === 0);
  /** Fills the top document. */
  const inTop = (): FramePick => ({ kind: 'frame', frameId: 0, match: matchSite(top!.probe.url, target)?.kind ?? 'exact' });
  if (top && offers(top.probe, task)) return inTop();
  const fitting = frames
    .filter(/** Visible child frames with fields for the task. @param f - One frame. */ (f) => f.frameId !== 0 && f.probe.area > 6000 && offers(f.probe, task))
    .flatMap(/** Those whose own address fits. @param f - One frame. */ (f) => {
      const match = matchSite(f.probe.url, target);
      return match ? [{ frame: f, match: match.kind }] : [];
    })
    .sort(/** Largest first. @param a - One frame. @param b - Another frame. */ (a, b) => b.frame.probe.area - a.frame.probe.area);
  if (fitting.length > 0) return { kind: 'frame', frameId: fitting[0].frame.frameId, match: fitting[0].match };
  // A code without a code field goes into the focused field of the top document, as before.
  if (task === 'totp' && top) return inTop();

  // Frames the page shows but the extension could not reach: another site without permission.
  const reached = new Set(frames.map(/** The origin of a reached frame. @param f - One frame. */ (f) => origin(f.probe.url)));
  const shown = frames.flatMap(/** Frames listed by their parent. @param f - One frame. */ (f) => f.probe.frames);
  const blocked = shown
    .filter(/** Not reached, and fitting the target. @param s - One listed frame. */ (s) => !reached.has(origin(s.src)) && matchSite(s.src, target) !== null)
    .sort(/** Largest first. @param a - One frame. @param b - Another frame. */ (a, b) => b.area - a.area);
  if (task !== 'read' && blocked.length > 0) {
    const site = readSite(blocked[0].src);
    if (site) return { kind: 'needs-access', origin: `${site.protocol}//${site.host}/*`, host: site.host };
  }
  return { kind: 'none', embedded: shown.length > 0 };
}

/**
 * The origin of an address, or "" when it has none.
 * @param url - The address.
 */
function origin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

/**
 * Chooses the entry the keyboard shortcut fills: the only entry with the best kind of match, unless the page is
 * http:// for an https:// entry or the entry fits only through the registrable domain (both need a question in the
 * popup). Returns null when the popup should open instead.
 * @param matches - The entries that fit the page, best first.
 */
export function entryForShortcut(matches: EntrySummary[]): EntrySummary | null {
  if (matches.length === 0) return null;
  const best = matches[0].match ?? 'domain';
  const top = matches.filter(/** Entries with the best kind of match. @param e - One entry. */ (e) => (e.match ?? 'domain') === best);
  if (top.length !== 1) return null;
  const [entry] = top;
  return entry.insecurePage || best === 'domain' ? null : entry;
}

/**
 * What the keyboard shortcut fills for the chosen entry: the login when the page has a login form that fits, otherwise
 * the one-time code when the entry has one and the page has a code field (but no login form), else nothing.
 * @param frames - The frames the extension reached.
 * @param entry - The entry the shortcut fills.
 */
export function shortcutTask(frames: ReachableFrame[], entry: EntrySummary): 'login' | 'totp' | 'needs-access' | null {
  const login = pickFrame(frames, entry.url, 'login');
  if (login.kind === 'frame') return 'login';
  if (login.kind === 'needs-access') return 'needs-access';
  const codeField = frames.some(/** A code field in the top document or a frame that fits. @param f - One frame. */ (f) =>
    f.probe.hasOtp && (f.frameId === 0 || matchSite(f.probe.url, entry.url) !== null));
  return entry.hasTotp && codeField ? 'totp' : null;
}
