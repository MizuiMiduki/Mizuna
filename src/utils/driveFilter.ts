export type DateFilterPreset = 'all' | 'today' | '7d' | '30d' | 'custom';
export type DriveSortKey = 'newest' | 'oldest' | 'name' | 'size';

/**
 * Sorts Drive files by the selected sort key without mutating the source array.
 */
export function sortDriveFiles<
  T extends { name: string; createdAt?: string; size?: number },
>(files: readonly T[], sort: DriveSortKey): T[] {
  if (sort === 'oldest') {
    return [...files].sort((a, b) => {
      const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
      const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
      return (Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb);
    });
  }
  if (sort === 'name') {
    return [...files].sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  }
  if (sort === 'size') {
    return [...files].sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
  }
  return [...files];
}

export interface DateFilterOptions {
  preset: DateFilterPreset;
  fromDate?: string;
  toDate?: string;
  now?: Date;
}

/**
 * Checks whether an ISO timestamp matches the selected date filter preset or custom range.
 */
export function matchesDateFilter(
  createdAt: string | undefined,
  options: DateFilterOptions
): boolean {
  const { preset, fromDate, toDate, now = new Date() } = options;
  if (preset === 'all') return true;
  if (!createdAt) return false;

  const timestamp = Date.parse(createdAt);
  if (Number.isNaN(timestamp)) return false;

  if (preset === 'today') {
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return timestamp >= startOfToday;
  }

  if (preset === '7d') {
    return timestamp >= now.getTime() - 7 * 24 * 60 * 60 * 1000;
  }

  if (preset === '30d') {
    return timestamp >= now.getTime() - 30 * 24 * 60 * 60 * 1000;
  }

  if (preset === 'custom') {
    if (fromDate) {
      const start = parseLocalDateBoundary(fromDate, false);
      if (start !== null && timestamp < start) return false;
    }
    if (toDate) {
      const end = parseLocalDateBoundary(toDate, true);
      if (end !== null && timestamp > end) return false;
    }
    return true;
  }

  return true;
}

function parseLocalDateBoundary(dateStr: string, endOfDay: boolean): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const d = endOfDay
    ? new Date(year, month, day, 23, 59, 59, 999)
    : new Date(year, month, day, 0, 0, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}
