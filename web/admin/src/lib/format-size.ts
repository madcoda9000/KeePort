import { formatNumber } from '@shared/i18n/core';

/**
 * Formats a size in bytes, kilobytes, megabytes or gigabytes in the current language.
 * @param size - The size in bytes.
 */
export function formatSize(size: number) {
  if (size < 1024) return `${formatNumber(size)} B`;
  if (size < 1024 * 1024) return `${formatNumber(size / 1024, { maximumFractionDigits: 1 })} KB`;
  if (size < 1024 * 1024 * 1024) return `${formatNumber(size / (1024 * 1024), { maximumFractionDigits: 1 })} MB`;
  return `${formatNumber(size / (1024 * 1024 * 1024), { maximumFractionDigits: 1 })} GB`;
}
