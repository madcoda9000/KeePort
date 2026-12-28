# Store listing: KeePort Connect

Texts and answers for the Chrome Web Store and addons.mozilla.org (AMO), ready to copy. Images are in `images/`.
Keep this file in sync with the extension: permissions, behaviour and the privacy policy (`../PRIVACY.md`).

## Shared facts

| Field | Value |
|---|---|
| Name | KeePort Connect |
| Chrome Web Store | https://chromewebstore.google.com/detail/keeport-connect/ffjhbcoajeocklbenmjalhmbjiadcikg (ID `ffjhbcoajeocklbenmjalhmbjiadcikg`, public since 0.32.4) |
| addons.mozilla.org | https://addons.mozilla.org/firefox/addon/keeport-connect/ (public since 0.32.4, approved 2026-12-08) |
| Chrome Developer Dashboard | https://chrome.google.com/webstore/devconsole (sign in with the publisher's Google account, then **KeePort Connect**) |
| AMO Developer Hub | https://addons.mozilla.org/developers/addon/keeport-connect/edit (all add-ons: https://addons.mozilla.org/developers/addons) |
| Package for Chrome | `keeport-connect-chromium-<version>.zip` from the GitHub release |
| Package for Firefox | `keeport-connect-firefox-<version>.zip` and `keeport-connect-source-<version>.zip` |
| Homepage | https://github.com/madcoda9000/KeePort |
| Support | https://github.com/madcoda9000/KeePort/issues |
| Privacy policy | https://github.com/madcoda9000/KeePort/blob/main/web/extension/PRIVACY.md |
| Contact e-mail | keeport@ik.me |
| Licence | MIT |
| Category | Chrome: Productivity → Tools (or "Privacy & Security" if offered) · AMO: Privacy & Security |
| Languages | English (default), German, French |

---

## Short description

Chrome: at most 132 characters. AMO calls it "Summary" (at most 250).

- **en:** Fill and copy logins from your self-hosted KeePort vaults. Your KeePass files are decrypted only in your browser.
- **de:** Logins aus deinen selbst gehosteten KeePort-Tresoren ausfüllen und kopieren. Entschlüsselt wird nur in deinem Browser.
- **fr :** Remplissez et copiez vos identifiants depuis vos coffres KeePort auto-hébergés. Déchiffrés uniquement dans votre navigateur.

## Detailed description

### English

KeePort Connect brings the logins from your own KeePort server into your browser. KeePort is a self-hosted server for KeePass (KDBX) files: it keeps your vaults on your own NAS or server, opens them in the browser and syncs them to KeePass apps via WebDAV.

**You need your own KeePort server** (free, open source, runs with Docker): https://github.com/madcoda9000/KeePort

What it does:
• Shows the logins that fit the website you are on: same domain and subdomains, never look-alike domains.
• Fills username and password, or the one-time code (TOTP), with one click. It never submits a form for you.
• Copies passwords and one-time codes; the clipboard is emptied again after 30 seconds (adjustable).
• Searches all unlocked vaults.
• Saves new logins from what you typed into a sign-up or login form, and updates the password after you changed it on a website.
• Edits title, username, password, website, notes and TOTP of an entry. The previous state goes into the entry's history, as in KeePass.
• Fills login forms inside embedded frames too; a sign-in frame of another site only after you allow that site once.
• Keyboard shortcuts: Alt+Shift+L fills the login (or the one-time code) when exactly one entry fits the page, Alt+Shift+K opens the popup. Both can be changed in the browser.
• Asks before filling into a page without HTTPS, and on another subdomain of the same site.

How it protects your data:
• Your vaults are downloaded encrypted over WebDAV and decrypted only inside the extension, with your master password. The master password and the vault contents are never stored.
• It talks only to your own KeePort server. No analytics, no tracking, no account with anyone, no code loaded from the internet.
• It locks after a time you choose, when your computer locks and when the last browser window closes.
• No access to websites in general: it sees a page only when you open its popup or press its shortcut there, and changes it only when you click "Fill" or press the fill shortcut.
• Changes are written with a version check, so a change made elsewhere in the meantime is never overwritten.

Works with KeePort 0.32 or newer. Source code and documentation: https://github.com/madcoda9000/KeePort/wiki/Browser-Extension

### Deutsch

KeePort Connect bringt die Logins von deinem eigenen KeePort-Server in deinen Browser. KeePort ist ein selbst gehosteter Server für KeePass-Dateien (KDBX): Er hält deine Tresore auf deinem NAS oder Server, öffnet sie im Browser und synchronisiert sie per WebDAV mit KeePass-Apps.

**Du brauchst deinen eigenen KeePort-Server** (kostenlos, Open Source, läuft mit Docker): https://github.com/madcoda9000/KeePort

