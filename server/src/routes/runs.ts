import { Router, Request, Response } from 'express';

import { getDb } from '../db.js';
import { runWorker, type RunRecord } from '../services/run-worker.js';

const router = Router();

// GET /api/runs — list with optional filters
router.get('/', (req: Request, res: Response) => {
  try {
    const { status, skill, since, limit } = req.query;
    const runs = runWorker.list({
      status: typeof status === 'string' ? status : undefined,
      skill: typeof skill === 'string' ? skill : undefined,
      since: typeof since === 'string' ? since : undefined,
      limit: typeof limit === 'string' ? parseInt(limit, 10) : undefined,
    });
    res.json(runs);
  } catch (err) {
    console.error('[runs] list failed:', err);
    res.status(500).json({ error: 'Failed to list runs' });
  }
});

// POST /api/runs — start a new run
router.post('/', async (req: Request, res: Response) => {
  try {
    const {
      skill,
      params,
      task_description,
      plugin,
      dry_run,
      max_steps,
      browser_profile,
      workflow,
      awaiting_approval,
    } = req.body ?? {};

    if (!skill || typeof skill !== 'string') {
      res.status(400).json({ error: 'skill is required' });
      return;
    }

    const run = await runWorker.start({
      skill,
      workflow: typeof workflow === 'string' ? workflow : undefined,
      params: params && typeof params === 'object' ? params : undefined,
      taskDescription:
        typeof task_description === 'string' ? task_description : undefined,
      plugin: typeof plugin === 'string' ? plugin : undefined,
      dryRun: typeof dry_run === 'boolean' ? dry_run : undefined,
      maxSteps: typeof max_steps === 'number' ? max_steps : undefined,
      browserProfile:
        typeof browser_profile === 'string' ? browser_profile : undefined,
      awaitingApproval: !!awaiting_approval,
    });
    res.status(201).json(run);
  } catch (err) {
    console.error('[runs] start failed:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to start run',
    });
  }
});

// GET /api/runs/:id — one run + paginated events
router.get('/:id', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const run = runWorker.get(id);
    if (!run) {
      res.status(404).json({ error: 'run not found' });
      return;
    }
    const limit = Math.min(parseInt((req.query.limit as string) || '500', 10), 2000);
    const events = getDb()
      .prepare(
        `SELECT id, ts, event_type, payload_json
         FROM agent_run_events WHERE run_id = ? ORDER BY id ASC LIMIT ?`
      )
      .all(id, limit) as Array<{
        id: number;
        ts: string;
        event_type: string;
        payload_json: string;
      }>;
    res.json({
      run,
      events: events.map((e) => ({
        id: e.id,
        ts: e.ts,
        type: e.event_type,
        payload: safeJson(e.payload_json),
      })),
    });
  } catch (err) {
    console.error('[runs] get failed:', err);
    res.status(500).json({ error: 'Failed to fetch run' });
  }
});

// POST /api/runs/:id/cancel
router.post('/:id/cancel', (req: Request, res: Response) => {
  const id = String(req.params.id);
  const run = runWorker.get(id);
  if (!run) {
    res.status(404).json({ error: 'run not found' });
    return;
  }
  const ok = runWorker.cancel(id);
  res.json({ ok, run: runWorker.get(id) });
});

// POST /api/runs/cancel-all — kill every queued/running run, optionally by workflow.
router.post('/cancel-all', (req: Request, res: Response) => {
  const workflow =
    typeof req.body?.workflow === 'string' ? req.body.workflow : undefined;
  const cancelled = runWorker.cancelAll({ workflow });
  res.json({ cancelled });
});

// POST /api/runs/:id/approve
router.post('/:id/approve', async (req: Request, res: Response) => {
  try {
    const run = await runWorker.approve(String(req.params.id));
    if (!run) {
      res.status(404).json({ error: 'run not found' });
      return;
    }
    res.json(run);
  } catch (err) {
    console.error('[runs] approve failed:', err);
    res.status(500).json({ error: 'Failed to approve run' });
  }
});

// POST /api/runs/:id/resume — unpause a run that stopped on a CAPTCHA.
// The browser stays open; the human solves the challenge in OpenClaw, then
// clicks "I solved it, continue" which hits this endpoint (SIGCONT).
router.post('/:id/resume', (req: Request, res: Response) => {
  const id = String(req.params.id);
  const current = runWorker.get(id);
  // Resume covers either pause reason — pick the matching helper based on the
  // current status_detail so the right detail flag gets cleared.
  const run =
    current?.status_detail === 'login_required'
      ? runWorker.resumeLogin(id)
      : runWorker.resumeCaptcha(id);
  if (!run) {
    res.status(404).json({ error: 'run not found' });
    return;
  }
  res.json(run);
});

// GET /api/runs/:id/stream — Server-Sent Events
router.get('/:id/stream', (req: Request, res: Response) => {
  const runId = String(req.params.id);
  const run = runWorker.get(runId);
  if (!run) {
    res.status(404).end();
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const send = (eventName: string, data: unknown): void => {
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  // Replay persisted events first so the dashboard can render the full run
  // even if the SSE connection opens late.
  for (const evt of runWorker.replay(runId)) {
    send(evt.event_type, {
      id: evt.id,
      ts: evt.ts,
      type: evt.event_type,
      payload: safeJson(evt.payload_json),
    });
  }

  const bus = runWorker.bus(runId);
  const onEvent = (evt: unknown): void => {
    const typed = evt as { type?: string };
    send(typed?.type || 'event', evt);
  };
  const onClose = (record: RunRecord | null): void => {
    send('close', record);
    cleanup();
  };

  bus.on('event', onEvent);
  bus.on('close', onClose);

  // Heartbeat keeps proxies + browsers from idling out the SSE channel.
  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 15_000);
  heartbeat.unref?.();

  // If the run already finished, close the connection after the replay.
  if (
    run.status === 'completed' ||
    run.status === 'failed' ||
    run.status === 'cancelled'
  ) {
    send('close', run);
    cleanup();
    return;
  }

  function cleanup(): void {
    clearInterval(heartbeat);
    bus.off('event', onEvent);
    bus.off('close', onClose);
    if (!res.writableEnded) res.end();
  }

  req.on('close', cleanup);
});

function safeJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export default router;
