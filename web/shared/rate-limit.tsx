import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ExternalLinkIcon, InfoIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import messages from '@shared/i18n/messages/rate-limit';
import { useT } from '@shared/i18n/react';

/** Where the end of the pause is kept, so reloading the page does not allow another blocked attempt. */
const STORAGE_KEY = 'keeport-sign-in-paused-until';
/** The longest pause the server's one-minute window can cause. */
const MAX_SECONDS = 60;
/** The deployment guide's section about trusting a reverse proxy. */
const PROXY_GUIDE = 'https://github.com/madcoda9000/KeePort/blob/main/docs/DEPLOYMENT.md#-trust-your-reverse-proxy';

const listeners = new Set<() => void>();
let pausedUntil = readStored();

/** Reads the end of a pause from this tab's session storage; 0 when there is none or storage is unavailable. */
function readStored(): number {
  try {
    const value = Number(sessionStorage.getItem(STORAGE_KEY));
    return Number.isFinite(value) && value > Date.now() ? value : 0;
  } catch {
    return 0;
  }
}

/**
 * Stores a new end of the pause and tells the sign-in screens.
 * @param until - The time in milliseconds when signing in works again, or 0 to end the pause.
 */
function setPausedUntil(until: number) {
  pausedUntil = until;
  try {
    if (until) sessionStorage.setItem(STORAGE_KEY, String(until));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Without storage the pause still holds until the page is reloaded.
  }
  listeners.forEach(/** Notifies one subscriber. @param listener - The subscriber. */ (listener) => listener());
}

/**
 * Reads the seconds to wait from a rejected request: the "retryAfter" field of the body, else the Retry-After header.
 * @param body - The parsed JSON body, if any.
 * @param response - The HTTP response.
 */
export function readRetryAfter(body: { retryAfter?: unknown } | null | undefined, response: Response): number | undefined {
  const fromBody = typeof body?.retryAfter === 'number' ? body.retryAfter : undefined;
  const fromHeader = Number(response.headers.get('Retry-After'));
  const seconds = fromBody ?? (Number.isFinite(fromHeader) && fromHeader > 0 ? fromHeader : undefined);
  return seconds === undefined ? undefined : Math.min(MAX_SECONDS, Math.max(1, Math.ceil(seconds)));
}

/**
 * Starts the pause when a sign-in request was refused by the rate limit; other requests and errors are ignored.
 * @param path - The API path of the request.
 * @param status - The HTTP status of the answer.
 * @param code - The server's error code.
 * @param retryAfter - The seconds to wait, if known.
 */
export function noteRateLimit(path: string, status: number, code: string | undefined, retryAfter: number | undefined) {
  if (status !== 429 || code !== 'rate_limited') return;
  if (!path.startsWith('/api/auth/') && !path.startsWith('/api/admin/auth/')) return;
  setPausedUntil(Date.now() + (retryAfter ?? MAX_SECONDS) * 1000);
}

/**
 * Tells whether an error is the sign-in rate limit, so the screens show the card instead of an error line.
 * @param error - The caught error.
 */
export function isRateLimited(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'rate_limited';
}

/**
 * Subscribes to changes of the pause.
 * @param listener - Called when the pause starts or ends.
 */
function subscribe(listener: () => void) {
  listeners.add(listener);
  return /** Unsubscribes. */ () => listeners.delete(listener);
}

/** Returns the end of the current pause. */
function snapshot() {
  return pausedUntil;
}

/**
 * Shows the sign-in flow, or, while signing in is paused, a card that explains why and counts down. The flow stays
 * mounted but hidden, so the username is still there afterwards; the password is cleared and gets the focus.
 * @param props - The wording for the web vault or the admin console, and the sign-in flow.
 */
