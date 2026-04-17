import { getDb, getPreference } from '../db.js';
import { complete } from './llm-client.js';
import { classifyArchetype } from './analytics.js';

export interface ScoreBreakdown {
  skill_match: number;
  seniority_fit: number;
  location_fit: number;
  salary_fit: number;
  legitimacy: number;
  overall: number;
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
  is_live?: string | null;
  ghost_signals?: string | null;
}

interface ResumeRow {
  raw_text: string | null;
  skills: string | null;
}

// ── Rule-based scorers ───────────────────────────────

function scoreLocation(job: JobRow): number {
  const jobLoc = (job.location || '').toLowerCase().trim();
  if (!jobLoc) return 3; // unknown = neutral

  const prefLocations = getPreference('locations').toLowerCase();
  const remotePref = getPreference('remote_preference').toLowerCase();

  // Remote jobs
  if (jobLoc.includes('remote')) {
    if (remotePref === 'remote' || remotePref === 'hybrid') return 5;
    if (remotePref === 'onsite') return 2;
    return 4; // no preference set, remote is generally good
  }

  // Check if job location matches any preferred location
  const prefList = prefLocations.split(',').map((l) => l.trim()).filter(Boolean);
  if (prefList.length === 0) return 3; // no preference = neutral

  for (const pref of prefList) {
    if (jobLoc.includes(pref) || pref.includes(jobLoc)) return 5;
  }

  // Same province/state partial match
  const provinces = ['ontario', 'british columbia', 'alberta', 'quebec'];
  for (const prov of provinces) {
    const jobInProv = jobLoc.includes(prov);
    const prefInProv = prefList.some((p) => p.includes(prov));
    if (jobInProv && prefInProv) return 4;
  }

  return 2; // no match
}

function scoreSalary(job: JobRow): number {
  const salaryMin = getPreference('salary_min');
  if (!salaryMin || !job.salary) return 3; // unknown = neutral

  const minNum = parseInt(salaryMin.replace(/[^0-9]/g, ''), 10);
  if (isNaN(minNum) || minNum === 0) return 3;

  // Extract numbers from salary string
  const nums = job.salary.match(/[\d,]+/g);
  if (!nums || nums.length === 0) return 3;

  const salaryNums = nums.map((n) => parseInt(n.replace(/,/g, ''), 10)).filter((n) => n > 1000);
  if (salaryNums.length === 0) return 3;

  const maxSalary = Math.max(...salaryNums);

  // Normalize — could be hourly vs annual
  const annualized = maxSalary < 500 ? maxSalary * 2080 : maxSalary;

  const ratio = annualized / minNum;
  if (ratio >= 1.3) return 5;
  if (ratio >= 1.1) return 4;
  if (ratio >= 0.95) return 3;
  if (ratio >= 0.8) return 2;
  return 1;
}

export function detectGhostSignals(job: JobRow): string[] {
  const desc = (job.description || '').toLowerCase();
  const signals: string[] = [];

  if (desc.length > 0 && desc.length < 100) {
    signals.push('thin_description');
  }

  if (job.posted_at) {
    const posted = new Date(job.posted_at);
    const age = (Date.now() - posted.getTime()) / (1000 * 60 * 60 * 24);
    if (age > 60) signals.push('stale_posting_60d');
    else if (age > 30) signals.push('stale_posting_30d');
  }

  const redFlags = [
    'competitive compensation',
    'unlimited earning potential',
    'be your own boss',
    'commission only',
    'multi-level',
    'no experience necessary',
    'work from home opportunity',
  ];
  for (const flag of redFlags) {
    if (desc.includes(flag)) signals.push(`red_flag:${flag}`);
  }

  if (
    desc.length > 200 &&
    !desc.match(
      /\b(python|java|javascript|react|node|sql|aws|docker|kubernetes|typescript|go|rust|c\+\+|angular|vue)\b/i
    ) &&
    !desc.match(/\b(years? (of )?experience|bachelor|master|degree)\b/i)
  ) {
    signals.push('vague_requirements');
  }

  if (job.salary == null && desc.includes('competitive')) {
    signals.push('no_salary_competitive_language');
  }

  // Check repost frequency against other jobs with same company+title
  if (job.company && job.title) {
    const db = getDb();
    const count = db
      .prepare(
        'SELECT COUNT(*) as count FROM jobs WHERE company = ? AND title = ? AND id != ?'
      )
      .get(job.company, job.title, job.id) as { count: number };
    if (count.count >= 2) signals.push('repeat_posting');
  }

  return signals;
}

function scoreLegitimacy(job: JobRow): number {
  let score = 4; // start optimistic

  // Use stored liveness if available
  if (job.is_live === 'expired') return 1;
  if (job.is_live === 'suspicious') score -= 1;

  // Prefer persisted ghost_signals if we have them, else compute
  let signals: string[] = [];
  if (job.ghost_signals) {
    try {
      const parsed = JSON.parse(job.ghost_signals);
      if (Array.isArray(parsed)) signals = parsed;
    } catch {
      signals = detectGhostSignals(job);
    }
  } else {
    signals = detectGhostSignals(job);
  }

  const weights: Record<string, number> = {
    thin_description: -1.5,
    stale_posting_60d: -1,
    stale_posting_30d: -0.5,
    vague_requirements: -0.5,
    no_salary_competitive_language: -0.5,
    repeat_posting: -0.5,
  };

  for (const sig of signals) {
    if (sig.startsWith('red_flag:')) score -= 0.5;
    else if (weights[sig] !== undefined) score += weights[sig];
  }

  // Cap legitimacy at 2.0 if there are more than 2 ghost signals
  let result = Math.max(1, Math.min(5, Math.round(score * 10) / 10));
  if (signals.length > 2) result = Math.min(result, 2.0);
  return result;
}

