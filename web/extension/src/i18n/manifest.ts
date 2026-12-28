import { defineMessages } from '../../../shared/i18n/core.ts';

/**
 * Texts of the extension's manifest: the browser shows them in its extension list, the store, the toolbar and the
 * shortcut settings. scripts/package.mjs writes them to _locales/<language>/messages.json. The name stays the same in
 * every language; the description has at most 132 characters (Chrome Web Store).
 */
export default defineMessages({
  en: {
    extName: 'KeePort Connect',
    extShortName: 'KeePort',
    extDescription: 'Fill and copy logins from your self-hosted KeePort vaults. Decrypted only in your browser.',
    commandFill: 'Fill the login (or the one-time code)',
    commandPopup: 'Open KeePort Connect'
  },
  de: {
    extName: 'KeePort Connect',
    extShortName: 'KeePort',
    extDescription: 'Anmeldungen aus deinen selbst gehosteten KeePort-Tresoren ausfüllen und kopieren. Entschlüsselt nur in deinem Browser.',
    commandFill: 'Anmeldung (oder Einmalcode) ausfüllen',
    commandPopup: 'KeePort Connect öffnen'
  },
  fr: {
    extName: 'KeePort Connect',
    extShortName: 'KeePort',
    extDescription: 'Remplissez et copiez les connexions de vos coffres-forts KeePort auto-hébergés. Déchiffrées uniquement dans votre navigateur.',
    commandFill: 'Remplir la connexion (ou le code à usage unique)',
    commandPopup: 'Ouvrir KeePort Connect'
  }
});
