import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

import { closeDb } from './db.js';
import { openclawSupervisor } from './services/openclaw-supervisor.js';
import { runWorker } from './services/run-worker.js';
import jobsRouter from './routes/jobs.js';
import resumesRouter from './routes/resumes.js';
import applicationsRouter from './routes/applications.js';
import preferencesRouter from './routes/preferences.js';
import contactsRouter from './routes/contacts.js';
import outreachRouter from './routes/outreach.js';
import skillsDocRouter from './routes/skills-doc.js';
import workflowsRouter from './routes/workflows.js';
import scoringRouter from './routes/scoring.js';
import livenessRouter from './routes/liveness.js';
import atsRouter from './routes/ats.js';
import analyticsRouter from './routes/analytics.js';
import healthRouter from './routes/health.js';
import portalsRouter from './routes/portals.js';
import runsRouter from './routes/runs.js';
import skillsRouter from './routes/skills.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = parseInt(process.env.PORT || process.env.SERVER_PORT || '3001', 10);
const DASHBOARD_PORT = parseInt(process.env.DASHBOARD_PORT || '5173', 10);

// Ensure upload directory exists
const resumesDir = path.resolve(__dirname, '../../storage/resumes');
if (!fs.existsSync(resumesDir)) {
  fs.mkdirSync(resumesDir, { recursive: true });
}

// Middleware
const corsOrigins = [
  `http://localhost:${DASHBOARD_PORT}`,
  `http://127.0.0.1:${DASHBOARD_PORT}`,
];
if (process.env.EXTRA_CORS_ORIGINS) {
  corsOrigins.push(
    ...process.env.EXTRA_CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
  );
}
app.use(cors({ origin: corsOrigins }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Serve uploaded resumes statically
app.use('/storage/resumes', express.static(resumesDir));

// Routes
app.use('/api/jobs', jobsRouter);
app.use('/api/resumes', resumesRouter);
app.use('/api/applications', applicationsRouter);
app.use('/api/preferences', preferencesRouter);
app.use('/api/contacts', contactsRouter);
app.use('/api/outreach', outreachRouter);
app.use('/api/skills-doc', skillsDocRouter);
app.use('/api/workflows', workflowsRouter);
app.use('/api/jobs', scoringRouter);
app.use('/api/jobs', livenessRouter);
app.use('/api', atsRouter);
app.use('/api/analytics', analyticsRouter);
app.use('/api/health', healthRouter);
app.use('/api/portals', portalsRouter);
app.use('/api/runs', runsRouter);
app.use('/api/skills', skillsRouter);
// `/api/profile` is the new home of the user profile doc. Alias the legacy
// `/api/skills-doc` route so existing clients keep working during migration.
app.use('/api/profile', skillsDocRouter);

// Start OpenClaw gateway alongside the API. Failure is logged but non-fatal —
// workflows that need the browser will surface a degraded status instead.
openclawSupervisor.start().catch((err) => {
  console.error('[openclaw] supervisor failed to start:', err);
});

// Any agent_runs left in `running` state belong to a previous server process
// that died mid-run. Mark them failed so the dashboard surfaces a clear retry.
const reaped = runWorker.reapOrphans();
if (reaped > 0) {
  console.log(`[runs] reaped ${reaped} orphaned run(s) from a prior server`);
}

// Trim stale per-run NDJSON logs so `storage/logs/runs/` can't grow without
// bound. 14-day retention + 500-file cap; tweak in run-worker if needed.
const pruned = runWorker.pruneRunLogs();
if (pruned.removed > 0) {
  console.log(
    `[runs] pruned ${pruned.removed} stale run log(s) (${pruned.kept} kept)`
  );
}

const server = app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} received — shutting down...`);
  server.close(async () => {
    await openclawSupervisor.stop().catch(() => { /* best-effort */ });
    closeDb();
    process.exit(0);
  });
  // Hard-exit guard in case server.close() hangs on open sockets.
  setTimeout(() => {
    void openclawSupervisor.stop().catch(() => { /* best-effort */ });
    closeDb();
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
// Windows doesn't reliably deliver SIGTERM; listen for parent IPC messages too.
if (process.platform === 'win32') {
  process.on('message', (msg) => {
    if (msg === 'shutdown') shutdown('IPC shutdown');
  });
}

export default app;
