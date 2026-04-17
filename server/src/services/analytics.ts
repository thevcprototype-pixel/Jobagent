import { getDb } from '../db.js';

export type Archetype =
  | 'backend'
  | 'frontend'
  | 'fullstack'
  | 'devops'
  | 'data'
  | 'mobile'
  | 'management'
  | 'other';

// ── Archetype classification ─────────────────────────

const ARCHETYPE_PATTERNS: Array<{ type: Archetype; regex: RegExp }> = [
  { type: 'management', regex: /\b(engineering manager|eng manager|em,?|staff|principal|tech lead|team lead|director|vp of)\b/i },
  { type: 'devops', regex: /\b(devops|sre|site reliability|platform engineer|infrastructure|cloud engineer|kubernetes|terraform)\b/i },
  { type: 'data', regex: /\b(data engineer|data scientist|analytics engineer|ml engineer|machine learning|ai engineer|etl|data platform)\b/i },
  { type: 'mobile', regex: /\b(ios|android|swift|kotlin|react native|flutter|mobile (developer|engineer))\b/i },
  { type: 'fullstack', regex: /\b(full[- ]?stack|full stack)\b/i },
  { type: 'frontend', regex: /\b(front[- ]?end|frontend|ui engineer|web developer|react developer|vue developer|angular developer)\b/i },
  { type: 'backend', regex: /\b(back[- ]?end|backend|api engineer|server[- ]side|microservices|distributed systems)\b/i },
];

export function classifyArchetype(title: string, description: string): Archetype {
  const text = `${title || ''} ${description || ''}`;
  for (const { type, regex } of ARCHETYPE_PATTERNS) {
    if (regex.test(text)) return type;
  }
  return 'other';
}

// ── Funnel ───────────────────────────────────────────

export interface Funnel {
  discovered: number;
  applied: number;
  interviewing: number;
  offered: number;
  rejected: number;
  conversion_rates: {
    apply_rate: number;
    interview_rate: number;
    offer_rate: number;
  };
}

function rate(num: number, den: number): number {
  if (den === 0) return 0;
  return Math.round((num / den) * 1000) / 1000;
}

function dateFloor(range?: string): string | null {
  if (!range || range === 'all') return null;
  const days = parseInt(range, 10);
  if (isNaN(days)) return null;
  return `datetime('now', '-${days} days')`;
}

export function getFunnel(range?: string): Funnel {
  const db = getDb();
  const floor = dateFloor(range);

  const jobsWhere = floor ? `WHERE discovered_at >= ${floor}` : '';
  const appsWhere = floor ? `WHERE applied_at >= ${floor}` : '';

  const discovered = (db.prepare(`SELECT COUNT(*) as c FROM jobs ${jobsWhere}`).get() as { c: number }).c;
  const applied = (db.prepare(`SELECT COUNT(*) as c FROM applications ${appsWhere}`).get() as { c: number }).c;

  const appsByStatus = db
    .prepare(`
      SELECT status, COUNT(*) as c FROM applications
      ${floor ? `WHERE applied_at >= ${floor}` : ''}
      GROUP BY status
    `)
    .all() as Array<{ status: string; c: number }>;

  const byStatus: Record<string, number> = {};
  for (const r of appsByStatus) byStatus[r.status] = r.c;

  // Count interviewing as ever-reached-interview: current interviewing/offered/rejected rows with an interview stage are hard to track without history,
  // so we approximate using current status.
  const interviewing =
    (byStatus.interviewing ?? 0) + (byStatus.offered ?? 0);
  const offered = byStatus.offered ?? 0;
  const rejected = byStatus.rejected ?? 0;

  return {
    discovered,
    applied,
    interviewing,
    offered,
    rejected,
    conversion_rates: {
      apply_rate: rate(applied, discovered),
      interview_rate: rate(interviewing, applied),
      offer_rate: rate(offered, interviewing),
    },
  };
}

// ── Patterns ─────────────────────────────────────────

export interface ArchetypeStats {
  applied: number;
  interviewed: number;
  offered: number;
  rejected: number;
  avg_score: number | null;
  interview_rate: number;
  offer_rate: number;
}

export interface SourceStats {
  applied: number;
  interviewed: number;
  offered: number;
  rejected: number;
  interview_rate: number;
}

export interface Patterns {
  by_archetype: Record<string, ArchetypeStats>;
  by_source: Record<string, SourceStats>;
  top_rejection_reasons: Array<{ reason: string; count: number }>;
  avg_days_to_response: number | null;
}

