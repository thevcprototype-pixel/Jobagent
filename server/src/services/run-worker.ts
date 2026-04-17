import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getDb, getPreference } from '../db.js';
import { extractSkills, extractExcerpt } from './resume-parser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');
import {
  agentRunner,
  type AgentEvent,
  type AgentTask,
  type RunHandle,
  type RunStats,
} from './agent-runner.js';

/**
 * Glue between the Python-side AgentRunner subprocess and:
 *   - the SQLite `agent_runs` / `agent_run_events` tables (system of record)
 *   - the `jobs` table (live upserts when a `job_found` event arrives)
 *   - an in-memory EventEmitter the SSE route subscribes to
 *
 * One singleton process-wide. The SSE handler asks for a per-run emitter
 * (creating it on demand) and tails events until the run completes.
 */

export interface RunRecord {
  id: string;
  skill: string;
  workflow: string | null;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  status_detail: string | null;
  task_description: string | null;
  params_json: string | null;
  pid: number | null;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  steps_taken: number;
  stats_json: string | null;
  final_url: string | null;
  created_at: string;
}

export interface PersistedEvent {
  id: number;
  run_id: string;
  ts: string;
  event_type: string;
  payload_json: string;
}

export interface StartRunOptions {
  /** Skill name (matches `skills/<name>/SKILL.md`). */
  skill: string;
  /** Optional workflow chain identifier. */
  workflow?: string;
  /** Free-form params persisted on the run row. */
  params?: Record<string, unknown>;
  /** Pre-formatted task prompt. If omitted we synthesize one from skill+params. */
  taskDescription?: string;
  /** Forwarded to AgentRunner. */
  plugin?: string;
  dryRun?: boolean;
  maxSteps?: number;
  browserProfile?: string;
  /** When true, persist as queued and return without spawning. */
  awaitingApproval?: boolean;
  /**
   * Sequencing-only queue: persist as queued with status_detail
   * 'awaiting_predecessor'. The run will be auto-spawned when the previous
   * step in the same workflow finishes successfully. No human approval is
   * required to advance.
   */
  awaitingPredecessor?: boolean;
}

class RunWorker {
  /** Per-run emitters. Cleaned up on close. */
  private readonly buses = new Map<string, EventEmitter>();
  /** Per-run live handles, so /cancel and /approve can act. */
  private readonly handles = new Map<string, RunHandle>();

  /** Get (or lazily create) the event bus for a run. */
  bus(runId: string): EventEmitter {
    let bus = this.buses.get(runId);
    if (!bus) {
      bus = new EventEmitter();
      bus.setMaxListeners(50);
      this.buses.set(runId, bus);
    }
    return bus;
  }

  /** Replay persisted events for a run, in order. */
  replay(runId: string): PersistedEvent[] {
    return getDb()
      .prepare(
        `SELECT id, run_id, ts, event_type, payload_json
         FROM agent_run_events WHERE run_id = ? ORDER BY id ASC`
      )
      .all(runId) as PersistedEvent[];
  }

  cancel(runId: string): boolean {
    const handle = this.handles.get(runId);
    if (handle) {
      handle.kill();
      return true;
    }
    // No live subprocess — the run is queued (awaiting approval) or already
    // finished. For queued rows, mark cancelled directly so the workflow
    // unblocks and the dashboard reflects the user's intent.
    const row = this.get(runId);
    if (!row) return false;
    if (row.status === 'queued') {
      getDb()
        .prepare(
          `UPDATE agent_runs
           SET status = 'cancelled',
               status_detail = NULL,
               finished_at = ?,
               error = COALESCE(error, 'cancelled while queued')
           WHERE id = ?`
        )
        .run(new Date().toISOString(), runId);
      this.persistEvent(runId, 'log', { message: 'cancelled while queued' });
      this.bus(runId).emit('event', {
        type: 'log',
        run_id: runId,
        message: 'cancelled while queued',
      });
      this.bus(runId).emit('close', this.get(runId));
      return true;
    }
    return false;
  }

  /** Cancel every queued/running run, optionally scoped by workflow name. */
  cancelAll(filter: { workflow?: string } = {}): number {
    const where: string[] = ["status IN ('queued','running')"];
    const params: unknown[] = [];
    if (filter.workflow) {
      where.push('workflow = ?');
      params.push(filter.workflow);
    }
    const rows = getDb()
      .prepare(`SELECT id FROM agent_runs WHERE ${where.join(' AND ')}`)
      .all(...params) as Array<{ id: string }>;
    let count = 0;
    for (const { id } of rows) {
      if (this.cancel(id)) count++;
    }
    return count;
  }

