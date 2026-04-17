import { spawn, ChildProcess, spawnSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type SupervisorStatus =
  | 'stopped'
  | 'starting'
  | 'ready'
  | 'degraded'
  | 'external'
  | 'disabled';

export interface SupervisorState {
  status: SupervisorStatus;
  pid: number | null;
  /** Gateway (control plane) port. */
  port: number;
  /** Browser REST API port — derived as gateway+2 by OpenClaw. */
  browserPort: number;
  /** Browser REST base URL, what the Python agent should hit. */
  browserBaseUrl: string;
  /** Auth token read from ~/.openclaw/openclaw.json (if any). */
  authToken: string | null;
  startedAt: string | null;
  readyAt: string | null;
  lastError: string | null;
  restarts: number;
}

interface SupervisorOptions {
  port: number;
  logPath: string;
  autostart: boolean;
  readyTimeoutMs: number;
  maxRestarts: number;
}

function probePort(port: number, timeoutMs = 1000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, '127.0.0.1');
  });
}

function isInstalled(): boolean {
  const probe = spawnSync('openclaw', ['--version'], { encoding: 'utf-8' });
  return probe.status === 0;
}

/**
 * OpenClaw exposes a browser REST control API on gateway_port + 2 (18791 when
 * gateway is on 18789). The derived port is stable for the installed version
 * we target (2026.4.x); if that ever changes we can probe /profiles.
 */
function deriveBrowserPort(gatewayPort: number): number {
  return gatewayPort + 2;
}

/**
 * Best-effort read of the gateway auth token from ~/.openclaw/openclaw.json.
 * When the gateway runs in `auth.mode = "token"` mode (the default), every
 * browser REST call needs this as `Authorization: Bearer <token>`.
 */
