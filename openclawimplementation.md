# OpenClaw + Browser Agent Integration Plan

Goal: replace jobagent's "push to in-memory queue and hope something picks it up" with a real, embedded browser automation pipeline that runs end-to-end from the dashboard, while keeping the existing Express + React + SQLite stack intact.

---

## 1. What we're integrating

Three pieces, stacked:

| Layer | What it is | Role |
|---|---|---|
| **OpenClaw** (`github.com/openclaw/openclaw`) | Node/TypeScript daemon, installed via `npm i -g openclaw`. Runs the real Chromium and exposes an HTTP API for DOM snapshots and actions. | Browser driver. |
| **Browser Agent** (`vendor/browser-agent`) | Python 3.11 async project. Implements the Observe → Think → Act → Evaluate loop. Talks to OpenClaw over HTTP and to a local OpenAI-compatible LLM (Ollama / LM Studio). Has a plugin system (`jobs`, `forms`, `extract`, etc.) and persists sessions to `data/history/*.json`. | The brains. |
| **jobagent** (this repo) | Node Express server + React dashboard + SQLite. Owns jobs, applications, resumes, portals, skills docs. | Product surface + data. |

Right now jobagent only has the third layer. The other two are external and nothing connects them. This plan wires all three together so triggering "daily-hunt" in the dashboard actually opens a real browser and searches LinkedIn.

### Why this architecture and not "just use Playwright from Node"

- Browser Agent already implements the hard parts: safety guards (daily caps, dedup, dry-run, stuck detection), checkpoint recovery, plugin system, labeled-screenshot vision prompts, OpenAI-compatible LLM client with retry/temperature bumping. Rewriting this in TypeScript is weeks of work with no upside.
- OpenClaw's snapshot format ("AI" mode) is already optimized for LLM consumption (compact, interactive-only, ref-labeled). Going direct to Playwright means re-inventing that serializer.
- Keeping Browser Agent as a subprocess means it stays upstream-upgradable.

### Trade-offs to accept

- Adds a Python runtime dependency. We'll pin Python 3.11+ via `.python-version` and document in SETUP.md.
- Adds OpenClaw as a required background process. We'll wrap it in a supervisor (phase 1) so `npm run dev` brings everything up.
- Cross-process state means crash recovery needs thought — handled in phase 4.

---

## 2. Target architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  Dashboard (React, :5173)                                       │
│  - Workflows page: trigger, live status, step-by-step viewer    │
│  - Skills page: cards per skill, edit, test-run, last run log   │
└───────────────────┬─────────────────────────────────────────────┘
                    │ REST + SSE
┌───────────────────▼─────────────────────────────────────────────┐
│  Express server (:3001)                                         │
│  - Existing routes (jobs, applications, resumes, portals, …)    │
│  - NEW: /api/runs       → runs CRUD + SSE stream                │
│  - NEW: /api/skills     → structured skill registry             │
│  - NEW: services/agent-runner.ts  (supervises Python subproc)   │
│  - NEW: services/openclaw-supervisor.ts  (daemon lifecycle)     │
└─────────┬─────────────────────────────────┬─────────────────────┘
          │ spawn()                         │ HTTP health
┌─────────▼──────────────┐      ┌───────────▼─────────────────────┐
│  Browser Agent (Python)│      │  OpenClaw daemon (Node)         │
│  one process per run   │◄────►│  :18789 gateway                 │
│  writes data/history/  │ HTTP │  :9222 CDP → Chromium           │
│  emits NDJSON on stdout│      │  ~/.openclaw/workspace/         │
└────────────────────────┘      └─────────────────────────────────┘
                                           │
                                    ┌──────▼───────┐
                                    │  Chromium    │
                                    └──────────────┘
