# KeePort Connect privacy policy

*Effective 2026-12-05.* This policy covers the browser extension **KeePort Connect** for Chrome, Edge, Firefox and other browsers. It does not cover a KeePort server, which is run by whoever installed it.

## In short

KeePort Connect sends nothing to the developer or to any third party. It talks only to the KeePort server whose address you enter. There is no analytics, no advertising, no tracking and no account with the developer.

## What the extension talks to

- **Your own KeePort server**, at the address you enter in the options. The extension downloads your encrypted `.kdbx` vault files from there over WebDAV and, when you save or edit a login, uploads the changed, encrypted file. The browser asks for permission for exactly this address when you set it up.
- **Nothing else.** The extension loads no code, fonts or images from the internet; everything it runs is part of the package. It sends no usage data, crash reports or statistics.

## What is stored, and where

Stored **in your browser only** (the extension's local storage, not synced):

- the KeePort address,
- the WebDAV username and app password (an app password opens only the encrypted files, not your KeePort account),
- your choices in the options: the vault to unlock first, the lock time and how long copied passwords stay on the clipboard.

**Never stored:** your master password, key files, or anything from inside a vault. Vaults are decrypted in the extension's memory when you unlock them and are discarded when the extension locks: after the time you set, when the computer locks, when you close the last browser window, or when you click "Lock".

Removing the extension deletes everything it stored.

## Web pages you visit

The extension does not read web pages on its own and has no general access to websites. Only when you open its popup on a page, or press one of its keyboard shortcuts there, does the browser let it see that page's address, so it can show the matching logins. It reads or changes the page only when you click a button for it or press the fill shortcut:

- **Fill** (or the shortcut Alt+Shift+L) puts the username, password or one-time code into the login form. The form is not submitted. If the form is in an embedded frame, it is filled only when the frame's own address fits the entry. For a frame from another site, your browser first asks whether the extension may access that site; you can withdraw this in your browser's settings for the extension.
- **Take from this page** reads the username and password you typed into the login form, to save them as a new login or as a new password for an existing one.

Nothing of this leaves your browser except, when you save, inside the encrypted vault file sent to your own KeePort server.

## Clipboard

When you copy a password or a one-time code, the extension empties the clipboard after the time you set (30 seconds by default). It never reads the clipboard.

## Children

The extension is not directed at children and collects no data from anyone.

## Changes

Changes to this policy are published in this file; its history is visible in the repository. The date at the top shows the current version.

## Contact

Questions about this policy: keeport@ik.me. Security issues: please report them privately as described in the [security policy](https://github.com/madcoda9000/KeePort/security/policy).
