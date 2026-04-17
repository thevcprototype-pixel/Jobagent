import { Router, Request, Response } from 'express';

import { runWorker, type RunRecord } from '../services/run-worker.js';

const router = Router();

/**
 * Workflow → ordered list of skill steps.
 *
 * Phase 3 wires the trigger end-to-end by spawning the FIRST step immediately
 * and persisting the remaining steps as `queued` runs tagged with the same
 * workflow id. A future scheduler can promote queued steps once their
 * predecessor finishes; for now the dashboard surfaces them so the user can
 * approve+advance manually if needed.
 */
interface WorkflowStep {
  skill: string;
  /** Optional plugin override forwarded to the AgentRunner. */
  plugin?: string;
  /** Whether this step should wait for a manual approval before spawning. */
  awaitingApproval?: boolean;
  /**
   * Fan-out: spawn one run per entry, all at the same step_index, in
   * parallel. Each entry is shallow-merged into params for that run so a
   * single skill (e.g. job-search) can be scoped per-variant (e.g. board).
   * The next step waits until every sibling at this index finishes.
   */
  parallel?: Array<Record<string, unknown>>;
}

interface WorkflowDef {
  id: string;
  steps: WorkflowStep[];
}

const WORKFLOWS: Record<string, WorkflowDef> = {
  'daily-hunt': {
    id: 'daily-hunt',
    steps: [
      // Fan out across three boards in parallel — easier-to-scrape boards
      // first so we always get usable results even if LinkedIn is anti-botted.
      {
        skill: 'job-search',
        plugin: 'jobs',
        parallel: [
          { board: 'jobbank' },
          { board: 'indeed' },
          { board: 'linkedin' },
        ],
      },
      { skill: 'liveness-checker', plugin: 'extract' },
      { skill: 'resume-tailor', plugin: 'generic' },
      { skill: 'job-apply', plugin: 'jobs', awaitingApproval: true },
    ],
  },
  'follow-up-round': {
    id: 'follow-up-round',
    steps: [{ skill: 'follow-up', plugin: 'generic', awaitingApproval: true }],
  },
  'research-company': {
    id: 'research-company',
    steps: [
      { skill: 'contact-finder', plugin: 'research' },
      { skill: 'email-outreach', plugin: 'generic', awaitingApproval: true },
    ],
  },
  'full-pipeline': {
    id: 'full-pipeline',
    steps: [
      { skill: 'portal-scanner', plugin: 'extract' },
      { skill: 'job-search', plugin: 'jobs' },
      { skill: 'liveness-checker', plugin: 'extract' },
      { skill: 'resume-tailor', plugin: 'generic' },
      { skill: 'job-apply', plugin: 'jobs', awaitingApproval: true },
      { skill: 'job-tracker', plugin: 'generic' },
    ],
  },
  apply: {
    id: 'apply',
    steps: [{ skill: 'job-apply', plugin: 'jobs', awaitingApproval: true }],
  },
};

// GET /api/workflows — list available workflow definitions
router.get('/', (_req: Request, res: Response) => {
  res.json(
    Object.values(WORKFLOWS).map((wf) => ({
      id: wf.id,
      steps: wf.steps.map((s) => s.skill),
    }))
  );
});

// GET /api/workflows/status — keep legacy shape for the dashboard
router.get('/status', (_req: Request, res: Response) => {
  const recent = runWorker.list({ limit: 25 });
  const current = recent.find((r) => r.status === 'running') ?? null;
  const queue = recent.filter((r) => r.status === 'queued');
  res.json({
    current: current ? toLegacyShape(current) : null,
    queue: queue.map(toLegacyShape),
    recent: recent.map(toLegacyShape),
  });
});

// POST /api/workflows/trigger — spawn one or more agent_runs in workflow order.
router.post('/trigger', async (req: Request, res: Response) => {
  try {
    const { workflow, params } = req.body ?? {};
    if (!workflow || typeof workflow !== 'string' || !WORKFLOWS[workflow]) {
      res.status(400).json({
        error: `invalid workflow. valid: ${Object.keys(WORKFLOWS).join(', ')}`,
      });
      return;
    }

    const def = WORKFLOWS[workflow];
    // Workflow steps auto-advance: step 0 spawns immediately, every subsequent
    // step persists as queued under 'awaiting_predecessor' and is promoted
    // automatically when the previous step completes successfully. The old
    // per-step approval gate is gone — global dry_run is the only safety
    // switch (when on, the agent simulates irreversible actions; when off,
    // every step including job-apply runs end-to-end without prompts).
    const created: RunRecord[] = [];
    for (let i = 0; i < def.steps.length; i++) {
      const step = def.steps[i];
      const isFirst = i === 0;
      const variants = step.parallel ?? [{}];
      for (const variant of variants) {
        const run = await runWorker.start({
          skill: step.skill,
          plugin: step.plugin,
          workflow: def.id,
          params: {
            ...(params ?? {}),
            ...variant,
            step_index: i,
            step_skill: step.skill,
          },
          awaitingPredecessor: !isFirst,
        });
        created.push(run);
      }
    }

    res.status(201).json({
      workflow: def.id,
      runs: created,
      first_run_id: created[0]?.id ?? null,
    });
  } catch (err) {
    console.error('[workflows] trigger failed:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to trigger workflow',
    });
  }
});

function toLegacyShape(run: RunRecord): {
  id: string;
  name: string;
  status: string;
  triggered_at: string;
  started_at?: string;
  completed_at?: string;
  error?: string;
} {
  return {
    id: run.id,
    name: run.workflow ?? run.skill,
    status: run.status,
    triggered_at: run.created_at,
    started_at: run.started_at ?? undefined,
    completed_at: run.finished_at ?? undefined,
    error: run.error ?? undefined,
  };
}

export default router;
