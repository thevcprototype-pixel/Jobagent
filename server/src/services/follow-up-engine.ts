import { getDb } from '../db.js';

export type Urgency = 'low' | 'normal' | 'high' | 'overdue';

export interface UrgencyWindow {
  normalDays: number;
  highDays: number;
  overdueDays: number;
}

// Status-specific follow-up cadence measured in business days since stage_changed_at.
const WINDOWS: Record<string, UrgencyWindow> = {
  applied: { normalDays: 5, highDays: 7, overdueDays: 10 },
  follow_up_sent: { normalDays: 3, highDays: 5, overdueDays: 7 },
  interviewing: { normalDays: 0, highDays: 1, overdueDays: 2 },
};

interface ApplicationRow {
  id: string;
  status: string;
  applied_at: string | null;
  stage_changed_at: string | null;
  follow_up_count: number | null;
  last_follow_up_at: string | null;
}

// Count business days (Mon–Fri) between two dates, inclusive of start, exclusive of end.
export function businessDaysBetween(from: Date, to: Date): number {
  if (to <= from) return 0;
  const msPerDay = 24 * 60 * 60 * 1000;
  let days = 0;
  const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  while (cursor < end) {
    const dow = cursor.getDay();
    if (dow !== 0 && dow !== 6) days++;
    cursor.setTime(cursor.getTime() + msPerDay);
  }
  return days;
}

export function computeUrgency(app: ApplicationRow, now: Date = new Date()): Urgency {
  // Terminal states don't need follow-up
  if (['offered', 'rejected', 'withdrawn'].includes(app.status)) return 'low';

  // Exhausted follow-ups => low priority (can't take action)
  if ((app.follow_up_count ?? 0) >= 2 && app.status === 'follow_up_sent') return 'low';

  const window = WINDOWS[app.status];
  if (!window) return 'normal';

  const anchor = app.stage_changed_at || app.last_follow_up_at || app.applied_at;
  if (!anchor) return 'normal';

  const days = businessDaysBetween(new Date(anchor), now);

  if (days >= window.overdueDays) return 'overdue';
  if (days >= window.highDays) return 'high';
  if (days >= window.normalDays) return 'normal';
  return 'low';
}

// Recompute urgency for every non-terminal application and persist.
export function recomputeAllUrgencies(): void {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, status, applied_at, stage_changed_at, follow_up_count, last_follow_up_at
       FROM applications
       WHERE status NOT IN ('offered', 'rejected', 'withdrawn')`
    )
    .all() as ApplicationRow[];

  const update = db.prepare('UPDATE applications SET urgency = ? WHERE id = ?');
  const now = new Date();
  const tx = db.transaction(() => {
    for (const row of rows) {
      update.run(computeUrgency(row, now), row.id);
    }
  });
  tx();
}

const URGENCY_ORDER: Record<Urgency, number> = {
  overdue: 0,
  high: 1,
  normal: 2,
  low: 3,
};

export function sortByUrgency<T extends { urgency?: string | null }>(items: T[]): T[] {
  return [...items].sort(
    (a, b) =>
      (URGENCY_ORDER[(a.urgency as Urgency) || 'normal'] ?? 2) -
      (URGENCY_ORDER[(b.urgency as Urgency) || 'normal'] ?? 2)
  );
}

export function getUrgencyCounts(): Record<Urgency, number> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT urgency, COUNT(*) as count FROM applications
       WHERE status NOT IN ('offered', 'rejected', 'withdrawn')
       GROUP BY urgency`
    )
    .all() as Array<{ urgency: string | null; count: number }>;

  const counts: Record<Urgency, number> = { overdue: 0, high: 0, normal: 0, low: 0 };
  for (const r of rows) {
    const key = (r.urgency || 'normal') as Urgency;
    if (key in counts) counts[key] = r.count;
  }
  return counts;
}

// Returns count of applications where the next follow-up should happen today (overdue or high).
export function getDueTodayCount(): number {
  const counts = getUrgencyCounts();
  return counts.overdue + counts.high;
}
