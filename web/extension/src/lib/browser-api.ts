import type { BackgroundRequest, HostRequest, Reply } from './messages.ts';
import { withDefaults, type Settings } from './settings.ts';

/**
 * A thin wrapper around the `chrome.*` API, which Chromium and Firefox both offer with promises in Manifest V3. It keeps
 * the rest of the code free of browser differences and lets the tests replace it.
 */

const SETTINGS_KEY = 'settings';

/** Reads the settings from the extension's local storage. */
export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return withDefaults(stored[SETTINGS_KEY] as Partial<Settings> | undefined);
}

/**
 * Stores the settings in the extension's local storage.
 * @param settings - The new settings.
 */
export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
}

/**
 * Sends a request to the vault host and unwraps its reply.
 * @param request - The request.
 */
export async function askHost<T>(request: HostRequest): Promise<Reply<T>> {
  try {
    const reply = (await chrome.runtime.sendMessage(request)) as Reply<T> | undefined;
    return reply ?? { ok: false, error: 'unknown', detail: 'no answer from the vault host' };
  } catch (error) {
    return { ok: false, error: 'unknown', detail: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Sends a request to the background script.
 * @param request - The request.
 */
export async function askBackground(request: BackgroundRequest): Promise<void> {
  try {
    await chrome.runtime.sendMessage(request);
  } catch {
    // The background script may be starting; the next request tries again.
  }
}

/** The tab the popup was opened for. */
export async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/**
 * Asks for access to the KeePort address; a browser shows its own confirmation.
 * @param pattern - The host permission pattern, e.g. "https://vault.example.com/*".
 */
export async function requestHostAccess(pattern: string): Promise<boolean> {
  try {
    return await chrome.permissions.request({ origins: [pattern] });
  } catch {
    return false;
  }
}

/**
 * Whether the extension may reach the KeePort address.
 * @param pattern - The host permission pattern.
 */
export async function hasHostAccess(pattern: string): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [pattern] });
  } catch {
    return false;
  }
}

/** Opens the options page. */
export function openOptions() {
  void chrome.runtime.openOptionsPage();
}

/**
 * Runs a function in every frame of a tab the extension may reach: frames of the page's own origin after the user opened
 * the popup or pressed a shortcut there (activeTab), and frames of sites the user allowed. Frames it may not reach are
 * left out.
 * @param tabId - The tab.
 * @param func - A self-contained function without arguments; it is serialized, so it must not use anything from outside.
 * @returns Each frame's ID with the function's result; frames where it returned nothing are left out.
 */
export async function runInFrames<R>(tabId: number, func: () => R): Promise<{ frameId: number; result: R }[]> {
  const results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func });
  return results.flatMap(/** Keeps frames with a result. @param r - One frame's result. */ (r) =>
    r.result === undefined || r.result === null ? [] : [{ frameId: r.frameId, result: r.result as R }]);
}

/**
 * Runs a function in one frame of a tab.
 * @param tabId - The tab.
 * @param frameId - The frame; 0 is the top document.
 * @param func - A self-contained function; it is serialized, so it must not use anything from outside.
 * @param args - Its arguments.
 */
export async function runInFrame<A extends unknown[], R>(tabId: number, frameId: number, func: (...args: A) => R, args: A): Promise<R | undefined> {
  const [result] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, func, args });
  return result?.result as R | undefined;
}

/**
 * Opens the popup page in its own small window, e.g. for choosing a key file: Firefox closes the popup when a file
 * dialog opens.
 * @param query - Extra query parameters for the page.
 */
export async function openPopupWindow(query: string) {
  await chrome.windows.create({ url: chrome.runtime.getURL(`popup.html?${query}`), type: 'popup', width: 420, height: 640 });
}
