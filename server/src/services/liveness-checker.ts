import { getDb } from '../db.js';
import { detectGhostSignals } from './job-scorer.js';

export type LivenessStatus = 'active' | 'expired' | 'suspicious' | 'unknown';

export interface LivenessResult {
  is_live: LivenessStatus;
  ghost_signals: string[];
  checked_at: string;
}

interface JobRow {
  id: string;
  title: string;
  company: string;
  location: string;
  salary: string | null;
  description: string | null;
  skills: string | null;
  posted_at: string | null;
  status: string;
  is_live: string | null;
  ghost_signals: string | null;
}

// Rule-based inference for when no browser check is available.
// The actual page-fetch check is handled by the liveness-checker SKILL
// via PATCH /api/jobs/:id with explicit is_live. This function provides
// a best-effort offline inference from stored data.
export function inferLiveness(job: JobRow): LivenessResult {
  const signals = detectGhostSignals(job);
  const checked_at = new Date().toISOString();

  let is_live: LivenessStatus = 'unknown';

  // Stale + thin = likely expired/ghost
  if (signals.includes('stale_posting_60d') && signals.length >= 2) {
    is_live = 'expired';
  } else if (signals.length >= 3) {
    is_live = 'suspicious';
  } else if (signals.length >= 1) {
    is_live = 'suspicious';
  } else if (job.description && job.description.length > 150) {
    is_live = 'active';
  }

  return { is_live, ghost_signals: signals, checked_at };
}

export function checkAndPersistLiveness(jobId: string): LivenessResult {
  const db = getDb();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as
    | JobRow
    | undefined;
  if (!job) throw new Error(`Job not found: ${jobId}`);

  const result = inferLiveness(job);

  db.prepare(
    'UPDATE jobs SET is_live = ?, ghost_signals = ?, liveness_checked_at = ? WHERE id = ?'
  ).run(
    result.is_live,
    JSON.stringify(result.ghost_signals),
    result.checked_at,
    jobId
  );

  // Auto-skip expired
  if (result.is_live === 'expired' && job.status === 'new') {
    db.prepare("UPDATE jobs SET status = 'skipped' WHERE id = ?").run(jobId);
  }

  return result;
}

export function checkAndPersistLivenessBatch(
  jobIds: string[]
): Record<string, LivenessResult> {
  const results: Record<string, LivenessResult> = {};
  for (const id of jobIds) {
    try {
      results[id] = checkAndPersistLiveness(id);
    } catch (err) {
      console.error(`Failed to check liveness for ${id}:`, err);
    }
  }
  return results;
}
