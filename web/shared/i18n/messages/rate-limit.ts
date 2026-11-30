import { defineMessages } from '../core.ts';

/** Texts of the card shown while sign-in is paused after too many attempts. */
export default defineMessages({
  en: {
    title: 'Too many sign-in attempts',
    why: 'There were too many sign-in attempts from this device or network in the last minute. To protect accounts against guessed passwords, signing in is paused for a short time.',
    wait: 'You can try again in {time}. The sign-in then opens again by itself.',
    seconds: { one: '{count} second', other: '{count} seconds' },
    vaultHint: 'Does this happen often although you did not mistype? Let your administrator know.',
    adminHint: 'Does this happen often? If many devices reach KeePort through one address, e.g. a reverse proxy, add the proxy to KEEPORT_TRUSTED_PROXIES or raise the limit under Settings → Rate limits.',
    adminGuide: 'Trust your reverse proxy',
    newTab: '(opens in a new tab)',
    back: 'Back to sign-in',
    started: 'Signing in is paused for {time}.',
    almost: 'Signing in is possible again in 10 seconds.',
    done: 'You can sign in again.'
  },
  de: {
    title: 'Zu viele Anmeldeversuche',
    why: 'Von diesem Gerät oder Netzwerk kamen in der letzten Minute zu viele Anmeldeversuche. Zum Schutz vor erratenen Passwörtern ist die Anmeldung kurz gesperrt.',
    wait: 'Du kannst es in {time} erneut versuchen. Die Anmeldung öffnet sich dann von selbst wieder.',
    seconds: { one: '{count} Sekunde', other: '{count} Sekunden' },
    vaultHint: 'Passiert das öfter, obwohl du dich nicht vertippt hast? Sag deinem Administrator Bescheid.',
    adminHint: 'Passiert das öfter? Erreichen viele Geräte KeePort über eine Adresse, z. B. einen Reverse Proxy, trag den Proxy unter KEEPORT_TRUSTED_PROXIES ein oder erhöhe das Limit unter Einstellungen → Anfragelimits.',
    adminGuide: 'Reverse Proxy vertrauen',
    newTab: '(öffnet in einem neuen Tab)',
    back: 'Zurück zur Anmeldung',
    started: 'Die Anmeldung ist für {time} gesperrt.',
    almost: 'In 10 Sekunden kannst du dich wieder anmelden.',
    done: 'Du kannst dich wieder anmelden.'
  },
  fr: {
    title: 'Trop de tentatives de connexion',
    why: 'Trop de tentatives de connexion ont eu lieu depuis cet appareil ou ce réseau au cours de la dernière minute. Pour protéger les comptes contre les mots de passe devinés, la connexion est suspendue un court instant.',
    wait: 'Vous pourrez réessayer dans {time}. La connexion se rouvrira ensuite d’elle-même.',
    seconds: { one: '{count} seconde', other: '{count} secondes' },
    vaultHint: 'Cela arrive souvent alors que vous ne vous êtes pas trompé ? Prévenez votre administrateur.',
    adminHint: 'Cela arrive souvent ? Si de nombreux appareils atteignent KeePort par une seule adresse, par exemple un proxy inverse, ajoutez ce proxy à KEEPORT_TRUSTED_PROXIES ou augmentez la limite dans Paramètres → Limites de requêtes.',
    adminGuide: 'Faire confiance au proxy inverse',
    newTab: '(s’ouvre dans un nouvel onglet)',
    back: 'Retour à la connexion',
    started: 'La connexion est suspendue pendant {time}.',
    almost: 'La connexion sera de nouveau possible dans 10 secondes.',
    done: 'Vous pouvez vous reconnecter.'
  }
});
