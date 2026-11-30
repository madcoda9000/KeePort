import { defineMessages } from '../core.ts';

/** Texts of the notice about a new KeePort version in the admin console and the web vault. */
export default defineMessages({
  en: {
    title: 'KeePort {version} is available',
    running: 'Installed: {current}.',
    released: 'Released {when}.',
    newer: { one: '{count} new version', other: '{count} new versions' },
    securityBadge: 'Security fixes',
    securityAdmin: 'This update includes security fixes. Please install it soon.',
    securityVault: 'This update includes security fixes – let your administrator know.',
    vaultHint: 'Your administrator can install it.',
    howTitle: 'How to update',
    howText: 'On a Synology or QNAP NAS, run the update script. It backs up your data first and goes back to the previous version if something fails.',
    copyCommand: 'Copy command',
    copied: 'Copied',
    guide: 'All ways to update',
    whatsNew: "What's new",
    later: 'Remind me in 7 days',
    newTab: '(opens in a new tab)',
    badgeTitle: 'Update available: KeePort {version}'
  },
  de: {
    title: 'KeePort {version} ist verfügbar',
    running: 'Installiert: {current}.',
    released: 'Veröffentlicht {when}.',
    newer: { one: '{count} neue Version', other: '{count} neue Versionen' },
    securityBadge: 'Sicherheitskorrekturen',
    securityAdmin: 'Dieses Update enthält Sicherheitskorrekturen. Installiere es bitte bald.',
    securityVault: 'Dieses Update enthält Sicherheitskorrekturen – sag deinem Administrator Bescheid.',
    vaultHint: 'Dein Administrator kann es installieren.',
    howTitle: 'So aktualisierst du',
    howText: 'Auf einer Synology- oder QNAP-NAS startest du das Update-Skript. Es sichert vorher deine Daten und kehrt zur vorherigen Version zurück, wenn etwas schiefgeht.',
    copyCommand: 'Befehl kopieren',
    copied: 'Kopiert',
    guide: 'Alle Wege zum Aktualisieren',
    whatsNew: 'Neuerungen ansehen',
    later: 'In 7 Tagen erinnern',
    newTab: '(öffnet in einem neuen Tab)',
    badgeTitle: 'Update verfügbar: KeePort {version}'
  },
  fr: {
    title: 'KeePort {version} est disponible',
    running: 'Version installée : {current}.',
    released: 'Publiée {when}.',
    newer: { one: '{count} nouvelle version', other: '{count} nouvelles versions' },
    securityBadge: 'Correctifs de sécurité',
    securityAdmin: 'Cette mise à jour contient des correctifs de sécurité. Installez-la rapidement.',
    securityVault: 'Cette mise à jour contient des correctifs de sécurité – prévenez votre administrateur.',
    vaultHint: 'Votre administrateur peut l’installer.',
    howTitle: 'Comment mettre à jour',
    howText: 'Sur un NAS Synology ou QNAP, lancez le script de mise à jour. Il sauvegarde d’abord vos données et revient à la version précédente en cas de problème.',
    copyCommand: 'Copier la commande',
    copied: 'Copié',
    guide: 'Toutes les façons de mettre à jour',
    whatsNew: 'Voir les nouveautés',
    later: 'Me le rappeler dans 7 jours',
    newTab: '(s’ouvre dans un nouvel onglet)',
    badgeTitle: 'Mise à jour disponible : KeePort {version}'
  }
});
