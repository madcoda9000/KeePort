import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { CheckIcon, CopyIcon, ExternalLinkIcon, ShieldAlertIcon, SparklesIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { formatRelative } from '@shared/i18n/core';
import messages from '@shared/i18n/messages/update-notice';
import { useT } from '@shared/i18n/react';

/** A newer KeePort release as the server reports it. */
export interface AvailableUpdate {
  /** The running version, e.g. "0.28.1". */
  current: string;
  /** The newest version, e.g. "0.29.0". */
  latest: string;
  /** How many releases are newer than the running one. */
  newerCount: number;
  /** Whether one of the newer releases fixes security problems. */
  security: boolean;
  /** When the newest release was published (ISO date), if known. */
  publishedAt: string | null;
  /** The release page of the newest version, built by the server. */
  releaseUrl: string;
}

/** How long "Remind me later" hides the notice. */
export const SNOOZE_DAYS = 7;
/** How often an open page asks the server again. */
const REFRESH_MS = 6 * 60 * 60 * 1000;
/** Where the dismissed version and the end of the pause are kept in this browser. */
const SNOOZE_KEY = 'keeport-update-snooze';
/** The update command on a Synology or QNAP NAS. */
export const UPDATE_COMMAND = 'sudo bash keeport/scripts/keeport-update.sh';
/** The deployment guide's section about updating. */
export const UPDATE_GUIDE = 'https://github.com/madcoda9000/KeePort/blob/main/docs/DEPLOYMENT.md#-updating';

/**
 * Tells whether the notice for a version is paused in this browser. A newer version than the paused one shows again.
 * @param version - The newest version.
 */
function isSnoozed(version: string): boolean {
  try {
    const saved = JSON.parse(localStorage.getItem(SNOOZE_KEY) ?? 'null') as { version?: string; until?: number } | null;
    return saved?.version === version && typeof saved.until === 'number' && saved.until > Date.now();
  } catch {
    return false;
  }
}

/**
 * Loads the newest release after sign-in and every six hours, and decides whether the notice shows.
 * @param load - Asks the server; returns null when there is nothing newer.
 * @param active - Whether to ask at all, e.g. only while signed in.
 */
export function useUpdateNotice(load: (signal: AbortSignal) => Promise<AvailableUpdate | null>, active: boolean) {
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(/** Asks the server now and then every six hours while active. */ () => {
    if (!active) {
      setUpdate(null);
      return;
    }
    const controller = new AbortController();
    /** Reads the update state; failures keep the last answer, because the notice is only a hint. */
    const refresh = () => {
      load(controller.signal).then(
        /**
         * Stores the answer and shows the notice unless it is paused.
         * @param result - The newer release or null.
         */ (result) => {
          setUpdate(result);
          setHidden(result ? isSnoozed(result.latest) : false);
        },
        /** Ignores errors; the next refresh tries again. */ () => undefined
      );
    };
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    return /** Stops asking when signed out or unmounted. */ () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [active, load]);

  const dismiss = useCallback(/** Hides the notice for this version for seven days in this browser. */ () => {
    if (update) {
      try {
        localStorage.setItem(SNOOZE_KEY, JSON.stringify({ version: update.latest, until: Date.now() + SNOOZE_DAYS * 24 * 60 * 60 * 1000 }));
      } catch {
        // Without storage the notice simply shows again after the next sign-in.
      }
    }
    setHidden(true);
  }, [update]);

  return { update, showNotice: update !== null && !hidden, dismiss };
}

/**
 * The notice about a new version: a dialog on large screens, a card at its place in the page on phones.
 * @param props - The update, whether the notice shows, the admin or vault wording and what "Remind me later" does.
 */
export function UpdateNotice({ update, open, variant, onDismiss }: {
  update: AvailableUpdate | null;
  open: boolean;
  /** The admin console explains how to update; the web vault points to the administrator. */
  variant: 'admin' | 'vault';
  onDismiss: () => void;
}) {
  const isMobile = useIsMobile();
  const t = useT(messages);
  if (!update || !open) return null;
  const Icon = update.security ? ShieldAlertIcon : SparklesIcon;
  const icon = (
    <span
      className={cn(
        'grid size-11 shrink-0 place-items-center rounded-xl text-white shadow-sm',
        update.security ? 'bg-destructive' : 'bg-brand-gradient'
      )}
      aria-hidden
    >
      <Icon className="size-5" />
    </span>
  );
  const title = t('title', { version: update.latest });
  const subtitle = [t('running', { current: update.current }), update.publishedAt ? t('released', { when: formatRelative(update.publishedAt) }) : null]
    .filter(Boolean)
    .join(' ');
  const body = <NoticeBody update={update} variant={variant} />;
  const actions = (
    <>
      <Button type="button" variant="ghost" onClick={onDismiss}>{t('later')}</Button>
      <Button asChild className={update.security ? undefined : 'bg-brand-gradient text-white hover:opacity-90'}>
        <a href={update.releaseUrl} target="_blank" rel="noopener noreferrer">
          {t('whatsNew')} <ExternalLinkIcon data-icon="inline-end" />
          <span className="sr-only"> {t('newTab')}</span>
        </a>
      </Button>
    </>
  );

  if (isMobile) {
    return (
      <Card
        role="status"
        aria-label={title}
        className={cn('overflow-hidden', update.security ? 'border-destructive/50' : 'border-primary/40 bg-gradient-to-br from-primary/10 via-card to-card')}
      >
        <CardHeader className="flex flex-row items-start gap-3">
          {icon}
          <div className="grid gap-1">
            <p className="font-semibold leading-tight">{title}</p>
            <p className="text-sm text-muted-foreground">{subtitle}</p>
          </div>
        </CardHeader>
        <CardContent className="min-w-0">{body}</CardContent>
        <CardFooter className="flex flex-col-reverse gap-2 [&>*]:w-full">{actions}</CardFooter>
      </Card>
    );
  }

  return (
    <Dialog open onOpenChange={/**
      * Closing with Esc, the X or a click outside counts as "Remind me later".
      * @param next - The requested open state.
      */ (next) => { if (!next) onDismiss(); }}>
      <DialogContent className="overflow-hidden sm:max-w-lg">
        <div
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-x-0 top-0 h-28',
            update.security ? 'bg-gradient-to-b from-destructive/15 to-transparent' : 'bg-gradient-to-b from-primary/20 to-transparent'
          )}
        />
        <DialogHeader className="relative flex-row items-center gap-4 text-left">
          {icon}
          <div className="grid gap-1">
            <DialogTitle className="text-lg">{title}</DialogTitle>
            <DialogDescription>{subtitle}</DialogDescription>
          </div>
        </DialogHeader>
        <div className="relative">{body}</div>
        <DialogFooter className="relative">{actions}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The part of the notice that differs between the admin console and the web vault.
 * @param props - The update and which wording to use.
 */
function NoticeBody({ update, variant }: { update: AvailableUpdate; variant: 'admin' | 'vault' }) {
  const t = useT(messages);
  const badges: ReactNode[] = [];
  if (update.newerCount > 1) badges.push(<Badge key="count" variant="secondary">{t('newer', { count: update.newerCount })}</Badge>);
  if (update.security) {
    badges.push(
      <Badge key="security" variant="destructive">
        <ShieldAlertIcon data-icon="inline-start" /> {t('securityBadge')}
      </Badge>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-4 text-sm">
      {badges.length > 0 && <div className="flex flex-wrap gap-2">{badges}</div>}
      {update.security && <p className="font-medium text-destructive">{t(variant === 'admin' ? 'securityAdmin' : 'securityVault')}</p>}
      {variant === 'vault' ? (
        !update.security && <p className="text-muted-foreground">{t('vaultHint')}</p>
      ) : (
        <div className="grid grid-cols-1 gap-2 rounded-lg border bg-muted/40 p-3">
          <p className="font-medium">{t('howTitle')}</p>
          <p className="text-muted-foreground">{t('howText')}</p>
          <CommandLine command={UPDATE_COMMAND} />
          <a className="w-fit text-primary underline-offset-4 hover:underline" href={UPDATE_GUIDE} target="_blank" rel="noopener noreferrer">
            {t('guide')} <ExternalLinkIcon className="inline size-3.5 align-[-2px]" aria-hidden />
            <span className="sr-only"> {t('newTab')}</span>
          </a>
        </div>
      )}
    </div>
  );
}

/**
 * A command in monospace with a button that copies it.
 * @param props - The command to show and copy.
 */
function CommandLine({ command }: { command: string }) {
  const t = useT(messages);
  const [copied, setCopied] = useState(false);

  useEffect(/** Resets the "Copied" state after two seconds. */ () => {
    if (!copied) return;
    const timer = window.setTimeout(/** Shows the copy icon again. */ () => setCopied(false), 2000);
    return /** Cancels the reset when unmounted. */ () => window.clearTimeout(timer);
  }, [copied]);

  /** Copies the command; without clipboard access the text can still be selected by hand. */
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
    } catch {
      // Clipboard not available, e.g. over plain HTTP.
    }
  }

  return (
    <div className="flex items-center gap-2 rounded-md border bg-background py-1 pr-1 pl-3">
      <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">{command}</code>
      <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" onClick={copy} aria-label={copied ? t('copied') : t('copyCommand')} title={t('copyCommand')}>
        {copied ? <CheckIcon /> : <CopyIcon />}
      </Button>
    </div>
  );
}