Was die Erweiterung kann:
• Zeigt die Logins, die zur aktuellen Website passen: gleiche Domain und Subdomains, nie ähnlich aussehende Domains.
• Füllt Benutzername und Passwort oder den Einmalcode (TOTP) mit einem Klick aus. Ein Formular schickt sie nie selbst ab.
• Kopiert Passwörter und Einmalcodes; die Zwischenablage wird nach 30 Sekunden wieder geleert (einstellbar).
• Durchsucht alle entsperrten Tresore.
• Speichert neue Logins aus dem, was du in ein Anmelde- oder Registrierungsformular getippt hast, und übernimmt ein neues Passwort, nachdem du es auf einer Website geändert hast.
• Bearbeitet Titel, Benutzername, Passwort, Website, Notiz und TOTP eines Eintrags. Der vorherige Stand landet im Verlauf des Eintrags, wie in KeePass.
• Füllt auch Anmeldeformulare in eingebetteten Frames aus; einen Anmelde-Frame einer anderen Website erst, nachdem du diese Website einmal freigegeben hast.
• Tastenkürzel: Alt+Shift+L füllt die Anmeldung (oder den Einmalcode) aus, wenn genau ein Eintrag zur Seite passt, Alt+Shift+K öffnet das Popup. Beide lassen sich im Browser ändern.
• Fragt nach, bevor sie auf einer Seite ohne HTTPS oder auf einer anderen Subdomain derselben Website ausfüllt.

So schützt sie deine Daten:
• Deine Tresore werden verschlüsselt per WebDAV geladen und nur in der Erweiterung mit deinem Master-Passwort entschlüsselt. Master-Passwort und Tresorinhalt werden nie gespeichert.
• Sie spricht nur mit deinem eigenen KeePort-Server. Keine Analyse, kein Tracking, kein Konto bei irgendwem, kein Code aus dem Internet.
• Sie sperrt nach einer Zeit, die du wählst, wenn dein Computer gesperrt wird und wenn das letzte Browserfenster geschlossen wird.
• Kein allgemeiner Zugriff auf Websites: Sie sieht eine Seite nur, wenn du dort ihr Popup öffnest oder ihr Tastenkürzel drückst, und ändert sie nur, wenn du auf „Ausfüllen“ klickst oder das Kürzel zum Ausfüllen drückst.
• Änderungen werden mit einer Versionsprüfung geschrieben, damit eine zwischenzeitliche Änderung an anderer Stelle nie überschrieben wird.

Funktioniert mit KeePort 0.32 oder neuer. Quellcode und Anleitung: https://github.com/madcoda9000/KeePort/wiki/Browser-Extension

### Français

KeePort Connect apporte dans votre navigateur les identifiants de votre propre serveur KeePort. KeePort est un serveur auto-hébergé pour les fichiers KeePass (KDBX) : il conserve vos coffres sur votre NAS ou votre serveur, les ouvre dans le navigateur et les synchronise avec les applications KeePass via WebDAV.

**Vous avez besoin de votre propre serveur KeePort** (gratuit, open source, fonctionne avec Docker) : https://github.com/madcoda9000/KeePort

Ce que fait l'extension :
• Affiche les identifiants correspondant au site ouvert : même domaine et sous-domaines, jamais de domaines trompeurs.
• Remplit le nom d'utilisateur et le mot de passe, ou le code à usage unique (TOTP), en un clic. Elle n'envoie jamais un formulaire à votre place.
• Copie mots de passe et codes ; le presse-papiers est vidé après 30 secondes (réglable).
• Recherche dans tous les coffres déverrouillés.
• Enregistre de nouveaux identifiants à partir de ce que vous avez saisi dans un formulaire de connexion ou d'inscription, et reprend le nouveau mot de passe après un changement sur un site.
• Modifie le titre, le nom d'utilisateur, le mot de passe, le site, les notes et le TOTP d'une entrée. L'état précédent est conservé dans l'historique de l'entrée, comme dans KeePass.
• Remplit aussi les formulaires de connexion dans les cadres intégrés ; un cadre de connexion d'un autre site seulement après que vous avez autorisé ce site une fois.
• Raccourcis clavier : Alt+Maj+L remplit la connexion (ou le code à usage unique) lorsqu'une seule entrée correspond à la page, Alt+Maj+K ouvre la fenêtre. Les deux se modifient dans le navigateur.
• Demande confirmation avant de remplir une page sans HTTPS ou un autre sous-domaine du même site.