```

Key decisions:

1. **One Python subprocess per run**, not a long-lived daemon. Simpler crash semantics, clean env vars per run, no shared-state bugs. The cost (Python cold start ~500ms) is irrelevant next to browser action latency.
2. **OpenClaw is a long-lived supervised daemon**, started with the Express server via a supervisor module. Dies with the server.
3. **Browser Agent emits NDJSON on stdout** for real-time progress. Each line is `{"type": "step", "step": 3, "action": {...}, "url": "..."}` etc. Express parses lines and pushes them to the SSE stream feeding the dashboard.
4. **SQLite is the system of record.** Browser Agent's session JSONs in `data/history/*.json` are mirrored into a new `agent_runs` table so everything queryable lives in one place.

---

## 3. Phased implementation

Each phase is independently shippable and leaves the repo in a working state. Do not skip phases — the later ones assume earlier plumbing.

### Phase 1 — Install and supervise OpenClaw (~1 day)

**Deliverable**: `npm run dev` starts Express, the dashboard, *and* the OpenClaw daemon. You can visit `http://localhost:18789/health` and get a 200.

**Files to add:**
- `server/src/services/openclaw-supervisor.ts` — spawns `openclaw gateway --port 18789`, captures stdout to `storage/logs/openclaw.log`, exposes `isReady()` via HTTP probe, shuts down cleanly on SIGINT.
- `scripts/install-openclaw.mjs` — one-shot installer: `pnpm add -g openclaw@latest` if not on PATH, then `openclaw onboard`.
- `scripts/doctor.mjs` addition — new check: "OpenClaw installed? daemon reachable?".

**Files to edit:**
- `package.json` root — add `npm run agent:install` → `scripts/install-openclaw.mjs`; add `setup` to run it.
- `server/src/index.ts:72` — before `app.listen`, `await openclawSupervisor.start()` and register its shutdown in the existing `shutdown()` fn.
- `docs/SETUP.md` — new prerequisites section (OpenClaw, Python 3.11+, Ollama).

**Config surface:**
- New env vars in `.env.example`: `OPENCLAW_PORT=18789`, `OPENCLAW_CDP_PORT=9222`, `OPENCLAW_WORKSPACE=~/.openclaw/workspace`, `OPENCLAW_AUTOSTART=true` (false in CI).

**Done when:**
- `npm run dev` logs `[openclaw] ready at http://localhost:18789` alongside the server line.
- `GET /api/health` returns `{ server: "ok", openclaw: "ok", ... }`.

---

### Phase 2 — Bundle Browser Agent as a dependency (~1 day)

**Deliverable**: Express can spawn `browser-agent run "..."` and capture structured output.

**Approach:** vendor Browser Agent as a git submodule at `vendor/browser-agent/` (or symlink the local path in dev). Create a Python venv in `vendor/browser-agent/.venv/` during setup. Everything the Node side needs is in a single adapter file.

**Files to add:**
- `vendor/browser-agent/` — git submodule (or local clone) of the browser-agent project.
- `server/src/services/agent-runner.ts` — core class `AgentRunner`:
  ```typescript
  class AgentRunner {
    async start(task: AgentTask): Promise<RunHandle>
    // Spawns: python -m browser_agent run "<desc>" --plugin <x> --emit-ndjson
    // Returns a handle with: runId, stdout event stream, kill(), await result.
  }
  ```
  The process env injects `BROWSER_AGENT_RUN_ID`, `OPENCLAW_BASE_URL=http://localhost:18789`, `LLM_BASE_URL` from preferences table.
- `scripts/install-browser-agent.mjs` — creates venv, `pip install -e vendor/browser-agent`.
- `vendor/browser-agent/patches/ndjson-emitter.patch` — small upstream patch to `src/browser_agent/cli.py` that adds `--emit-ndjson` flag. Each step in the agent loop prints one JSON object to stdout. (Alternatively contribute upstream and drop the patch.)

**NDJSON schema (contract with Python side):**
```json
{"type":"run_started","run_id":"abc","task":"search LinkedIn for ...","plugin":"jobs"}
{"type":"step","step":0,"url":"https://linkedin.com/jobs","action":{"type":"click","ref":"190_42","reasoning":"..."},"ok":true}
{"type":"job_found","data":{"title":"...","company":"...","url":"...","source":"linkedin"}}
{"type":"captcha_detected","url":"..."}
{"type":"run_complete","status":"completed","steps":12,"stats":{...}}
```
The `job_found` type is important — it lets us write directly into jobagent's `jobs` table as listings stream in, instead of waiting for the run to finish.

**Files to edit:**
- `package.json` root — `setup` script runs `install-browser-agent.mjs`.
- `scripts/doctor.mjs` — new checks: "Python 3.11+ on PATH", "Browser Agent venv exists", "LLM endpoint reachable".

**Done when:**
- `node -e "import('./server/dist/services/agent-runner.js').then(m => m.testRun())"` opens a browser, navigates to example.com, closes. Full event trace prints to console.

---

### Phase 3 — Run model, queue, and SSE stream (~2 days)

**Deliverable**: dashboard button triggers a real browser run, and you can watch steps arrive live. This is the phase where the user-visible magic happens.

**Database:**
- New migration in `server/src/db.ts:153`:
  ```sql
  CREATE TABLE IF NOT EXISTS agent_runs (
    id TEXT PRIMARY KEY,
    skill TEXT NOT NULL,              -- 'job-search', 'job-apply', ...
    workflow TEXT,                     -- optional: 'daily-hunt' if part of a chain
    status TEXT NOT NULL,              -- queued|running|completed|failed|cancelled
    task_description TEXT,
    params_json TEXT,
    started_at TEXT,
    finished_at TEXT,
    error TEXT,
    steps_taken INTEGER DEFAULT 0,
    stats_json TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS agent_run_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL REFERENCES agent_runs(id),
    ts TEXT DEFAULT CURRENT_TIMESTAMP,
    event_type TEXT NOT NULL,          -- 'step' | 'log' | 'job_found' | 'error'
    payload_json TEXT
  );
  CREATE INDEX idx_agent_run_events_run ON agent_run_events(run_id, id);
  ```

**Files to add:**
- `server/src/routes/runs.ts` — REST + SSE:
  - `POST /api/runs` `{ skill, params }` → inserts queued run, spawns via `agentRunner.start()`, returns `{ run_id }`.
  - `GET /api/runs` → list with filters (status, skill, since).
  - `GET /api/runs/:id` → one run + paginated events.
  - `GET /api/runs/:id/stream` → SSE; replays persisted events then tails new ones. Uses a per-run `EventEmitter` the agent runner writes to.
  - `POST /api/runs/:id/cancel` → `handle.kill('SIGTERM')`.
- `server/src/services/run-worker.ts` — consumes NDJSON from the runner, for each event: persist to `agent_run_events`, dispatch to in-memory emitter, and if `event_type==='job_found'` upsert into `jobs` table by URL.
- `dashboard/src/pages/RunDetailPage.tsx` — new route `/runs/:id`. Shows live step list, current URL, screenshot (from the last snapshot), action history, cancel button. Uses `EventSource` on `/api/runs/:id/stream`.
- `dashboard/src/api/client.ts` — `createRun`, `listRuns`, `streamRun` helpers.

**Files to edit:**
- `server/src/routes/workflows.ts` — replace the in-memory queue at [workflows.ts:14](server/src/routes/workflows.ts:14) with real orchestration: `POST /api/workflows/trigger` now creates one or more `agent_runs` rows (one per skill in the workflow sequence) and kicks off the first.
- `dashboard/src/pages/WorkflowsPage.tsx` — the trigger button now navigates to the new RunDetailPage after creating.
- `dashboard/src/components/Sidebar.tsx` — add "Live Runs" nav item above Workflows.

**Done when:**
- Click "Daily Hunt" → browser opens → you watch steps stream into the UI in real time → jobs appear on the Jobs page as they're found → run marks completed.

---

### Phase 4 — Structured skill registry + skill management UI (~2 days)

This is the "improved way to manage/understand all skills" the user asked for. The current `SkillsDocPage` is a free-form textarea with no connection to the 11 `SKILL.md` files. We replace the flat file-system model with a structured registry that the UI can reason about.

**The current mess (to unmess):**
- `skills/*/SKILL.md` — static instruction files for the LLM. No metadata the UI can read.
- `skills_doc` table + `SkillsDocPage.tsx` — a *user profile* doc that happens to be called "skills" for unrelated reasons. **Rename this to "Profile" to stop the name collision.** (Table stays, UI title changes, route `/skills-doc` → `/profile`.)

**New skill registry format:**
Add a YAML frontmatter block at the top of each `skills/<name>/SKILL.md`:
```markdown
---
name: job-search
title: Job Search
category: discovery
plugin: jobs                    # Browser Agent plugin to route to
inputs:
  - name: boards
    type: multiselect
    options: [linkedin, indeed, eluta, jobbank, simplify, glassdoor, wellfound]
    default: [linkedin, indeed]
  - name: max_listings
    type: number
    default: 75