  /** Approve a run that was queued behind an approval gate. */
  async approve(runId: string): Promise<RunRecord | null> {
    const row = this.get(runId);
    if (!row || row.status !== 'queued') return row;
    return this.spawnExisting(row);
  }

  /**
   * Resume a live run that paused after a CAPTCHA. The subprocess stays alive
   * under SIGSTOP while the user solves the challenge in the OpenClaw browser;
   * SIGCONT lets the agent loop continue from where it left off.
   *
   * Returns the refreshed run record, or null if the run doesn't exist.
   */
  resumeCaptcha(runId: string): RunRecord | null {
    return this.resumePaused(runId, 'captcha');
  }

  resumeLogin(runId: string): RunRecord | null {
    return this.resumePaused(runId, 'login_required');
  }

  /** Generic resume for any pause reason that parks under SIGSTOP. */
  private resumePaused(runId: string, expectedDetail: string): RunRecord | null {
    const row = this.get(runId);
    if (!row) return null;
    const handle = this.handles.get(runId);
    if (!handle) return row;
    handle.resume();
    getDb()
      .prepare(
        `UPDATE agent_runs
         SET status_detail = NULL
         WHERE id = ? AND status_detail = ?`
      )
      .run(runId, expectedDetail);
    const cleared =
      expectedDetail === 'login_required' ? 'login_cleared' : 'captcha_cleared';
    this.persistEvent(runId, 'log', {
      message: `${expectedDetail} resolved by operator — resuming`,
    });
    this.bus(runId).emit('event', {
      type: 'log',
      run_id: runId,
      message: `${expectedDetail} resolved — resuming`,
      [cleared]: true,
    });
    return this.get(runId);
  }

  get(runId: string): RunRecord | null {
    const row = getDb()
      .prepare('SELECT * FROM agent_runs WHERE id = ?')
      .get(runId) as RunRecord | undefined;
    return row ?? null;
  }

