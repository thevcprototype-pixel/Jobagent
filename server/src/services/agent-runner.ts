import { spawn, ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

import { getPreference } from '../db.js';
import { openclawSupervisor } from './openclaw-supervisor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../');

/**
 * Bridge between the Express server and the Python Browser Agent.
 *
 * Per run we spawn `vendor/browser-agent/.venv/bin/python` running
 * `vendor/agent-bridge/run_agent.py`. The wrapper emits NDJSON events on
 * stdout — one JSON object per line — which we parse, normalize, and re-emit
 * as typed events for downstream consumers (run-worker, SSE stream).
 *
 * Phase 2 deliverable: callable from a Node script with `testRun()`. Phase 3
 * persists events to `agent_run_events` and pipes them to the dashboard.
 */

export type AgentEventType =
  | 'run_started'
  | 'step'
  | 'job_found'
  | 'captcha_detected'
  | 'login_required'
  | 'lesson'
  | 'log'
  | 'error'
  | 'run_complete'
  | 'stdout'   // unparsed stdout fallback
  | 'stderr';  // raw stderr line

export interface AgentEvent {
  type: AgentEventType;
  run_id: string;
  ts?: number;
  [key: string]: unknown;
}

export interface AgentTask {
  /** Human-readable task description passed to the LLM. */
  description: string;
  /** Force a specific Browser Agent plugin (jobs, generic, extract, …). */
  plugin?: string;
  /** Skip submission-like actions. Mirrors safety.dry_run. */
  dryRun?: boolean;
  /** Hard cap on agent loop iterations. */
  maxSteps?: number;
  /** OpenClaw browser profile name. Default: env OPENCLAW_PROFILE or 'jobagent'. */
  browserProfile?: string;
  /** Override LLM base URL; falls back to preferences then env. */
  llmBaseUrl?: string;
  /** Override LLM model; falls back to preferences then env. */
  llmModel?: string;
  /** Optional caller-supplied run id for traceability. */
  runId?: string;
}

export interface RunStats {
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'unknown';
  exitCode: number | null;
  steps: number;
  finalUrl: string;
  summary: string;
  error: string | null;
}

export interface RunHandle {
  runId: string;
  pid: number | null;
  events: EventEmitter; // emits 'event' (AgentEvent) and 'close' (RunStats)
  /** Resolves when the subprocess exits. */
  done: Promise<RunStats>;
  /** Send SIGTERM (then SIGKILL after `graceMs`). */
  kill(graceMs?: number): void;
  /** Pause/resume via SIGSTOP/SIGCONT. No-op on Windows. */
  pause(): void;
  resume(): void;
}

interface BridgeState {
  python: string;
  vendorDir: string;
  installedAt: string;
  pythonVersion: string;
}

function loadBridgeState(): BridgeState | null {
  const statePath = path.join(REPO_ROOT, 'storage', 'browser-agent.json');
  if (!fs.existsSync(statePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(statePath, 'utf-8')) as BridgeState;
  } catch {
    return null;
  }
}

function resolvePythonInterpreter(): string {
  const fromEnv = process.env.BROWSER_AGENT_PYTHON;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  const state = loadBridgeState();
  if (state && fs.existsSync(state.python)) return state.python;

  const isWin = process.platform === 'win32';
  const fallback = path.join(
    REPO_ROOT,
    'vendor', 'browser-agent', '.venv',
    isWin ? 'Scripts/python.exe' : 'bin/python'
  );
  return fallback;
}

