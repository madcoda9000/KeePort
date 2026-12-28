import type { BackgroundRequest, EntrySummary, HostRequest, HostStatus, Reply } from './lib/messages.ts';
import { loadSettings } from './lib/browser-api.ts';
import { fillEntry, probeFrames } from './lib/autofill.ts';
import { entryForShortcut, shortcutTask } from './lib/frames.ts';
import { browserLanguage, translate } from '../../shared/i18n/core.ts';
import messages from './i18n/extension.ts';
import type { VaultHost } from './host/vault-host.ts';

/**
 * The background script. In Chromium it is a service worker without a DOM that may be stopped at any time, so the
 * unlocked vaults live in an offscreen document it creates. In Firefox it is a background page with a DOM and runs the
 * vault host itself. In both it locks the vaults after the chosen idle time, when the screen locks, when the last
 * browser window closes, when the browser starts, and when the connection settings change.
 */

const AUTOLOCK_ALARM = 'keeport-autolock';
const FILL_COMMAND = 'fill-login';
const OFFSCREEN_URL = 'offscreen.html';
const usesOffscreen = typeof chrome.offscreen !== 'undefined';
let inlineHost: Promise<VaultHost> | null = null;
let creatingOffscreen: Promise<void> | null = null;

/** Firefox: loads the vault host into this background page once. */
function firefoxHost(): Promise<VaultHost> {
  inlineHost ??= import('./host/vault-host.ts').then(/** Creates the host. @param module - The host module. */ ({ VaultHost, clearClipboardWithCopyEvent }) =>
    new VaultHost(clearClipboardWithCopyEvent));
  return inlineHost;
}

/** Chromium: makes sure the offscreen document with the vault host exists. */
async function ensureOffscreen(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) return;
  creatingOffscreen ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.DOM_PARSER, chrome.offscreen.Reason.CLIPBOARD],
      justification: 'Decrypts KeePass vaults (XML) in memory and clears copied passwords from the clipboard.'
    })
    .finally(/** Allows a new attempt later. */ () => {
      creatingOffscreen = null;
    });
  await creatingOffscreen;
}

/** Locks every unlocked vault, wherever the host runs. */
async function lockVaults(): Promise<void> {
  await chrome.alarms.clear(AUTOLOCK_ALARM);
  if (!usesOffscreen) {
    if (inlineHost) (await inlineHost).lock();
    return;
  }
  if (!(await chrome.offscreen.hasDocument())) return;
  const lock: HostRequest = { target: 'host', type: 'lock' };
  await chrome.runtime.sendMessage(lock).catch(/** The document may be closing. */ () => undefined);
}

/** Starts the idle timer again after the user did something in the extension. */
async function restartAutolock(): Promise<void> {
  const settings = await loadSettings();
  await chrome.alarms.create(AUTOLOCK_ALARM, { delayInMinutes: settings.lockMinutes });
}

/**
 * Answers the popup and the options page; in Firefox also the requests to the vault host.
 * @param message - The request.
 * @param _sender - The sender, unused.
 * @param sendResponse - Sends the answer.
 */
function onMessage(message: BackgroundRequest | HostRequest, _sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void): boolean {
  if (message?.target === 'host') {
    if (usesOffscreen) return false; // The offscreen document answers.
    void firefoxHost().then(/** Lets the host answer. @param host - The host. */ (host) => host.handle(message)).then(sendResponse);
    return true;
  }
  if (message?.target !== 'background') return false;
  /** Runs the background request. */
  const run = async () => {
    switch (message.type) {
      case 'ensureHost':
        if (usesOffscreen) await ensureOffscreen();
        else await firefoxHost();
        return { ok: true, value: null };
      case 'activity':
        await restartAutolock();
        return { ok: true, value: null };
      case 'settingsChanged':
        await lockVaults();
        return { ok: true, value: null };
    }
  };
  void run().then(sendResponse, /** Reports a failure. @param error - The error. */ (error: unknown) =>
    sendResponse({ ok: false, error: 'unknown', detail: error instanceof Error ? error.message : String(error) }));
  return true;
}

chrome.runtime.onMessage.addListener(onMessage);

chrome.alarms.onAlarm.addListener(/** Locks when the idle time is over. @param alarm - The alarm. */ (alarm) => {
  if (alarm.name === AUTOLOCK_ALARM) void lockVaults();
});