export function getPatterns(range?: string): Patterns {
  const db = getDb();
  const floor = dateFloor(range);
  const where = floor ? `WHERE a.applied_at >= ${floor}` : '';

  const rows = db
    .prepare(`
      SELECT
        a.status,
        a.rejection_reason,
        a.days_to_response,
        j.archetype,
        j.source,
        j.fit_score
      FROM applications a
      LEFT JOIN jobs j ON a.job_id = j.id
      ${where}
    `)
    .all() as Array<{
    status: string;
    rejection_reason: string | null;
    days_to_response: number | null;
    archetype: string | null;
    source: string | null;
    fit_score: number | null;
  }>;

  const byArchetype: Record<string, ArchetypeStats> = {};
  const bySource: Record<string, SourceStats> = {};
  const rejectionCounts: Record<string, number> = {};
  const responseTimes: number[] = [];

  function ensureArch(key: string): ArchetypeStats {
    if (!byArchetype[key]) {
      byArchetype[key] = {
        applied: 0,
        interviewed: 0,
        offered: 0,
        rejected: 0,
        avg_score: null,
        interview_rate: 0,
        offer_rate: 0,
      };
    }
    return byArchetype[key];
  }

  function ensureSource(key: string): SourceStats {
    if (!bySource[key]) {
      bySource[key] = {
        applied: 0,
        interviewed: 0,
        offered: 0,
        rejected: 0,
        interview_rate: 0,
      };
    }
    return bySource[key];
  }

  const scoreSums: Record<string, { sum: number; count: number }> = {};

  for (const r of rows) {
    const arch = r.archetype || 'unclassified';
    const src = r.source || 'unknown';
    const a = ensureArch(arch);
    const s = ensureSource(src);

    a.applied++;
    s.applied++;

    if (r.status === 'interviewing' || r.status === 'offered') {
      a.interviewed++;
      s.interviewed++;
    }
    if (r.status === 'offered') {
      a.offered++;
      s.offered++;
    }
    if (r.status === 'rejected') {
      a.rejected++;
      s.rejected++;
      const reason = (r.rejection_reason || 'unknown').trim().toLowerCase();
      rejectionCounts[reason] = (rejectionCounts[reason] || 0) + 1;
    }

    if (r.fit_score != null) {
      if (!scoreSums[arch]) scoreSums[arch] = { sum: 0, count: 0 };
      scoreSums[arch].sum += r.fit_score;
      scoreSums[arch].count++;
    }

    if (r.days_to_response != null) {
      responseTimes.push(r.days_to_response);
    }
  }

  // Finalize rates + avg_score
  for (const [key, a] of Object.entries(byArchetype)) {
    a.interview_rate = rate(a.interviewed, a.applied);
    a.offer_rate = rate(a.offered, a.applied);
    const s = scoreSums[key];
    a.avg_score = s ? Math.round((s.sum / s.count) * 10) / 10 : null;
  }
  for (const s of Object.values(bySource)) {
    s.interview_rate = rate(s.interviewed, s.applied);
  }

  const top_rejection_reasons = Object.entries(rejectionCounts)
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const avg_days_to_response =
    responseTimes.length > 0
      ? Math.round((responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length) * 10) / 10
      : null;

  return {
    by_archetype: byArchetype,
    by_source: bySource,
    top_rejection_reasons,
    avg_days_to_response,
  };
}

// ── Recommendations ──────────────────────────────────

export function getRecommendations(range?: string): string[] {
  const patterns = getPatterns(range);
  const funnel = getFunnel(range);
  const recs: string[] = [];

  // Need some minimum volume before offering advice
  if (funnel.applied < 5) {
    return [
      `Only ${funnel.applied} applications so far — too little data for recommendations. Aim for at least 10 tracked applications.`,
    ];
  }

  // Archetype comparison
  const archEntries = Object.entries(patterns.by_archetype).filter(
    ([, s]) => s.applied >= 3
  );
  if (archEntries.length >= 2) {
    archEntries.sort((a, b) => b[1].interview_rate - a[1].interview_rate);
    const best = archEntries[0];
    const worst = archEntries[archEntries.length - 1];
    if (best[1].interview_rate > 0 && best[1].interview_rate >= worst[1].interview_rate * 2) {
      recs.push(
        `Your interview rate for ${best[0]} roles (${Math.round(best[1].interview_rate * 100)}%) is much higher than ${worst[0]} (${Math.round(worst[1].interview_rate * 100)}%). Consider focusing on ${best[0]}.`
      );
    }
  }

  // Source comparison
  const srcEntries = Object.entries(patterns.by_source).filter(([, s]) => s.applied >= 3);
  if (srcEntries.length >= 2) {
    srcEntries.sort((a, b) => b[1].interview_rate - a[1].interview_rate);
    const bestSrc = srcEntries[0];
    const worstSrc = srcEntries[srcEntries.length - 1];
    if (bestSrc[1].interview_rate > 0 && worstSrc[1].interview_rate === 0) {
      recs.push(
        `Jobs from ${worstSrc[0]} have 0% interview rate vs ${Math.round(bestSrc[1].interview_rate * 100)}% from ${bestSrc[0]}. Deprioritize ${worstSrc[0]}.`
      );
    }
  }

  // Overall apply rate warning
  if (funnel.conversion_rates.interview_rate < 0.05 && funnel.applied >= 10) {
    const pct = Math.round(funnel.conversion_rates.interview_rate * 100);
    recs.push(
      `Interview rate is ${pct}% — below the 5% floor. Consider tightening your score_min_apply threshold or revisiting resume keywords.`
    );
  }

  // Top rejection reason
  if (patterns.top_rejection_reasons.length > 0) {
    const top = patterns.top_rejection_reasons[0];
    if (top.count >= 3 && top.reason !== 'unknown') {
      recs.push(
        `Top rejection reason is "${top.reason}" (${top.count} times). Add this as a pre-filter in your job search.`
      );
    }
  }

  if (recs.length === 0) {
    recs.push('No strong patterns detected yet. Keep applying and re-run analytics after more data accumulates.');
  }

  return recs;
}

// ── Days to response computation ─────────────────────

// Called from the applications PATCH handler when status transitions out of 'applied'/'follow_up_sent'
export function computeDaysToResponse(appliedAt: string, respondedAt: Date = new Date()): number {
  const applied = new Date(appliedAt);
  const diff = respondedAt.getTime() - applied.getTime();
  return Math.max(0, Math.round(diff / (1000 * 60 * 60 * 24)));
}