export function SignInPauseGate({ variant, children }: { variant: 'vault' | 'admin'; children: ReactNode }) {
  const until = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [now, setNow] = useState(() => Date.now());
  const flow = useRef<HTMLDivElement>(null);
  const paused = until > now;
  const wasPaused = useRef(paused);

  useEffect(/** Ticks every quarter second while paused and ends the pause when the time is up. */ () => {
    if (!until) return;
    setNow(Date.now());
    const timer = window.setInterval(/** Updates the clock and ends the pause at zero. */ () => {
      const current = Date.now();
      setNow(current);
      if (current >= until) {
        window.clearInterval(timer);
        setPausedUntil(0);
      }
    }, 250);
    return /** Stops ticking. */ () => window.clearInterval(timer);
  }, [until]);

  useEffect(/** After a pause, clears the password fields and moves the focus there. */ () => {
    if (paused) {
      wasPaused.current = true;
      return;
    }
    if (!wasPaused.current || !flow.current) return;
    wasPaused.current = false;
    const passwords = Array.from(flow.current.querySelectorAll<HTMLInputElement>('input[type="password"]'));
    for (const input of passwords) input.value = '';
    (passwords[0] ?? flow.current.querySelector<HTMLInputElement>('input:not([type="hidden"])'))?.focus();
  }, [paused]);

  return (
    <>
      {paused && <PauseCard variant={variant} until={until} now={now} />}
      <div ref={flow} hidden={paused}>{children}</div>
    </>
  );
}

/**
 * The card itself: a ring that empties, the remaining time, why it happened and what to do.
 * @param props - Wording, the end of the pause and the current time.
 */
function PauseCard({ variant, until, now }: { variant: 'vault' | 'admin'; until: number; now: number }) {
  const t = useT(messages);
  const heading = useRef<HTMLHeadingElement>(null);
  const [startedAt] = useState(now);
  const [announcement, setAnnouncement] = useState('');
  // Never more than the server's one-minute window, also in the first render with the clock from before the click.
  const remaining = Math.min(MAX_SECONDS, Math.max(0, Math.ceil((until - now) / 1000)));
  const length = Math.min(MAX_SECONDS, Math.max(1, Math.ceil((until - startedAt) / 1000)));
  const progress = Math.min(1, remaining / length);
  const time = remaining > 60 ? `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` : t('seconds', { count: remaining });
  const radius = 44;
  const circumference = 2 * Math.PI * radius;

  useEffect(/** Moves the focus to the heading and announces the pause once. */ () => {
    heading.current?.focus();
    setAnnouncement(t('started', { time }));
    // Only when the card appears; the countdown is not read out every second.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(/** Announces the last ten seconds once. */ () => {
    if (remaining === 10) setAnnouncement(t('almost'));
    if (remaining === 0) setAnnouncement(t('done'));
  }, [remaining, t]);

  return (
    <section aria-labelledby="sign-in-paused-title" className="grid gap-5">
      <p aria-live="polite" className="sr-only">{announcement}</p>
      <div className="flex items-center gap-4">
        <div className="relative grid size-24 shrink-0 place-items-center" aria-hidden>
          <svg viewBox="0 0 100 100" className="absolute inset-0 size-full -rotate-90">
            <circle cx="50" cy="50" r={radius} className="fill-none stroke-muted" strokeWidth="7" />
            <circle
              cx="50"
              cy="50"
              r={radius}
              className="fill-none stroke-primary transition-[stroke-dashoffset] duration-300 ease-linear motion-reduce:transition-none"
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - progress)}
            />
          </svg>
          <span className="font-mono text-2xl font-semibold tabular-nums">
            {remaining > 60 ? time : remaining}
          </span>
        </div>
        <h2 id="sign-in-paused-title" ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none">
          {t('title')}
        </h2>
      </div>
      <p className="text-sm text-muted-foreground">{t('why')}</p>
      <p className="text-sm font-medium">{t('wait', { time })}</p>
      <div className="flex gap-3 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
        <InfoIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <div className="grid gap-1">
          <p>{t(variant === 'admin' ? 'adminHint' : 'vaultHint')}</p>
          {variant === 'admin' && (
            <a className="w-fit text-primary underline-offset-4 hover:underline" href={PROXY_GUIDE} target="_blank" rel="noopener noreferrer">
              {t('adminGuide')} <ExternalLinkIcon className="inline size-3.5 align-[-2px]" aria-hidden />
              <span className="sr-only"> {t('newTab')}</span>
            </a>
          )}
        </div>
      </div>
      <Button type="button" className="w-full" disabled>
        {t('back')}
      </Button>
    </section>
  );
}