// Closing the last browser window locks, also when the browser keeps running in the background afterwards (Edge's
// startup boost and "continue running background extensions", Chrome's background apps): the vaults would otherwise
// still be unlocked when the browser is opened again.
chrome.windows.onRemoved.addListener(/** Locks when no browser window is left. */ () => {
  void chrome.windows.getAll().then(/** Counts the remaining windows. @param windows - The open windows. */ (windows) => {
    if (windows.length === 0) void lockVaults();
  });
});

// A browser start begins locked, whatever survived in memory.
chrome.runtime.onStartup.addListener(/** Locks on browser start. */ () => {
  void lockVaults();
});

chrome.idle.onStateChanged.addListener(/** Locks when the screen is locked. @param state - The new idle state. */ (state) => {
  if (state === 'locked') void lockVaults();
});

/**
 * Asks the vault host from the background script: in Firefox it runs here, in Chromium in the offscreen document, which
 * exists only while something is unlocked or was unlocked since the browser started.
 * @param request - The request.
 */
async function askVault<T>(request: HostRequest): Promise<Reply<T>> {
  if (!usesOffscreen) return (await firefoxHost()).handle(request) as Promise<Reply<T>>;
  if (!(await chrome.offscreen.hasDocument())) return { ok: false, error: 'not_unlocked' };
  try {
    return ((await chrome.runtime.sendMessage(request)) as Reply<T> | undefined) ?? { ok: false, error: 'unknown' };
  } catch (error) {
    return { ok: false, error: 'unknown', detail: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Opens the popup, e.g. to unlock or to choose between several entries; a click on the icon does the same.
 * @param tabId - The tab, for the hint on the icon when the browser cannot open the popup itself.
 */
async function openPopup(tabId: number | undefined): Promise<void> {
  try {
    await chrome.action.openPopup();
  } catch {
    // Older browsers open the popup only on a click: the icon says so.
    await showResult(tabId, false);
  }
}

/**
 * Shows the result of the shortcut on the icon for a few seconds, since there is no popup to say it.
 * @param tabId - The tab.
 * @param ok - Whether the login was filled.
 */
async function showResult(tabId: number | undefined, ok: boolean): Promise<void> {
  if (tabId === undefined) return;
  const language = browserLanguage();
  await chrome.action.setBadgeBackgroundColor({ tabId, color: ok ? '#16a34a' : '#dc2626' });
  await chrome.action.setBadgeText({ tabId, text: ok ? '✓' : '!' });
  await chrome.action.setTitle({ tabId, title: translate(messages, ok ? 'badgeFilled' : 'badgeFailed', undefined, language) });
  setTimeout(/** Clears the result again. */ () => {
    void chrome.action.setBadgeText({ tabId, text: '' }).catch(/** The tab may be gone. */ () => undefined);
    void chrome.action.setTitle({ tabId, title: '' }).catch(/** The tab may be gone. */ () => undefined);
  }, 3000);
}

/**
 * The fill shortcut: fills the page right away when exactly one entry clearly fits it, otherwise opens the popup to
 * unlock, to choose, or to answer a question (http:// page, another subdomain, a login frame of another site). The
 * shortcut counts like a click on the icon, so the browser grants access to the tab (activeTab).
 * @param tab - The tab the shortcut was pressed in.
 */
async function fillByShortcut(tab: chrome.tabs.Tab | undefined): Promise<void> {
  const current = tab?.id !== undefined ? tab : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (current?.id === undefined || !current.url || !/^https?:/.test(current.url)) {
    await showResult(current?.id, false);
    return;
  }
  const status = await askVault<HostStatus>({ target: 'host', type: 'status' });
  if (!status.ok || status.value.unlocked.length === 0) return openPopup(current.id);
  const matches = await askVault<EntrySummary[]>({ target: 'host', type: 'match', url: current.url });
  const entry = matches.ok ? entryForShortcut(matches.value) : null;
  if (!entry) return openPopup(current.id);
  await restartAutolock();
  try {
    const task = shortcutTask(await probeFrames(current.id), entry);
    if (task === 'needs-access') return openPopup(current.id);
    if (task === null) {
      await showResult(current.id, false);
      return;
    }
    const outcome = await fillEntry(askVault, current.id, entry, task);
    await showResult(current.id, outcome.kind === 'filled' && ['filled', 'totp', 'password-only', 'username-only'].includes(outcome.result));
  } catch {
    await showResult(current.id, false);
  }
}

chrome.commands.onCommand.addListener(/**
 * Runs a keyboard shortcut; the popup shortcut (_execute_action) is handled by the browser itself.
 * @param command - The shortcut's name.
 * @param tab - The tab it was pressed in.
 */ (command, tab) => {
  if (command === FILL_COMMAND) void fillByShortcut(tab);
});