function buildEnv(task: AgentTask, runId: string): NodeJS.ProcessEnv {
  const llmEndpoint =
    task.llmBaseUrl ||
    getPreference('llm_endpoint') ||
    process.env.LLM_ENDPOINT ||
    'http://localhost:11434/v1';
  const llmModel =
    task.llmModel ||
    getPreference('llm_model') ||
    process.env.LLM_MODEL ||
    'qwen2.5:7b';

  // OpenClaw serves the browser REST API on `gateway_port + 2` (e.g. 18791
  // when the gateway is on 18789). The supervisor has already resolved this
  // and read the auth token from ~/.openclaw/openclaw.json, so prefer its
  // state over re-deriving here. Explicit env vars still win for ops/Docker.
  const supervisor = openclawSupervisor.getState();
  const openclawBase =
    process.env.OPENCLAW_BASE_URL ||
    supervisor.browserBaseUrl ||
    `http://127.0.0.1:${supervisor.browserPort}`;
  const openclawToken =
    process.env.OPENCLAW_AUTH_TOKEN || supervisor.authToken || '';

  return {
    ...process.env,
    BROWSER_AGENT_RUN_ID: runId,
    BROWSER_AGENT_DATA_DIR: path.join(REPO_ROOT, 'storage', 'agent-data'),
    OPENCLAW_BASE_URL: openclawBase,
    OPENCLAW_AUTH_TOKEN: openclawToken,
    // `openclaw` is the managed profile OpenClaw ships with — it auto-launches
    // Chrome via CDP when the first /act or /navigate hits the REST API, which
    // is what we want for "click Run in the dashboard → browser opens".
    OPENCLAW_PROFILE:
      task.browserProfile ||
      process.env.OPENCLAW_PROFILE ||
      'openclaw',
    LLM_BASE_URL: llmEndpoint,
    LLM_MODEL: llmModel,
    // Force unbuffered stdout so each NDJSON line arrives without a flush delay.
    PYTHONUNBUFFERED: '1',
  };
}

/** Split incoming chunks on \n while keeping a tail buffer for partial lines. */
function makeLineSplitter(onLine: (line: string) => void): (chunk: Buffer) => void {
  let buf = '';
  return (chunk: Buffer): void => {
    buf += chunk.toString('utf-8');
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (line.length > 0) onLine(line);
    }
  };
}