outputs:
  - name: jobs_found
    type: jobs[]                # writes into jobs table
safety:
  requires_approval: false
  daily_limit: null
estimated_runtime_min: 5
---
```
Everything after the frontmatter is the existing LLM instruction body (unchanged).

**Files to add:**
- `server/src/services/skills-registry.ts` — at startup, scan `skills/*/SKILL.md`, parse frontmatter with `gray-matter`, validate with zod, cache in memory with mtime-based reload. Exposes `list()`, `get(name)`, `reload()`.
- `server/src/routes/skills.ts` — replaces the confusingly named `skills-doc`:
  - `GET /api/skills` → registry contents + last run summary per skill (joined from `agent_runs`).
  - `GET /api/skills/:name` → one skill + markdown body + last 10 runs.
  - `PATCH /api/skills/:name` → edit markdown body (writes back to `SKILL.md`).
  - `POST /api/skills/:name/run` → kicks off a run with the given inputs (uses same runner as `/api/runs`).
- `dashboard/src/pages/SkillsPage.tsx` — replaces the old `SkillsDocPage`. Grid of cards, one per skill: title, category badge, last run status + timestamp, "Run" button, "Edit" button opening a modal with the markdown editor + input form generated from frontmatter.
- `dashboard/src/pages/ProfilePage.tsx` — the old `SkillsDocPage.tsx` moved and renamed.

**Files to edit:**
- All 11 `skills/*/SKILL.md` — add frontmatter blocks. One-time annotation pass.
- `server/src/routes/skills-doc.ts` — keep as-is but remount under `/api/profile` for clarity. Old path stays as an alias for one release for backward compat.
- `dashboard/src/components/Sidebar.tsx` — two entries: "Skills" (new) and "Profile" (renamed from "Skills Doc"). Reorder so Skills sits under Workflows.
- `dashboard/src/pages/SkillsDocPage.tsx` — delete after moving logic to `ProfilePage.tsx`.

**Why this is the improved model:**
- Every skill has machine-readable inputs → UI renders a form automatically, no hardcoded trigger buttons.
- Every skill has a "last run" surface → you can see at a glance which skills are healthy and which are broken.
- The markdown body stays editable → you can still tweak prompts without touching code.
- The name collision dies → "Skills" is now unambiguously the agent capability list.

**Done when:**
- Opening `/skills` shows 11 cards. Clicking "Run" on `job-search` opens a modal with a board selector and a max-listings slider, submits it, and redirects to the live run page from phase 3.

---

### Phase 5 — Safety, state, and polish (~2 days)

**Deliverable**: you can trust it enough to leave it running.

**Safety wiring (maps Browser Agent guards to jobagent's existing safety config):**
- `preferences.daily_apply_limit` → passed as `--daily-cap` to runner for `job-apply` skill.
- `preferences.dry_run` new preference → passed as `--dry-run`; dashboard banner when true.
- Approval gate: `job-apply` runs with `requires_approval: true` in frontmatter → phase 3's run worker inserts as `queued` with `status_detail='awaiting_approval'` and does not spawn until the UI confirms. New endpoint `POST /api/runs/:id/approve`.
- CAPTCHA → on `captcha_detected` NDJSON event, pause the run (SIGSTOP the subprocess), surface a modal in the dashboard with the current OpenClaw screenshot, and offer "I solved it, continue" (SIGCONT) or "Cancel".

**State persistence:**
- OpenClaw workspace lives at `~/.openclaw/workspace/` — add this to SETUP.md as "where your login sessions live, back it up".
- One OpenClaw browser profile per jobagent deployment: `OPENCLAW_PROFILE=jobagent`. Prevents collisions if the user runs Browser Agent manually elsewhere.
- Cookies persist between runs automatically via OpenClaw profiles. Add a "Clear browser profile" button in Preferences for nuke-from-orbit.

**Crash recovery:**
- `run-worker.ts` on startup scans `agent_runs WHERE status='running'` — any such row where the child PID is dead gets marked `failed` with `error='orphaned — server restarted mid-run'`. Run from the dashboard to retry.
- OpenClaw supervisor: on unexpected exit, restart up to 3x with exponential backoff; after that, mark degraded and surface in the health endpoint.

**Observability:**
- `storage/logs/runs/<run_id>.log` — full NDJSON capture per run, rotated.
- Dashboard: new `/health` widget on the dashboard home showing OpenClaw status, LLM reachability, last run, disk space.

**Done when:**
- Kill the server mid-run → restart → the orphaned run appears in "failed" state with a clear error → clicking "Retry" starts a clean one.
- Trigger `job-apply` → modal pops up asking for approval → approve → browser actually submits → approval audit trail is in `agent_run_events`.

---

## 4. Mapping the 11 existing skills

This is the annotation work for phase 4. Draft assignments — adjust during implementation:

| Skill | Plugin | Category | Notes |
|---|---|---|---|
| `job-search` | `jobs` | discovery | Inputs: boards, keywords, max_listings. |
| `job-apply` | `jobs` | action | requires_approval: true. Daily cap from prefs. |
| `job-tracker` | `generic` | reporting | Mostly DB reads, may not need browser. Could run as pure Node service. |
| `resume-tailor` | `generic` (no browser) | action | LLM-only, no Browser Agent needed — run via existing LLM client. |
| `follow-up` | `generic` | action | Browser for sending; LLM for drafting. requires_approval. |
| `contact-finder` | `research` | discovery | LinkedIn navigation. |
| `email-outreach` | `generic` | action | Probably no browser — SMTP or draft-only. |
| `liveness-checker` | `extract` | maintenance | Hit job URLs, check for 404/expired. |
| `portal-scanner` | `extract` | discovery | Workday/custom ATS that have no public API ([portals.ts:191](server/src/routes/portals.ts:191)). |
| `update-docs` | `generic` (no browser) | maintenance | LLM-only. |
| `workflow-runner` | n/a | meta | Stays as orchestrator; schedules other skills. |

Three of these (`resume-tailor`, `email-outreach`, `update-docs`) don't need a browser at all. The registry should express that via a `plugin: null` or `runtime: llm-only` hint so they bypass Browser Agent and run through the existing LLM client in `server/src/services/llm-client.ts`. This keeps simple skills fast.

---

## 5. Rollout order and risk

| Phase | Risk | Why |
|---|---|---|
| 1 | Low | Supervisor is just process management. Dashboard unchanged. |
| 2 | Med | Python/Node boundary. NDJSON patch is the fragile part — land upstream if possible. |
| 3 | Med | First user-visible change. SSE + subprocess cleanup has edge cases; write tests. |
| 4 | Low | Mostly additive. Renaming Skills Doc → Profile is the only breaking UI change; one-release alias handles it. |
| 5 | Med | Approval gates and crash recovery need real-world testing with actual submissions. Keep `dry_run=true` until phase 5 is validated. |

**Hard gate between phases 3 and 5**: do not let `job-apply` run without `dry_run=true` until phase 5 ships. Real applications are non-reversible.

---

## 6. Open questions to resolve before starting

1. **Submodule vs symlink for Browser Agent.** Submodule is cleaner for CI and other devs; symlink is faster for local iteration. Recommendation: symlink in dev, submodule on the release branch.
2. **Should we upstream the `--emit-ndjson` flag** to Browser Agent or carry a patch? Upstream is better long-term; patch gets us unblocked today.
3. **One OpenClaw profile or many?** One keeps it simple. Many (per-skill) isolates logins but makes state management harder. Start with one.
4. **Where does the LLM actually run?** The `llm_endpoint` preference defaults to `http://localhost:11434/v1` (Ollama). Add a doctor check and a "LLM not reachable" banner — the most likely first-time-setup failure.
5. **Screen recording / trace capture?** Browser Agent supports Playwright traces. Valuable for debugging but heavy on disk. Default off; add a per-run toggle in phase 5.

---

## 7. Success criteria

When all phases ship, the following should work end-to-end with no manual intervention beyond initial setup:

1. User opens dashboard, goes to Skills, clicks Run on `job-search` with defaults.
2. Browser opens, LLM-driven agent searches LinkedIn + Indeed, jobs stream into the Jobs page as they're found.
3. User reviews, marks interesting ones, triggers `job-apply` on one of them.
4. Approval modal appears. User confirms. Browser navigates and fills the form.
5. On "Application submitted" the run completes, an `applications` row is created, and the job status flips to `applied`.
6. The whole trace — every click, every LLM reasoning string, every error — is browsable at `/runs/:id`.

No SKILL.md file is edited by hand during normal use. No terminal windows other than `npm run dev`. No separate Browser Agent or OpenClaw process the user has to babysit.