Comment elle protège vos données :
• Vos coffres sont téléchargés chiffrés via WebDAV et déchiffrés uniquement dans l'extension, avec votre mot de passe maître. Le mot de passe maître et le contenu des coffres ne sont jamais enregistrés.
• Elle communique uniquement avec votre propre serveur KeePort. Aucune analyse, aucun suivi, aucun compte, aucun code chargé depuis Internet.
• Elle se verrouille après le délai choisi, quand votre ordinateur se verrouille et quand la dernière fenêtre du navigateur se ferme.
• Aucun accès général aux sites web : elle ne voit une page que lorsque vous y ouvrez sa fenêtre ou appuyez sur son raccourci, et ne la modifie que lorsque vous cliquez sur « Remplir » ou utilisez le raccourci de remplissage.
• Les modifications sont écrites avec un contrôle de version : une modification faite ailleurs entre-temps n'est jamais écrasée.

Compatible avec KeePort 0.32 ou plus récent. Code source et documentation : https://github.com/madcoda9000/KeePort/wiki/Browser-Extension

---

## Chrome Web Store: Privacy practices tab

### Single purpose

> KeePort Connect fills, copies, saves and edits logins from the user's own self-hosted KeePort password server (KeePass files) in the browser.

### Permission justifications

| Permission | Justification |
|---|---|
| `storage` | Stores the user's settings locally: the address of their KeePort server, the WebDAV username and app password, the vault to unlock first, the lock time and the clipboard time. No vault content and no master password are stored. |
| `activeTab` | When the user opens the popup, it reads the address of the current tab to show the logins for that website, and lets the user fill a login into that page. There is no access to other tabs or to pages the user did not open the popup on. |
| `scripting` | Runs a small function in the current tab only when the user clicks "Fill" (puts username, password or one-time code into the login form) or "Take from this page" (reads what the user typed into the form, to save it as a login). Requires the activeTab grant; no content scripts run on pages otherwise. |
| `idle` | Locks the unlocked vaults when the computer is locked, so passwords are not available to someone else at the computer. |
| `alarms` | Locks the vaults after the time without use the user chose (15 minutes by default). |
| `clipboardWrite` | Copies a password or one-time code when the user clicks the copy button, and empties the clipboard again after the time the user chose (30 seconds by default). |
| `offscreen` | The decrypted vaults live in an offscreen document, which provides the DOM XML parser needed to read KeePass files and the clipboard access to empty the clipboard after copying. The service worker has neither. |
| Host permission (optional, `https://*/*`) | Requested one site at a time with the browser's permission dialog, never in general: (1) the address of the user's own KeePort server, when the user enters it in the options, to download and upload the encrypted vault files over WebDAV; (2) since 0.36, and only when the user clicks "Allow and fill" in the popup, the site of a login form embedded in the current page (for example a sign-in frame of another subdomain), so the extension can fill it. The extension only fills there after a click or the fill shortcut, never reads pages on its own, and the user can withdraw each site in the browser's extension settings. |

### Remote code

> **No, I am not using remote code.** All JavaScript and the Argon2 WebAssembly module are part of the package. The extension loads no scripts, modules or WebAssembly from the internet.

### Data usage

Tick:

- [x] **Authentication information**: the WebDAV username and app password for the user's own server, and the logins inside the user's vaults, which the extension shows, fills and, when the user saves, writes back encrypted to the user's own server.
- [x] **Website content**: only when the user clicks "Take from this page", the username and password typed into the page's form are read to save them as a login in the user's own vault.

Leave everything else unticked. Tick all three certifications:

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases.
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes.

### Notes for the reviewer (Chrome: "Test instructions")

The Chrome field "Additional instructions" takes at most 500 characters; leave username and password empty and paste:

> Needs the user's own KeePort server (open source, no central service). Test server: docker run -d --name keeport -p 127.0.0.1:8080:8080 -p 127.0.0.1:8081:8081 ghcr.io/madcoda9000/keeport:latest. Setup token: docker logs keeport. At https://localhost:8081/admin create the admin, a user, a vault, read-write permission and a WebDAV app password. Extension options: http://localhost:8080 with that app password; unlock in the popup. Guide: https://github.com/madcoda9000/KeePort/wiki/Browser-Extension

The full version, e.g. for a reply to the reviewers:

> KeePort Connect needs a KeePort server, which every user runs themselves (open source: https://github.com/madcoda9000/KeePort). There is no central service and no account with the developer. A test server starts with Docker in about a minute:
>
> 1. `docker run -d --name keeport -p 127.0.0.1:8080:8080 -p 127.0.0.1:8081:8081 ghcr.io/madcoda9000/keeport:latest`
> 2. `docker logs keeport` shows a line with the setup token.
> 3. Open https://localhost:8081/admin (self-signed certificate, accept the warning), create the administrator with the setup token.
> 4. In the admin console: Users → create a user; Vault files → create a vault (note its master password); Permissions → give the user "Read and write"; WebDAV credentials → create an app password for the user.
> 5. Optional: sign in to the web vault at http://localhost:8080 with the user and add a few logins (or use the extension's "New login").
> 6. Extension options: KeePort address `http://localhost:8080` (http is accepted only for localhost), the WebDAV username and the app password → Test connection → Save. Then open the popup and unlock the vault with its master password.
>
> Step-by-step guide with screenshots: https://github.com/madcoda9000/KeePort/wiki/Browser-Extension

---

## addons.mozilla.org

| Field | Value |
|---|---|
| Distribution | On this site (listed) |
| Name | KeePort Connect |
| Add-on URL | `keeport-connect` |
| Summary | Short description above (English; add German and French under "Manage Listing → Translations" if offered) |
| Description | Detailed description above, in Markdown: "- " instead of "•" and a blank line before each list; AMO joins single line breaks and shows HTML as text |
| Categories | Privacy & Security |
| Support e-mail / website | keeport@ik.me · https://github.com/madcoda9000/KeePort/issues |
| Licence | MIT |
| Privacy policy | Paste the text of `../PRIVACY.md` (AMO stores it as text, not as a link) |
| Requires payment / non-free | No |
| Compatibility | **Firefox only** — untick "Firefox for Android": the extension uses the `windows` and `idle` APIs, which Android does not have |

### Source code

Answer "Yes" to "Do you need to submit source code?" (the code is bundled and minified) and upload `keeport-connect-source-<version>.zip` from the GitHub release. It contains `BUILD.md` with the build steps.

### Notes to reviewer

> The package is built with Vite from TypeScript/React sources; it is minified, not obfuscated. Build steps are in BUILD.md at the top of the source archive (Node.js 26, `npm ci`, `npm run build`; the result is `web/extension/dist/firefox`). The build is reproducible: the ZIP built from the source archive is byte-identical to the uploaded one.
>
> The WebAssembly inside assets/vault-host-*.js is Argon2 from the npm package argon2-browser 1.18.0 (file dist/argon2-bundled.min.js, which embeds it as base64), used for the key derivation of KDBX 4 files. That is why the manifest allows 'wasm-unsafe-eval'.
>
> Testing needs a KeePort server, which every user runs themselves. The quickest way is Docker:
>
> 1. `docker run -d --name keeport -p 127.0.0.1:8080:8080 -p 127.0.0.1:8081:8081 ghcr.io/madcoda9000/keeport:latest`
> 2. `docker logs keeport` shows the setup token.
> 3. https://localhost:8081/admin (self-signed certificate): create the administrator with the token, then a user, a vault (Vault files), "Read and write" permission for the user, and a WebDAV app password for the user.
> 4. Extension options: `http://localhost:8080`, the WebDAV username and the app password; unlock the vault in the popup with its master password.
>
> Guide: https://github.com/madcoda9000/KeePort/wiki/Browser-Extension
>
> Permissions: the host permission is optional and requested one site at a time: the address of the user's own KeePort server, and (since 0.36) the site of a login frame embedded in a page, only after the user clicks "Allow and fill". `scripting` with `activeTab` runs a function in the current tab (and its login frames) only when the user clicks "Fill", "Take from this page" or presses the fill shortcut (`commands`, Alt+Shift+L), which counts as a user action for activeTab.
>
> About the validator warnings:
> - `offscreen.*` in background.js: the same background script serves Chromium and Firefox. The offscreen calls run only in Chromium; in Firefox the background page holds the vaults itself and that branch is never reached (see `usesOffscreen` in src/background.ts).
> - innerHTML in assets/react-*.js: React DOM's own code (used for dangerouslySetInnerHTML and SVG in old browsers). The extension's code never sets innerHTML or uses dangerouslySetInnerHTML.
> - Function constructor in assets/vault-host-*.js: `Function("return this")` in the prebuilt bundle of kdbxweb 2.1.1, a webpack fallback that runs only when globalThis does not exist, which never happens in Firefox 140+. The extension's CSP does not allow 'unsafe-eval' anyway.
> - The warning about Firefox for Android and `data_collection_permissions`: the add-on is not offered for Android.

---

## Every new version

1. Wait for the release workflow; it attaches the three packages to the GitHub release.
2. **Chrome:** [Developer Dashboard](https://chrome.google.com/webstore/devconsole) → KeePort Connect → Package → Upload new package (`keeport-connect-chromium-<version>.zip`) → Submit for review. Update the description if features changed.
3. **AMO:** [Developer Hub](https://addons.mozilla.org/developers/addon/keeport-connect/edit) → Upload New Version → `keeport-connect-firefox-<version>.zip`, then the source package `keeport-connect-source-<version>.zip`. Paste the CHANGELOG section as release notes.
4. If permissions changed: update the justifications above, the privacy policy and both store forms.