export class AgentRunner {
  /** Start a Browser Agent run. Returns a handle for streaming + control. */
  async start(task: AgentTask): Promise<RunHandle> {
    const runId = task.runId || randomUUID();
    const python = resolvePythonInterpreter();
    const wrapper = path.join(REPO_ROOT, 'vendor', 'agent-bridge', 'run_agent.py');

    if (!fs.existsSync(python)) {
      throw new Error(
        `Browser Agent venv missing — run \`npm run agent:install:python\` ` +
        `(expected interpreter at ${python})`
      );
    }
    if (!fs.existsSync(wrapper)) {
      throw new Error(`Agent bridge missing at ${wrapper}`);
    }

    const args: string[] = [wrapper, task.description, '--run-id', runId];
    if (task.plugin) args.push('--plugin', task.plugin);
    if (task.dryRun) args.push('--dry-run');
    if (task.maxSteps != null) args.push('--max-steps', String(task.maxSteps));
    if (task.browserProfile) args.push('--browser-profile', task.browserProfile);
    if (task.llmBaseUrl) args.push('--llm-url', task.llmBaseUrl);
    if (task.llmModel) args.push('--model', task.llmModel);

    const env = buildEnv(task, runId);

    // Ensure log/data directories exist before the child writes to them.
    const dataDir = env.BROWSER_AGENT_DATA_DIR as string;
    fs.mkdirSync(dataDir, { recursive: true });
    const logDir = path.join(REPO_ROOT, 'storage', 'logs', 'runs');
    fs.mkdirSync(logDir, { recursive: true });
    const ndjsonLog = fs.createWriteStream(
      path.join(logDir, `${runId}.ndjson`),
      { flags: 'a' }
    );
    const stderrLog = fs.createWriteStream(
      path.join(logDir, `${runId}.stderr.log`),
      { flags: 'a' }
    );

    const child: ChildProcess = spawn(python, args, {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const events = new EventEmitter();
    // Steps emit at every action — bump the cap so listeners aren't warned.
    events.setMaxListeners(50);

    const stats: RunStats = {
      status: 'running',
      exitCode: null,
      steps: 0,
      finalUrl: '',
      summary: '',
      error: null,
    };

    const handleStdoutLine = (line: string): void => {
      ndjsonLog.write(line + '\n');
      let evt: AgentEvent | null = null;
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        if (parsed && typeof parsed.type === 'string') {
          evt = { type: parsed.type as AgentEventType, run_id: runId, ...parsed };
        }
      } catch {
        // Not JSON — treat as a free-form stdout event so callers can debug.
      }
      if (!evt) {
        evt = { type: 'stdout', run_id: runId, message: line };
      }
      // Update local stats from terminal events.
      if (evt.type === 'run_complete') {
        stats.status = (evt.status as RunStats['status']) || 'unknown';
        stats.steps = (evt.steps as number) ?? stats.steps;
        stats.finalUrl = (evt.final_url as string) || '';
        stats.summary = (evt.summary as string) || '';
        stats.error = (evt.error as string) ?? null;
      } else if (evt.type === 'error') {
        stats.error = (evt.message as string) || stats.error;
      } else if (evt.type === 'step') {
        stats.steps = Math.max(stats.steps, ((evt.step as number) ?? 0) + 1);
      }
      events.emit('event', evt);
    };

    const splitStdout = makeLineSplitter(handleStdoutLine);
    const splitStderr = makeLineSplitter((line) => {
      stderrLog.write(line + '\n');
      events.emit('event', { type: 'stderr', run_id: runId, message: line });
    });

    child.stdout?.on('data', splitStdout);
    child.stderr?.on('data', splitStderr);

    const done = new Promise<RunStats>((resolve) => {
      child.once('exit', (code, signal) => {
        stats.exitCode = code;
        if (stats.status === 'running') {
          if (signal === 'SIGTERM' || signal === 'SIGKILL') {
            stats.status = 'cancelled';
          } else if (code === 0) {
            stats.status = 'completed';
          } else {
            stats.status = 'failed';
            stats.error =
              stats.error ?? `process exited code=${code} signal=${signal}`;
          }
        }
        ndjsonLog.end();
        stderrLog.end();
        events.emit('close', stats);
        resolve(stats);
      });
      child.once('error', (err) => {
        stats.error = err.message;
        stats.status = 'failed';
      });
    });

    return {
      runId,
      pid: child.pid ?? null,
      events,
      done,
      kill(graceMs = 3000): void {
        if (child.exitCode != null || child.signalCode != null) return;
        try { child.kill('SIGTERM'); } catch { /* already gone */ }
        setTimeout(() => {
          if (child.exitCode == null && child.signalCode == null) {
            try { child.kill('SIGKILL'); } catch { /* ignore */ }
          }
        }, graceMs).unref();
      },
      pause(): void {
        if (process.platform === 'win32') return;
        try { child.kill('SIGSTOP'); } catch { /* ignore */ }
      },
      resume(): void {
        if (process.platform === 'win32') return;
        try { child.kill('SIGCONT'); } catch { /* ignore */ }
      },
    };
  }
}

export const agentRunner = new AgentRunner();

/** Smoke test entry point used by the Phase 2 acceptance check.
 *
 * Spawns a navigation-only run against example.com and prints every event
 * to stderr so the pipeline can be eyeballed without the dashboard.
 *
 * Usage:
 *   tsx server/src/services/agent-runner.ts --self-test
 *   node -e "import('./server/dist/services/agent-runner.js').then(m=>m.testRun())"
 */
export async function testRun(): Promise<RunStats> {
  const handle = await agentRunner.start({
    description: 'Open https://example.com and report the page title.',
    plugin: 'generic',
    dryRun: true,
    maxSteps: 6,
  });
  process.stderr.write(`[agent-runner] started run ${handle.runId} pid=${handle.pid}\n`);
  handle.events.on('event', (evt: AgentEvent) => {
    process.stderr.write(`[${evt.type}] ${JSON.stringify(evt)}\n`);
  });
  const stats = await handle.done;
  process.stderr.write(`[agent-runner] done ${JSON.stringify(stats)}\n`);
  return stats;
}

// Allow `tsx server/src/services/agent-runner.ts --self-test` to run the smoke
// test without scaffolding a separate harness.
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1]) &&
  process.argv.includes('--self-test')
) {
  testRun().then(
    (stats) => process.exit(stats.status === 'completed' ? 0 : 1),
    (err) => {
      process.stderr.write(`[agent-runner] self-test failed: ${err}\n`);
      process.exit(2);
    }
  );
}