function readAuthTokenFromConfig(): string | null {
  const configPath = path.join(os.homedir(), '.openclaw', 'openclaw.json');
  if (!fs.existsSync(configPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    const token = raw?.gateway?.auth?.token;
    return typeof token === 'string' && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

export class OpenClawSupervisor {
  private child: ChildProcess | null = null;
  private state: SupervisorState;
  private readonly opts: SupervisorOptions;
  private logStream: fs.WriteStream | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private stopping = false;

  constructor(opts: Partial<SupervisorOptions> = {}) {
    this.opts = {
      port: opts.port ?? 18789,
      logPath:
        opts.logPath ??
        path.resolve(__dirname, '../../../storage/logs/openclaw.log'),
      autostart: opts.autostart ?? true,
      readyTimeoutMs: opts.readyTimeoutMs ?? 30_000,
      maxRestarts: opts.maxRestarts ?? 3,
    };

    const browserPort = deriveBrowserPort(this.opts.port);
    this.state = {
      status: 'stopped',
      pid: null,
      port: this.opts.port,
      browserPort,
      browserBaseUrl:
        process.env.OPENCLAW_BASE_URL || `http://127.0.0.1:${browserPort}`,
      authToken: process.env.OPENCLAW_AUTH_TOKEN || readAuthTokenFromConfig(),
      startedAt: null,
      readyAt: null,
      lastError: null,
      restarts: 0,
    };
  }

  getState(): SupervisorState {
    return { ...this.state };
  }

  async start(): Promise<void> {
    if (!this.opts.autostart) {
      const already = await probePort(this.opts.port);
      this.state.status = already ? 'external' : 'disabled';
      if (already) {
        this.state.readyAt = new Date().toISOString();
        this.state.authToken =
          process.env.OPENCLAW_AUTH_TOKEN || readAuthTokenFromConfig();
      }
      console.log(
        `[openclaw] autostart disabled — ${
          already ? 'detected existing gateway' : 'no gateway running'
        } on :${this.opts.port} (browser REST on :${this.state.browserPort})`
      );
      return;
    }

    if (!isInstalled()) {
      this.state.status = 'degraded';
      this.state.lastError =
        'openclaw CLI not on PATH — run `npm run agent:install`';
      console.warn(
        '[openclaw] CLI not installed; skipping autostart. Run `npm run agent:install`.'
      );
      return;
    }

    const already = await probePort(this.opts.port);
    if (already) {
      this.state.status = 'external';
      this.state.readyAt = new Date().toISOString();
      // Reload auth token from config in case it was rotated while we were down.
      this.state.authToken =
        process.env.OPENCLAW_AUTH_TOKEN || readAuthTokenFromConfig();
      const browserUp = await probePort(this.state.browserPort);
      console.log(
        `[openclaw] external gateway on :${this.opts.port}` +
          ` — browser REST ${browserUp ? 'ready' : 'starting'} on :${this.state.browserPort}`
      );
      return;
    }

    await this.spawnGateway();
  }

  private async spawnGateway(): Promise<void> {
    fs.mkdirSync(path.dirname(this.opts.logPath), { recursive: true });
    this.logStream = fs.createWriteStream(this.opts.logPath, { flags: 'a' });
    this.logStream.write(
      `\n\n=== openclaw gateway start ${new Date().toISOString()} ===\n`
    );

    this.state.status = 'starting';
    this.state.startedAt = new Date().toISOString();
    this.state.lastError = null;

    const args = ['gateway', '--port', String(this.opts.port), '--verbose'];
    const child = spawn('openclaw', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    this.child = child;
    this.state.pid = child.pid ?? null;

    child.stdout?.on('data', (chunk) => this.logStream?.write(chunk));
    child.stderr?.on('data', (chunk) => this.logStream?.write(chunk));

    child.once('exit', (code, signal) => {
      const msg = `exit code=${code} signal=${signal}`;
      this.logStream?.write(`\n[supervisor] ${msg}\n`);
      this.child = null;
      this.state.pid = null;

      if (this.stopping) {
        this.state.status = 'stopped';
        this.logStream?.end();
        this.logStream = null;
        return;
      }

      this.state.lastError = msg;
      if (this.state.restarts < this.opts.maxRestarts) {
        this.state.restarts++;
        const backoff = 1000 * Math.pow(2, this.state.restarts - 1);
        console.warn(
          `[openclaw] gateway exited (${msg}); restarting in ${backoff}ms (${this.state.restarts}/${this.opts.maxRestarts})`
        );
        this.restartTimer = setTimeout(() => this.spawnGateway(), backoff);
      } else {
        this.state.status = 'degraded';
        console.error(
          `[openclaw] gateway exited too many times (${this.opts.maxRestarts}); giving up.`
        );
      }
    });

    const ready = await this.waitForReady();
    if (ready) {
      this.state.status = 'ready';
      this.state.readyAt = new Date().toISOString();
      // Gateway writes its token during `openclaw setup`; read it now so the
      // agent-runner has what it needs without a separate CLI step.
      this.state.authToken =
        process.env.OPENCLAW_AUTH_TOKEN || readAuthTokenFromConfig();
      console.log(
        `[openclaw] ready — gateway :${this.opts.port}, browser REST :${this.state.browserPort} (pid ${this.state.pid})`
      );
    } else {
      this.state.status = 'degraded';
      this.state.lastError = `gateway did not accept connections within ${this.opts.readyTimeoutMs}ms`;
      console.error(`[openclaw] ${this.state.lastError}`);
    }
  }

  private async waitForReady(): Promise<boolean> {
    const deadline = Date.now() + this.opts.readyTimeoutMs;
    while (Date.now() < deadline) {
      if (!this.child) return false;
      if (await probePort(this.opts.port, 500)) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (!this.child) {
      this.state.status = 'stopped';
      return;
    }

    const child = this.child;
    const exited = new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
    });

    child.kill('SIGTERM');
    const timer = setTimeout(() => {
      if (this.child) {
        console.warn('[openclaw] SIGTERM timeout — sending SIGKILL');
        this.child.kill('SIGKILL');
      }
    }, 3000);

    await exited;
    clearTimeout(timer);
    this.logStream?.end();
    this.logStream = null;
    this.state.status = 'stopped';
  }
}

export const openclawSupervisor = new OpenClawSupervisor({
  port: parseInt(process.env.OPENCLAW_PORT || '18789', 10),
  autostart: process.env.OPENCLAW_AUTOSTART !== 'false',
});
