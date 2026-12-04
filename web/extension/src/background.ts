import type { BackgroundRequest, HostRequest } from './lib/messages.ts';
import { loadSettings } from './lib/browser-api.ts';
import type { VaultHost } from './host/vault-host.ts';

/**
 * The background script. In Chromium it is a service worker without a DOM that may be stopped at any time, so the
 * unlocked vaults live in an offscreen document it creates. In Firefox it is a background page with a DOM and runs the
 * vault host itself. In both it locks the vaults after the chosen idle time, when the screen locks, when the last
 * browser window closes, when the browser starts, and when the connection settings change.
 */

const AUTOLOCK_ALARM = 'keeport-autolock';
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