// ── LLM-based scorers ───────────────────────────────

async function scoreSkillMatch(job: JobRow, resume: ResumeRow): Promise<number> {
  const jd = (job.description || job.title || '').slice(0, 3000);
  const resumeText = (resume.raw_text || resume.skills || '').slice(0, 3000);

  if (!jd || !resumeText) return 3;

  const prompt = `Rate how well this candidate's resume matches the job requirements. Return ONLY a JSON object.

JOB DESCRIPTION:
${jd}

RESUME:
${resumeText}

Return exactly: {"score": <number 1.0-5.0>, "reason": "<one sentence>"}
- 5 = perfect match, has all required skills
- 4 = strong match, missing 1-2 minor skills
- 3 = moderate match, has core skills but missing several
- 2 = weak match, only a few overlapping skills
- 1 = poor match, completely different domain`;

  try {
    const raw = await complete(prompt, 'You are a job-resume matching evaluator. Return only valid JSON.');
    const parsed = JSON.parse(raw.replace(/```json?\n?/g, '').replace(/```/g, '').trim());
    return Math.max(1, Math.min(5, Math.round(parsed.score * 10) / 10));
  } catch {
    return 3; // fallback on LLM failure
  }
}

async function scoreSeniorityFit(job: JobRow, resume: ResumeRow): Promise<number> {
  const jd = (job.description || job.title || '').slice(0, 2000);
  const resumeText = (resume.raw_text || '').slice(0, 2000);

  if (!jd || !resumeText) return 3;

  const prompt = `Rate how well the candidate's experience level matches this job's seniority requirements. Return ONLY a JSON object.

JOB:
${jd}

RESUME:
${resumeText}

Return exactly: {"score": <number 1.0-5.0>, "reason": "<one sentence>"}
- 5 = exact seniority match
- 4 = close match (e.g., mid applying to mid-senior)
- 3 = somewhat off (e.g., junior applying to mid)
- 2 = significant gap (e.g., junior applying to senior)
- 1 = complete mismatch (e.g., intern applying to principal)`;

  try {
    const raw = await complete(prompt, 'You are a seniority-level evaluator. Return only valid JSON.');
    const parsed = JSON.parse(raw.replace(/```json?\n?/g, '').replace(/```/g, '').trim());
    return Math.max(1, Math.min(5, Math.round(parsed.score * 10) / 10));
  } catch {
    return 3;
  }
}

// ── Main scorer ──────────────────────────────────────

export async function scoreJob(jobId: string): Promise<ScoreBreakdown> {
  const db = getDb();

  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as JobRow | undefined;
  if (!job) throw new Error(`Job not found: ${jobId}`);

  const resume = db
    .prepare('SELECT raw_text, skills FROM resumes WHERE is_active = 1 LIMIT 1')
    .get() as ResumeRow | undefined;

  // Rule-based dimensions
  const location_fit = scoreLocation(job);
  const salary_fit = scoreSalary(job);
  const legitimacy = scoreLegitimacy(job);

  // LLM-based dimensions (fallback to 3 if no resume)
  let skill_match = 3;
  let seniority_fit = 3;

  if (resume) {
    [skill_match, seniority_fit] = await Promise.all([
      scoreSkillMatch(job, resume),
      scoreSeniorityFit(job, resume),
    ]);
  }

  // Weighted average: skill 35%, seniority 25%, location 15%, salary 15%, legitimacy 10%
  const overall =
    Math.round(
      (skill_match * 0.35 +
        seniority_fit * 0.25 +
        location_fit * 0.15 +
        salary_fit * 0.15 +
        legitimacy * 0.1) *
        10
    ) / 10;

  const breakdown: ScoreBreakdown = {
    skill_match,
    seniority_fit,
    location_fit,
    salary_fit,
    legitimacy,
    overall,
  };

  // Classify archetype from title + description for Phase 5 analytics
  const archetype = classifyArchetype(job.title || '', job.description || '');

  // Persist
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE jobs SET fit_score = ?, score_breakdown = ?, scored_at = ?, archetype = ? WHERE id = ?'
  ).run(overall, JSON.stringify(breakdown), now, archetype, jobId);

  // Auto-skip below threshold
  const autoSkip = parseFloat(getPreference('score_auto_skip') || '2.5');
  if (overall < autoSkip && job.status === 'new') {
    db.prepare("UPDATE jobs SET status = 'skipped' WHERE id = ?").run(jobId);
  }

  return breakdown;
}

export async function scoreJobsBatch(jobIds: string[]): Promise<Record<string, ScoreBreakdown>> {
  const results: Record<string, ScoreBreakdown> = {};

  // Score sequentially to avoid hammering LLM
  for (const id of jobIds) {
    try {
      results[id] = await scoreJob(id);
    } catch (err) {
      console.error(`Failed to score job ${id}:`, err);
    }
  }

  return results;
}
