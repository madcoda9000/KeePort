import { runInFrame, runInFrames } from './browser-api.ts';
import { fillLoginForm, probeLoginForm, readLoginForm, type FillResult, type FrameProbe, type PageLogin } from './fill.ts';
import { pickFrame, type FramePick, type FrameTask, type ReachableFrame } from './frames.ts';
import type { EntrySummary, HostRequest, Reply } from './messages.ts';

/**
 * Filling shared by the popup and the keyboard shortcut: find the frame of the page that fits, get the values from the
 * vault host, and fill them into that frame only.
 */

/** Sends a request to the vault host: the popup through messages, the background script directly in Firefox. */
export type AskHost = <T>(request: HostRequest) => Promise<Reply<T>>;

/**
 * Looks at every frame of the tab the extension may reach.
 * @param tabId - The tab.
 */
export async function probeFrames(tabId: number): Promise<ReachableFrame[]> {
  const frames = await runInFrames<FrameProbe>(tabId, probeLoginForm);
  return frames.map(/** As the selection expects. @param f - One frame. */ (f) => ({ frameId: f.frameId, probe: f.result }));
}

/**
 * Looks at every frame of the tab the extension may reach and chooses where the task goes.
 * @param tabId - The tab.
 * @param target - The address the frame must fit: the entry's website, or for "read" the page's address.
 * @param task - Fill a login, a one-time code, or read a typed login.
 */
export async function locate(tabId: number, target: string, task: FrameTask): Promise<FramePick> {
  return pickFrame(await probeFrames(tabId), target, task);
}

/** What filling an entry did, or why it did not. */
export type FillOutcome =
  | { kind: 'filled'; result: FillResult }
  | { kind: 'needs-access'; origin: string; host: string }
  | { kind: 'failed'; reply: Reply<unknown> };

/**
 * Fills an entry into the frame of the page that fits it. The caller has already checked that the entry fits the page
 * and asked the user where needed (http page, only the same registrable domain).
 * @param ask - Reaches the vault host.
 * @param tabId - The tab.
 * @param entry - The entry.
 * @param mode - Username and password, or the one-time code.
 */
export async function fillEntry(ask: AskHost, tabId: number, entry: EntrySummary, mode: 'login' | 'totp'): Promise<FillOutcome> {
  const pick = await locate(tabId, entry.url, mode);
  if (pick.kind === 'needs-access') return pick;
  if (pick.kind === 'none') return { kind: 'filled', result: pick.embedded ? 'embedded-frame' : 'no-form' };
  if (mode === 'totp') {
    const code = await ask<{ code: string }>({ target: 'host', type: 'totp', vault: entry.vault, id: entry.id });
    if (!code.ok) return { kind: 'failed', reply: code };
    return { kind: 'filled', result: (await runInFrame(tabId, pick.frameId, fillLoginForm, [null, null, code.value.code])) ?? 'no-form' };
  }
  const user = await ask<string>({ target: 'host', type: 'reveal', vault: entry.vault, id: entry.id, field: 'username' });
  if (!user.ok) return { kind: 'failed', reply: user };
  const pass = await ask<string>({ target: 'host', type: 'reveal', vault: entry.vault, id: entry.id, field: 'password' });
  if (!pass.ok) return { kind: 'failed', reply: pass };
  return { kind: 'filled', result: (await runInFrame(tabId, pick.frameId, fillLoginForm, [user.value || null, pass.value || null, null])) ?? 'no-form' };
}

/**
 * Reads the login typed into the page, from the top document or a frame of the same site.
 * @param tabId - The tab.
 * @param pageUrl - The page's address.
 */
export async function readTypedLogin(tabId: number, pageUrl: string): Promise<PageLogin | undefined> {
  const pick = await locate(tabId, pageUrl, 'read');
  return runInFrame(tabId, pick.kind === 'frame' ? pick.frameId : 0, readLoginForm, []);
}
