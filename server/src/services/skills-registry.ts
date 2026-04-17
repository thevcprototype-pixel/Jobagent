import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import matter from 'gray-matter';

import { getDb } from '../db.js';

/**
 * Skills registry — scans `skills/<name>/SKILL.md`, parses YAML frontmatter,
 * and exposes a typed catalog used by the `/api/skills` routes and the
 * SkillsPage dashboard. Caches by file mtime so subsequent reads are cheap.
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// `dist/` lives at server/dist/services, so go up three to reach repo root.
const REPO_ROOT = path.resolve(__dirname, '../../..');
const SKILLS_DIR = path.resolve(REPO_ROOT, 'skills');

export type SkillCategory =
  | 'discovery'
  | 'application'
  | 'tracking'
  | 'outreach'
  | 'authoring'
  | 'maintenance'
  | 'orchestration';

export interface SkillInputSpec {
  key: string;
  label?: string;
  type?: 'string' | 'number' | 'boolean' | 'select';
  required?: boolean;
  default?: string | number | boolean;
  options?: string[];
  placeholder?: string;
  description?: string;
}

export interface SkillFrontmatter {
  name: string;
  description: string;
  title?: string;
  category?: SkillCategory;
  /** OpenClaw plugin to spawn (jobs|extract|research|generic|forms). */
  plugin?: string;
  /** Form fields for the "Run skill" modal. */
  inputs?: SkillInputSpec[];
  /** Effects this skill writes back (e.g. "jobs", "applications"). */
  outputs?: string[];
  /** Approval / safety notes shown in the UI. */
  safety?: string[];
  /**
   * Phase 5 safety gate. When true, the run-worker persists the run as
   * `queued` with `status_detail='awaiting_approval'` and waits for an explicit
   * POST /api/runs/:id/approve before spawning the subprocess.
   */
  requires_approval?: boolean;
  /**
   * Hard per-day ceiling. When set, the run-worker refuses to spawn a run of
   * this skill if today's completed+running runs already equal the cap.
   * Skills that mutate applications (e.g. job-apply) should set this.
   */
  daily_limit?: number | null;
  /** Rough wall-clock estimate so users know what to expect. */
  estimated_runtime_min?: number;
  [key: string]: unknown;
}

export interface SkillSummary {
  /** Skill identifier (== folder name). */
  name: string;
  /** Path of the SKILL.md relative to repo root. */
  path: string;
  /** Frontmatter parsed out of the file head. */
  frontmatter: SkillFrontmatter;
  /** Markdown body (everything after the frontmatter block). */
  body: string;
  /** Last modification time of the SKILL.md file. */
  mtime: string;
}

export interface SkillLastRun {
  id: string;
  status: string;
  started_at: string | null;
  finished_at: string | null;
  steps_taken: number;
  error: string | null;
}

interface CacheEntry {
  mtimeMs: number;
  skill: SkillSummary;
}

class SkillsRegistry {
  private readonly cache = new Map<string, CacheEntry>();

  /** Discover and parse every skill in `skills/`. */
  list(): SkillSummary[] {
    if (!fs.existsSync(SKILLS_DIR)) return [];

    const folders = fs
      .readdirSync(SKILLS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    const out: SkillSummary[] = [];
    for (const name of folders) {
      const skill = this.read(name);
      if (skill) out.push(skill);
    }
    return out;
  }

  /** Read a single skill by name (folder). Returns null if missing. */
  read(name: string): SkillSummary | null {
    const file = path.join(SKILLS_DIR, name, 'SKILL.md');
    if (!fs.existsSync(file)) return null;

    const stat = fs.statSync(file);
    const cached = this.cache.get(name);
    if (cached && cached.mtimeMs === stat.mtimeMs) return cached.skill;

    const raw = fs.readFileSync(file, 'utf8');
    const parsed = matter(raw);
    const frontmatter: SkillFrontmatter = {
      // Default the name to the folder so a missing `name:` doesn't break the registry.
      name,
      description: '',
      ...(parsed.data as Record<string, unknown>),
    } as SkillFrontmatter;

    const skill: SkillSummary = {
      name,
      path: path.relative(REPO_ROOT, file),
      frontmatter,
      body: parsed.content.trim(),
      mtime: stat.mtime.toISOString(),
    };
    this.cache.set(name, { mtimeMs: stat.mtimeMs, skill });
    return skill;
  }

  /** Overwrite a SKILL.md with new markdown body (preserving frontmatter). */
  writeBody(name: string, newBody: string): SkillSummary | null {
    const file = path.join(SKILLS_DIR, name, 'SKILL.md');
    if (!fs.existsSync(file)) return null;
    const existing = matter(fs.readFileSync(file, 'utf8'));
    const merged = matter.stringify(newBody, existing.data);
    fs.writeFileSync(file, merged, 'utf8');
    this.cache.delete(name);
    return this.read(name);
  }

  /** Overwrite frontmatter fields (shallow merge) on a SKILL.md. */
  writeFrontmatter(
    name: string,
    patch: Partial<SkillFrontmatter>
  ): SkillSummary | null {
    const file = path.join(SKILLS_DIR, name, 'SKILL.md');
    if (!fs.existsSync(file)) return null;
    const existing = matter(fs.readFileSync(file, 'utf8'));
    const data = { ...existing.data, ...patch };
    const merged = matter.stringify(existing.content, data);
    fs.writeFileSync(file, merged, 'utf8');
    this.cache.delete(name);
    return this.read(name);
  }

  /** Latest run for each skill, keyed by skill name. */
  lastRuns(): Map<string, SkillLastRun> {
    const rows = getDb()
      .prepare(
        `SELECT id, skill, status, started_at, finished_at, steps_taken, error
         FROM agent_runs
         WHERE id IN (
           SELECT MAX(id) FROM agent_runs GROUP BY skill
         )`
      )
      .all() as Array<{
        id: string;
        skill: string;
        status: string;
        started_at: string | null;
        finished_at: string | null;
        steps_taken: number;
        error: string | null;
      }>;
    const map = new Map<string, SkillLastRun>();
    for (const r of rows) {
      map.set(r.skill, {
        id: r.id,
        status: r.status,
        started_at: r.started_at,
        finished_at: r.finished_at,
        steps_taken: r.steps_taken,
        error: r.error,
      });
    }
    return map;
  }

  invalidate(name?: string): void {
    if (name) this.cache.delete(name);
    else this.cache.clear();
  }
}

export const skillsRegistry = new SkillsRegistry();
