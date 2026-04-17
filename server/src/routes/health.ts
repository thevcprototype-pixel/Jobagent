import { Router, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb } from '../db.js';
import { openclawSupervisor } from '../services/openclaw-supervisor.js';

const router = Router();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');

function diskUsage(dir: string): { bytes: number; files: number } {
  if (!fs.existsSync(dir)) return { bytes: 0, files: 0 };
  let bytes = 0;
  let files = 0;
  const walk = (p: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(p, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const child = path.join(p, entry.name);
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) {
        try {
          bytes += fs.statSync(child).size;
          files += 1;
        } catch {
          // file disappeared between readdir and stat — ignore.
        }
      }
    }
  };
  walk(dir);
  return { bytes, files };
}

// GET /api/health — liveness + subsystem status snapshot for the dashboard.
router.get('/', (_req: Request, res: Response) => {
  const db = getDb();
  const lastRun = db
    .prepare(
      `SELECT id, skill, status, started_at, finished_at, error
       FROM agent_runs ORDER BY created_at DESC LIMIT 1`
    )
    .get() as
      | {
          id: string;
          skill: string;
          status: string;
          started_at: string | null;
          finished_at: string | null;
          error: string | null;
        }
      | undefined;

  const runningRow = db
    .prepare(
      `SELECT COUNT(*) AS c FROM agent_runs WHERE status = 'running'`
    )
    .get() as { c: number };

  const queuedRow = db
    .prepare(
      `SELECT COUNT(*) AS c FROM agent_runs
       WHERE status = 'queued' AND status_detail = 'awaiting_approval'`
    )
    .get() as { c: number };

  const storage = diskUsage(path.join(REPO_ROOT, 'storage'));
  const runLogs = diskUsage(path.join(REPO_ROOT, 'storage', 'logs', 'runs'));

  // The supervisor state contains the gateway auth token — surface its
  // presence but not the value, since health is often scraped by tooling.
  const { authToken: rawToken, ...supervisorState } = openclawSupervisor.getState();

  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    openclaw: { ...supervisorState, authTokenConfigured: Boolean(rawToken) },
    runs: {
      running: runningRow.c,
      awaiting_approval: queuedRow.c,
      last: lastRun ?? null,
    },
    storage: {
      total_bytes: storage.bytes,
      total_files: storage.files,
      run_logs_bytes: runLogs.bytes,
    },
  });
});

interface Checks {
  resume_uploaded: boolean;
  job_titles_set: boolean;
  locations_set: boolean;
  llm_reachable: boolean;
}

async function checkLlm(endpoint: string, model: string): Promise<boolean> {
  if (!endpoint) return false;
  try {
    const url = endpoint.replace(/\/+$/, '') + '/models';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    // Optional: verify model exists in the list
    if (model) {
      try {
        const data = (await res.json()) as { data?: Array<{ id?: string }> };
        if (Array.isArray(data.data) && data.data.length > 0) {
          return data.data.some((m) => m.id && m.id.includes(model.split(':')[0]));
        }
      } catch {
        // Response is not structured — just consider endpoint reachable
        return true;
      }
    }
    return true;
  } catch {
    return false;
  }
}

// GET /api/health/ready — setup readiness checklist
router.get('/ready', async (_req: Request, res: Response) => {
  try {
    const db = getDb();

    const prefRows = db.prepare('SELECT key, value FROM preferences').all() as Array<{
      key: string;
      value: string;
    }>;
    const prefs: Record<string, string> = {};
    for (const row of prefRows) prefs[row.key] = row.value;

    const resumeRow = db
      .prepare('SELECT COUNT(*) as c FROM resumes WHERE is_active = 1')
      .get() as { c: number };

    const checks: Checks = {
      resume_uploaded: resumeRow.c > 0,
      job_titles_set: Boolean((prefs.job_titles || '').trim()),
      locations_set: Boolean((prefs.locations || '').trim()),
      llm_reachable: await checkLlm(prefs.llm_endpoint || '', prefs.llm_model || ''),
    };

    const missing: string[] = [];
    if (!checks.resume_uploaded) missing.push('Upload an active resume');
    if (!checks.job_titles_set) missing.push('Set target job titles in Preferences');
    if (!checks.locations_set) missing.push('Set target locations in Preferences');
    if (!checks.llm_reachable) missing.push('LLM endpoint not responding — start Ollama or LM Studio');

    const ready = missing.length === 0;

    res.json({ ready, checks, missing });
  } catch (err) {
    console.error('Error computing readiness:', err);
    res.status(500).json({ error: 'Failed to compute readiness' });
  }
});

export default router;
