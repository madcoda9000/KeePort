import { clearClipboardWithCopyEvent, VaultHost } from './host/vault-host.ts';
import type { HostRequest } from './lib/messages.ts';

/**
 * Chromium's offscreen document: the only place where the unlocked vaults live. It has a DOM for kdbxweb's XML parser
 * and stays open until the browser closes or the extension closes it; nothing is written to storage.
 */
const host = new VaultHost(clearClipboardWithCopyEvent);

chrome.runtime.onMessage.addListener(/**
 * Answers requests meant for the vault host.
 * @param message - The request.
 * @param _sender - The sender, unused.
 * @param sendResponse - Sends the answer.
 */ (message: HostRequest, _sender, sendResponse) => {
  if (message?.target !== 'host') return false;
  void host.handle(message).then(sendResponse);
  return true;
});