  list(filters: {
    status?: string;
    skill?: string;
    since?: string;
    limit?: number;
  } = {}): RunRecord[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filters.status) {
      where.push('status = ?');
      params.push(filters.status);
    }
    if (filters.skill) {
      where.push('skill = ?');
      params.push(filters.skill);
    }
    if (filters.since) {
      where.push('created_at >= ?');
      params.push(filters.since);
    }
    const sql =
      'SELECT * FROM agent_runs' +
      (where.length ? ` WHERE ${where.join(' AND ')}` : '') +
      ' ORDER BY created_at DESC LIMIT ?';
    params.push(Math.min(filters.limit ?? 50, 200));
    return getDb().prepare(sql).all(...params) as RunRecord[];
  }

  async start(opts: StartRunOptions): Promise<RunRecord> {
    const id = randomUUID();
    const baseTask =
      opts.taskDescription ??
      this.synthesizeTask(opts.skill, opts.params ?? {});
    const taskDescription =
      this.buildContextPreamble(opts.skill, opts.params ?? {}) + baseTask;

    const safety = this.applySafetyPolicy(opts);
    if (safety.refusal) {
      // Persist the refusal as a terminal `failed` row so it shows up in the
      // dashboard run list with a clear status_detail and error — operators can
      // see exactly why nothing spawned.
      getDb()
        .prepare(
          `INSERT INTO agent_runs
             (id, skill, workflow, status, status_detail, task_description,
              params_json, finished_at, error)
           VALUES (?, ?, ?, 'failed', ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          opts.skill,
          opts.workflow ?? null,
          safety.refusal.detail,
          taskDescription,
          JSON.stringify(opts.params ?? {}),
          new Date().toISOString(),
          safety.refusal.message
        );
      this.persistEvent(id, 'error', {
        message: safety.refusal.message,
        policy: safety.refusal.detail,
      });
      return this.get(id)!;
    }

    const effectiveAwaiting = safety.awaitingApproval;
    const awaitingPredecessor = !effectiveAwaiting && opts.awaitingPredecessor === true;
    const isQueued = effectiveAwaiting || awaitingPredecessor;
    const initialStatus = isQueued ? 'queued' : 'running';
    const detail = effectiveAwaiting
      ? 'awaiting_approval'
      : awaitingPredecessor
        ? 'awaiting_predecessor'
        : null;

    getDb()
      .prepare(
        `INSERT INTO agent_runs
           (id, skill, workflow, status, status_detail, task_description,
            params_json, started_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        opts.skill,
        opts.workflow ?? null,
        initialStatus,
        detail,
        taskDescription,
        JSON.stringify({
          ...(opts.params ?? {}),
          // Persist the resolved dry_run so retries after server restart stay
          // consistent with the gate that was in effect at submission time.
          dry_run: safety.dryRun,
        }),
        isQueued ? null : new Date().toISOString()
      );

    if (isQueued) {
      this.persistEvent(id, 'log', {
        message: effectiveAwaiting
          ? (safety.reason ?? 'awaiting approval')
          : 'queued behind predecessor — will auto-advance',
        requires_approval: effectiveAwaiting,
      });
      return this.get(id)!;
    }

    return this.spawn(id, taskDescription, { ...opts, dryRun: safety.dryRun });
  }

  /**
   * Collapse caller-supplied options + skill frontmatter + global preferences
   * into an effective safety decision. Centralising this keeps the spawn path
   * simple and makes the gate testable in isolation.
   */
  private applySafetyPolicy(opts: StartRunOptions): {
    awaitingApproval: boolean;
    dryRun: boolean;
    reason?: string;
    refusal?: { detail: string; message: string };
  } {
    // Global dry_run preference wins when true — i.e. operator can force
    // every run into simulation mode. Caller can still *opt in* when the
    // global gate is off.
    const dryRunPref = (getPreference('dry_run') || '').toLowerCase();
    const globalDryRun = dryRunPref === 'true' || dryRunPref === '1';
    const dryRun = globalDryRun || opts.dryRun === true;

    // No skill-frontmatter approval gating: the operator's authority is the
    // global dry_run switch. When dry_run is on, the agent simulates side
    // effects; when off, every step (including job-apply, follow-up,
    // outreach) runs without an approval click. Callers can still force a
    // queued state by passing `awaitingApproval: true` explicitly.
    const awaitingApproval = opts.awaitingApproval === true;
    const reason: string | undefined = undefined;

    // Enforce the daily application ceiling on job-apply runs before spawning.
    // Count successful + in-flight runs of the same skill that started today;
    // refuse if we're at/over the cap so we never blow past the limit even if
    // multiple triggers fire concurrently.
    if (opts.skill === 'job-apply') {
      const limit = parseInt(getPreference('daily_apply_limit') || '0', 10);
      if (limit > 0) {
        const row = getDb()
          .prepare(
            `SELECT COUNT(*) AS c FROM agent_runs
             WHERE skill = 'job-apply'
               AND status IN ('running', 'completed')
               AND DATE(started_at) = DATE('now')`
          )
          .get() as { c: number } | undefined;
        const used = row?.c ?? 0;
        if (used >= limit) {
          return {
            awaitingApproval,
            dryRun,
            refusal: {
              detail: 'daily_cap_reached',
              message: `daily_apply_limit reached (${used}/${limit}) — raise the cap in Preferences or try again tomorrow`,
            },
          };
        }
      }
    }

    return { awaitingApproval, dryRun, reason };
  }

  /**
   * Find the next step in a workflow (by step_index) that is queued under
   * 'awaiting_predecessor' and spawn it. Used by handleClose to auto-advance
   * a chain after a step completes successfully.
   */
  private async advanceWorkflow(justFinished: RunRecord): Promise<void> {
    if (!justFinished.workflow) return;
    let finishedIndex = -1;
    try {
      const parsed = JSON.parse(justFinished.params_json ?? '{}');
      if (typeof parsed.step_index === 'number') finishedIndex = parsed.step_index;
    } catch { /* ignore */ }

    // If any sibling at the same step_index is still running or queued
    // (not yet finished), hold off — parallel fan-out must fully drain
    // before the next step spawns.
    const siblings = getDb()
      .prepare(
        `SELECT * FROM agent_runs
         WHERE workflow = ?
           AND id != ?
           AND status IN ('running','queued','paused')`
      )
      .all(justFinished.workflow, justFinished.id) as RunRecord[];
    for (const s of siblings) {
      try {
        const parsed = JSON.parse(s.params_json ?? '{}');
        if (parsed.step_index === finishedIndex) return;
      } catch { /* ignore */ }
    }

    const candidates = getDb()
      .prepare(
        `SELECT * FROM agent_runs
         WHERE workflow = ?
           AND status = 'queued'
           AND status_detail = 'awaiting_predecessor'
         ORDER BY created_at ASC`
      )
      .all(justFinished.workflow) as RunRecord[];

    // Find the lowest step_index strictly greater than the one that just
    // finished — that's the next step to run. Then promote ALL queued runs
    // at that step_index simultaneously (fan-out again if the next step
    // also has parallel variants).
    let nextIdx = Number.POSITIVE_INFINITY;
    for (const c of candidates) {
      let idx = Number.POSITIVE_INFINITY;
      try {
        const parsed = JSON.parse(c.params_json ?? '{}');
        if (typeof parsed.step_index === 'number') idx = parsed.step_index;
      } catch { /* ignore */ }
      if (idx > finishedIndex && idx < nextIdx) nextIdx = idx;
    }
    if (!isFinite(nextIdx)) return;

    const toSpawn: RunRecord[] = [];
    for (const c of candidates) {
      try {
        const parsed = JSON.parse(c.params_json ?? '{}');
        if (parsed.step_index === nextIdx) toSpawn.push(c);
      } catch { /* ignore */ }
    }
    for (const row of toSpawn) {
      await this.spawnExisting(row);
    }
  }

  /** Spawn a new subprocess for an already-persisted queued run. */
  private async spawnExisting(row: RunRecord): Promise<RunRecord> {
    const params = row.params_json ? safeJson<Record<string, unknown>>(row.params_json, {}) : {};
    // Re-evaluate the global dry_run gate at approval time so operators can
    // flip the simulation switch while a run sits in the queue.
    const dryRunPref = (getPreference('dry_run') || '').toLowerCase();
    const globalDryRun = dryRunPref === 'true' || dryRunPref === '1';
    const opts: Pick<StartRunOptions, 'plugin' | 'dryRun' | 'maxSteps' | 'browserProfile'> = {
      plugin: typeof params.plugin === 'string' ? params.plugin : undefined,
      dryRun:
        globalDryRun ||
        (typeof params.dry_run === 'boolean' ? params.dry_run : undefined),
      maxSteps: typeof params.max_steps === 'number' ? params.max_steps : undefined,
      browserProfile:
        typeof params.browser_profile === 'string'
          ? params.browser_profile
          : undefined,
    };
    getDb()
      .prepare(
        `UPDATE agent_runs SET status = 'running', status_detail = NULL,
                                started_at = COALESCE(started_at, ?)
         WHERE id = ?`
      )
      .run(new Date().toISOString(), row.id);
    return this.spawn(row.id, row.task_description ?? '', opts);
  }

  private async spawn(
    runId: string,
    taskDescription: string,
    opts: Pick<StartRunOptions, 'plugin' | 'dryRun' | 'maxSteps' | 'browserProfile'>
  ): Promise<RunRecord> {
    const task: AgentTask = {
      runId,
      description: taskDescription,
      plugin: opts.plugin,
      dryRun: opts.dryRun,
      maxSteps: opts.maxSteps,
      browserProfile: opts.browserProfile,
    };

    let handle: RunHandle;
    try {
      handle = await agentRunner.start(task);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.markFinished(runId, 'failed', { error: message });
      this.persistEvent(runId, 'error', { message });
      this.bus(runId).emit('event', {
        type: 'error',
        run_id: runId,
        message,
      });
      this.bus(runId).emit('close', this.get(runId));
      return this.get(runId)!;
    }

    this.handles.set(runId, handle);
    getDb()
      .prepare('UPDATE agent_runs SET pid = ? WHERE id = ?')
      .run(handle.pid, runId);

    handle.events.on('event', (evt: AgentEvent) => {
      this.handleEvent(runId, evt);
    });
    handle.done.then((stats) => this.handleClose(runId, stats));

    return this.get(runId)!;
  }

  // ── Event sink ──────────────────────────────────────────────

  private handleEvent(runId: string, evt: AgentEvent): void {
    // Always persist the raw event (so the dashboard can replay history).
    this.persistEvent(runId, evt.type, evt as Record<string, unknown>);

    // Step counter mirror — keeps `agent_runs.steps_taken` queryable without
    // joining the events table.
    if (evt.type === 'step') {
      const step = (evt.step as number) ?? 0;
      getDb()
        .prepare(
          'UPDATE agent_runs SET steps_taken = MAX(steps_taken, ?) WHERE id = ?'
        )
        .run(step + 1, runId);
    }

    if (evt.type === 'job_found') {
      this.upsertJob(evt.data as Record<string, unknown> | undefined);
    }

    if (evt.type === 'captcha_detected') {
      getDb()
        .prepare(
          'UPDATE agent_runs SET status_detail = ? WHERE id = ?'
        )
        .run('captcha', runId);
      const handle = this.handles.get(runId);
      handle?.pause();
    }

    if (evt.type === 'login_required') {
      getDb()
        .prepare(
          'UPDATE agent_runs SET status_detail = ? WHERE id = ?'
        )
        .run('login_required', runId);
      const handle = this.handles.get(runId);
      handle?.pause();
    }

    if (evt.type === 'lesson') {
      const text = (evt.message as string) || (evt.lesson as string) || '';
      const skill = this.get(runId)?.skill || 'unknown';
      const kind = (evt.kind as string) || 'note';
      if (text.trim()) {
        try {
          getDb()
            .prepare(
              'INSERT INTO run_lessons (skill, run_id, kind, lesson) VALUES (?, ?, ?, ?)'
            )
            .run(skill, runId, kind, text.trim().slice(0, 500));
        } catch (err) {
          console.warn('[run-worker] failed to persist lesson:', err);
        }
      }
    }

    this.bus(runId).emit('event', evt);
  }

  private handleClose(runId: string, stats: RunStats): void {
    this.handles.delete(runId);
    this.markFinished(runId, stats.status, {
      error: stats.error,
      finalUrl: stats.finalUrl,
      steps: stats.steps,
      stats,
    });
    const row = this.get(runId);
    if (row && (stats.status === 'failed' || stats.status === 'cancelled') && stats.error) {
      // Compress noisy errors into a one-line, actionable lesson so the next
      // run's preamble shows guidance instead of a Python stack trace.
      const raw = `${stats.error}`;
      let kind = stats.status === 'cancelled' ? 'cancelled' : 'failure';
      let lesson = raw.slice(0, 500);
      if (/Frame was detached/i.test(raw)) {
        kind = 'anti_bot';
        lesson =
          'Browser frame was detached during navigation — usually anti-bot scripts (LinkedIn, reCAPTCHA enterprise) killing the page. Skip that board for this run and prefer lower anti-bot boards (Indeed, Simplify, Job Bank) first.';
      } else if (/snapshot.*500|\/snapshot.*Internal Server Error/i.test(raw)) {
        kind = 'snapshot_500';
        lesson =
          'OpenClaw /snapshot returned 500 — the bound page is in a bad state. Close the broken tab (DELETE /tabs/<id>) and open a fresh one before retrying.';
      } else if (/LLM not reachable/i.test(raw)) {
        kind = 'llm_down';
        lesson =
          'LLM endpoint unreachable — verify Ollama/LM Studio is running on the configured port (Preferences → llm_endpoint) before triggering a workflow.';
      }
      try {
        getDb()
          .prepare(
            'INSERT INTO run_lessons (skill, run_id, kind, lesson) VALUES (?, ?, ?, ?)'
          )
          .run(row.skill, runId, kind, lesson);
      } catch {
        /* lessons are best-effort */
      }
    }
    this.bus(runId).emit('close', row);
    // Auto-advance the next workflow step (sequencing-only queue). Successful
    // completions promote the next predecessor-gated step; failures stop the
    // chain so the operator can intervene.
    if (row && row.workflow && stats.status === 'completed') {
      this.advanceWorkflow(row).catch((err) => {
        console.warn('[run-worker] workflow advance failed:', err);
      });
    }
    // Allow late subscribers a small window to consume replay; then clean up.
    setTimeout(() => {
      const bus = this.buses.get(runId);
      bus?.removeAllListeners();
      this.buses.delete(runId);
    }, 60_000).unref();
  }

  private markFinished(
    runId: string,
    status: RunStats['status'],
    extra: { error?: string | null; finalUrl?: string; steps?: number; stats?: unknown } = {}
  ): void {
    const finalStatus =
      status === 'unknown' || status === 'running' ? 'failed' : status;
    getDb()
      .prepare(
        `UPDATE agent_runs SET
            status = ?,
            finished_at = ?,
            error = COALESCE(?, error),
            final_url = COALESCE(?, final_url),
            steps_taken = COALESCE(?, steps_taken),
            stats_json = ?
         WHERE id = ?`
      )
      .run(
        finalStatus,
        new Date().toISOString(),
        extra.error ?? null,
        extra.finalUrl ?? null,
        extra.steps ?? null,
        extra.stats ? JSON.stringify(extra.stats) : null,
        runId
      );
  }

  private persistEvent(
    runId: string,
    eventType: string,
    payload: Record<string, unknown>
  ): void {
    try {
      getDb()
        .prepare(
          'INSERT INTO agent_run_events (run_id, event_type, payload_json) VALUES (?, ?, ?)'
        )
        .run(runId, eventType, JSON.stringify(payload));
    } catch (err) {
      console.warn('[run-worker] failed to persist event:', err);
    }
  }

  private upsertJob(data: Record<string, unknown> | undefined): void {
    if (!data || typeof data !== 'object') return;
    const url = typeof data.url === 'string' ? data.url : null;
    if (!url) return;

    const db = getDb();
    const existing = db
      .prepare('SELECT id FROM jobs WHERE url = ?')
      .get(url) as { id: string } | undefined;

    const title = (data.title as string) || null;
    const company = (data.company as string) || null;
    const location = (data.location as string) || null;
    const salary = (data.salary as string) || null;
    const description = (data.description as string) || null;
    const source = (data.source as string) || 'agent';
    const skills = (data.skills as string) || null;
    const postedAt = (data.posted_at as string) || null;

    if (existing) {
      db.prepare(
        `UPDATE jobs SET
            title = COALESCE(?, title),
            company = COALESCE(?, company),
            location = COALESCE(?, location),
            salary = COALESCE(?, salary),
            description = COALESCE(?, description),
            source = COALESCE(?, source),
            skills = COALESCE(?, skills),
            posted_at = COALESCE(?, posted_at)
         WHERE id = ?`
      ).run(title, company, location, salary, description, source, skills, postedAt, existing.id);
    } else {
      db.prepare(
        `INSERT INTO jobs (id, title, company, location, salary, url,
                           description, source, skills, posted_at, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new')`
      ).run(
        randomUUID(),
        title,
        company,
        location,
        salary,
        url,
        description,
        source,
        skills,
        postedAt
      );
    }
  }

  /**
   * Build a context block prepended to every task prompt so the LLM has the
   * user's actual job titles, location, top resume skills, and recent lessons
   * up-front instead of inventing defaults like "Software Engineer".
   */
  private buildContextPreamble(
    skill: string,
    params: Record<string, unknown>
  ): string {
    const db = getDb();
    const titles = (getPreference('job_titles') || '').trim();
    const locations = (getPreference('locations') || '').trim();
    const remote = (getPreference('remote_preference') || '').trim();
    const keywords = (getPreference('keywords') || '').trim();
    const excluded = (getPreference('excluded_companies') || '').trim();
    const salaryMin = (getPreference('salary_min') || '').trim();

    let resumeSkills = '';
    let resumeTitles = '';
    let resumeExcerpt = '';
    try {
      const resume = db
        .prepare(
          'SELECT id, skills, raw_text FROM resumes WHERE is_active = 1 LIMIT 1'
        )
        .get() as { id: string; skills?: string; raw_text?: string } | undefined;
      if (resume?.raw_text) {
        // Lazily backfill skills if missing so old uploads benefit without a re-upload.
        if (!resume.skills) {
          const derived = extractSkills(resume.raw_text);
          if (derived) {
            db.prepare('UPDATE resumes SET skills = ? WHERE id = ?').run(derived, resume.id);
            resume.skills = derived;
          }
        }
        resumeExcerpt = extractExcerpt(resume.raw_text);
        if (!titles) {
          const m = resume.raw_text.match(
            /\b(Software Engineer|Full[-\s]?Stack Developer|Backend Engineer|Frontend Engineer|Data (?:Scientist|Engineer|Analyst)|Machine Learning Engineer|DevOps Engineer|Site Reliability Engineer|Product Manager|Designer|QA Engineer|Business Analyst|Analytics Analyst)\b/gi
          );
          if (m) resumeTitles = Array.from(new Set(m.map((s) => s.trim()))).slice(0, 5).join(', ');
        }
      }
      if (resume?.skills) resumeSkills = resume.skills.slice(0, 400);
    } catch { /* resume table may be empty */ }

    let lessons = '';
    try {
      const rows = db
        .prepare(
          `SELECT kind, lesson FROM run_lessons
           WHERE skill = ? ORDER BY created_at DESC LIMIT 5`
        )
        .all(skill) as Array<{ kind: string; lesson: string }>;
      if (rows.length) {
        lessons = rows
          .map((r) => `  - [${r.kind}] ${r.lesson}`)
          .join('\n');
      }
    } catch { /* lessons table may not exist on first run */ }

    const lines: string[] = ['## User context (load these before browsing)'];
    if (titles) lines.push(`- Target job titles: ${titles}`);
    else if (resumeTitles) lines.push(`- Target job titles (inferred from resume): ${resumeTitles}`);
    else lines.push(`- Target job titles: (NOT SET — fetch GET /api/preferences and GET /api/resumes/active before searching; do NOT default to "Software Engineer")`);
    if (locations) lines.push(`- Locations: ${locations}`);
    if (remote) lines.push(`- Remote preference: ${remote}`);
    if (salaryMin) lines.push(`- Min salary: ${salaryMin}`);
    if (keywords) lines.push(`- Keywords: ${keywords}`);
    if (excluded) lines.push(`- Excluded companies: ${excluded}`);
    if (resumeSkills) lines.push(`- Resume skills: ${resumeSkills}`);
    if (resumeExcerpt) {
      lines.push('- Resume excerpt (use this to judge fit — skip jobs that do not align):');
      lines.push(`  ${resumeExcerpt.replace(/\n+/g, ' ')}`);
    }
    lines.push('');
    lines.push('## Operating rules');
    lines.push('- The starting page is whatever Chrome happened to be on (example.com, a stale tab, anything). It is NEVER a reason to call `fail`. Your FIRST action must be `browser.navigate` to the target URL — do not evaluate the current page before navigating. If the current URL is for a DIFFERENT board than the one in `params.board`, navigate away immediately; do not reuse the stale tab.');
    // Board-scoped runs: make the start URL explicit so the LLM cannot
    // "just keep using whatever page Chrome is on".
    const BOARD_URLS: Record<string, string> = {
      jobbank: 'https://www.jobbank.gc.ca/jobsearch/',
      indeed: 'https://www.indeed.com/',
      linkedin: 'https://www.linkedin.com/jobs/',
      eluta: 'https://www.eluta.ca/',
      simplify: 'https://simplify.jobs/',
      wellfound: 'https://wellfound.com/jobs',
      glassdoor: 'https://www.glassdoor.com/Job/',
    };
    const board =
      typeof params.board === 'string' ? params.board.toLowerCase() : '';
    if (board && BOARD_URLS[board]) {
      lines.push(
        `- THIS RUN IS SCOPED TO A SINGLE BOARD: \`${board}\`. Your FIRST action MUST be navigate to ${BOARD_URLS[board]} — do NOT work on any other board in this run. If you find yourself on a different domain, your next action is navigate to the scoped board URL.`
      );
    }
    lines.push('- Use www.indeed.com. Set location from `preferences.locations` — do NOT default to any country or region on your own.');
    lines.push('- Action schema is STRICT: every action must have `action` + `ref` (the ref from the MOST RECENT DOM snapshot). The runner does NOT accept `selector`, `xpath`, `css`, `:contains()`, `querySelector`, or any CSS-like string. If you emit `{"action":"click","selector":"button:contains(...)"}` it will fail. Valid shapes: `{"action":"click","ref":"e12"}`, `{"action":"type","ref":"e2","value":"..."}`, `{"action":"key","value":"Enter"}`, `{"action":"navigate","value":"https://..."}`, `{"action":"scroll","value":"down"}`.');
    lines.push('- If you do not have a usable ref for what you want to click, DO NOT retry the same failed action with a guessed selector. Instead: scroll to make the element visible OR emit a fresh snapshot/navigate step, then act on a ref from the new snapshot.');
    lines.push('- `fail` is reserved for cases where the task itself is impossible (e.g. preferences are missing and cannot be inferred). It is NOT for "wrong starting page", "page is loading", "I do not see what I expected" — for any of those, take the next action (navigate, wait, scroll, click).');
    lines.push('- Always work the full skill end-to-end. Do not stop after one board fails — try the next one. Only call `complete` after you have attempted every board listed in the skill, or hit max_results.');
    lines.push('- Use BOTH the DOM snapshot (compact, ref-labeled) AND the screenshot at every step: DOM tells you what is interactable, screenshot tells you what is visually salient/visible. If they disagree, prefer the DOM for clicks/forms and the screenshot for layout/state checks.');
    lines.push('- If a login screen, SSO prompt, or "Sign in to continue" page appears, emit a `{"type":"login_required","url":"<page>","reason":"<why>"}` event and STOP — wait for the operator to log in, then resume. Never guess credentials, never create accounts.');
    lines.push('- After typing into a search input, your IMMEDIATE NEXT action MUST be `{"action":"key","value":"Enter","reasoning":"submit search"}`. Do NOT click an autosuggest `option` or `listbox` entry — those are search suggestions, not results, and clicking them either navigates to the wrong page or fails with a stale ref. Never click a "Recent searches" chip either; press Enter to submit what you typed.');
    lines.push('- Every action ref must come from the MOST RECENT snapshot. Refs like `e41` do NOT persist across snapshots — if you see a ref you like, act on it in the next step, do not stash it. If an action returns "Unknown ref", your next step MUST be a fresh snapshot (e.g. by navigating or by calling a read/snapshot action) before you try another click.');
    lines.push('- After submitting a search, WAIT for the URL to change or the results container to appear before extracting. Do not extract from the suggestions popover. Concretely: the post-submit URL must contain a query param like `keywords=`, `q=`, or `searchterm=`. If the URL is still the landing page (e.g. `/jobs/`) after 3s, the submit did not land — click the Search button explicitly and retry.');
    lines.push('- If the search form has BOTH a title input AND a location input (e.g. LinkedIn, Indeed), you MUST fill the location before submitting. LinkedIn in particular refuses to search with a blank location and silently keeps you on the landing page.');
    lines.push('- If a navigation fails with "Frame was detached" or /snapshot returns 500 twice on the same board, emit a `lesson` event of kind `failure` and move on to the next board — do not abort the run.');
    lines.push('- If you learn something useful (a selector that broke, a board layout change, an unreliable strategy), emit a `{"type":"lesson","kind":"<failure|tip|selector>","message":"<one line>"}` event so future runs benefit.');
    if (lessons) {
      lines.push('');
      lines.push('## Recent lessons from prior runs of this skill');
      lines.push(lessons);
    }
    lines.push('');
    lines.push('## Task');
    lines.push('');
    return lines.join('\n');
  }

  /** Build a default task prompt when the caller doesn't supply one. */
  private synthesizeTask(skill: string, params: Record<string, unknown>): string {
    const flat = Object.entries(params)
      .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`)
      .join(' ');
    return flat ? `Run skill "${skill}" with ${flat}` : `Run skill "${skill}"`;
  }

  /**
   * Rotate per-run NDJSON logs. We keep logs for runs that still exist in the
   * `agent_runs` table and are within `maxAgeDays`; everything older or
   * orphaned from a deleted run gets removed. Called at startup.
   */
  pruneRunLogs(opts: { maxAgeDays?: number; keepLatest?: number } = {}): {
    removed: number;
    kept: number;
  } {
    const maxAgeDays = opts.maxAgeDays ?? 14;
    const keepLatest = opts.keepLatest ?? 500;
    const logsDir = path.join(REPO_ROOT, 'storage', 'logs', 'runs');
    if (!fs.existsSync(logsDir)) return { removed: 0, kept: 0 };

    type Entry = { file: string; fullPath: string; mtimeMs: number; size: number };
    let entries: Entry[] = [];
    try {
      entries = fs
        .readdirSync(logsDir, { withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => {
          const full = path.join(logsDir, d.name);
          const stat = fs.statSync(full);
          return { file: d.name, fullPath: full, mtimeMs: stat.mtimeMs, size: stat.size };
        });
    } catch {
      return { removed: 0, kept: 0 };
    }

    // Sort newest → oldest so the keep-latest cutoff is stable.
    entries.sort((a, b) => b.mtimeMs - a.mtimeMs);

    const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    let removed = 0;
    let kept = 0;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const tooOld = e.mtimeMs < cutoff;
      const overLimit = i >= keepLatest;
      if (tooOld || overLimit) {
        try {
          fs.unlinkSync(e.fullPath);
          removed++;
        } catch {
          // Log may be held open by a running process — skip rather than crash.
        }
      } else {
        kept++;
      }
    }
    return { removed, kept };
  }

  /** Mark all `running` runs as failed on server boot — they can't survive a restart. */
  reapOrphans(): number {
    const db = getDb();
    const orphans = db
      .prepare("SELECT id FROM agent_runs WHERE status = 'running'")
      .all() as Array<{ id: string }>;
    for (const { id } of orphans) {
      db.prepare(
        `UPDATE agent_runs SET status = 'failed',
            finished_at = ?,
            error = COALESCE(error, 'orphaned — server restarted mid-run')
         WHERE id = ?`
      ).run(new Date().toISOString(), id);
    }
    return orphans.length;
  }
}

function safeJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export const runWorker = new RunWorker();
