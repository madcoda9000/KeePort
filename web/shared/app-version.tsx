import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import messages from '@shared/i18n/messages/app-version';
import updateMessages from '@shared/i18n/messages/update-notice';
import { useT } from '@shared/i18n/react';

/** Replaced at build time by Vite with the version from the app's package.json. */
declare const __APP_VERSION__: string;

/** The KeePort release version this frontend was built from, e.g. "0.2.1". */
export const APP_VERSION: string = __APP_VERSION__;

/**
 * Shows the KeePort release version as a small badge, so users and admins can tell which release is running. When a
 * newer version is available, a dot on the badge says so, also after the notice was put off.
 * @param props - Optional CSS classes and the newest version when it is newer than the running one.
 */
export function VersionBadge({ className, update }: { className?: string; update?: string | null }) {
  const t = useT(messages);
  const tUpdate = useT(updateMessages);
  const title = update ? tUpdate('badgeTitle', { version: update }) : t('title', { version: APP_VERSION });
  return (
    <Badge
      variant="outline"
      className={cn('h-5 gap-1 px-1.5 font-mono text-[10px] font-normal text-muted-foreground', className)}
      title={title}
    >
      v{APP_VERSION}
      {update && (
        <>
          <span className="size-1.5 rounded-full bg-primary" aria-hidden />
          <span className="sr-only">{title}</span>
        </>
      )}
    </Badge>
  );
}
