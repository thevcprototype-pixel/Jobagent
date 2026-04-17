# JobAgent Setup Guide

JobAgent runs natively on **macOS** and **Windows**. This guide has side-by-side
steps for both. Linux works too — follow the Windows commands in a bash shell
wherever they use PowerShell equivalents.

> **Quick health check:** at any point, run `npm run doctor` from the repo
> root. It reports Node version, native-module status, Chrome discovery, and
> LLM reachability in one pass.

---

## 1. Install Node.js (>=20.11)

| Platform | Recommended |
|----------|-------------|
| macOS    | `brew install node` or install [fnm](https://github.com/Schniz/fnm): `brew install fnm && fnm install 22 && fnm use 22` |
| Windows  | [nvm-windows](https://github.com/coreybutler/nvm-windows) or [fnm](https://github.com/Schniz/fnm): `nvm install 22 && nvm use 22` |

Verify:
```
node --version    # v20.11.0 or later (v22 recommended)
npm --version
```

---

## 2. Install build tools (Windows only)

`better-sqlite3` is a native module. On macOS, Xcode Command Line Tools are
usually already present (`xcode-select --install` if not). On Windows, install
**Visual Studio Build Tools** with the "Desktop development with C++" workload:

1. Download: <https://visualstudio.microsoft.com/downloads/> → "Build Tools for Visual Studio"
2. In the installer, select **Desktop development with C++**.
3. Reboot after install.
4. Confirm Python 3.x is on your PATH: `python --version`.

If `npm install` still fails on `better-sqlite3`, Node usually has a prebuilt
binary for your version — make sure your Node major version matches one with
published prebuilds (v20 and v22 are safest).

---

## 3. Install a local LLM

Pick **one** — Ollama or LM Studio.

### Ollama (CLI, cross-platform)

1. Install from <https://ollama.com> (macOS `.pkg`, Windows installer, or `brew install ollama`).
2. Pull a model:
   ```
   ollama pull qwen2.5:7b
   ```
3. Verify:

   **macOS / Linux / WSL**
   ```bash
   curl http://localhost:11434/v1/models
   ```

   **Windows PowerShell**
   ```powershell
   Invoke-WebRequest http://localhost:11434/v1/models
   ```

### LM Studio (GUI)

1. Install from <https://lmstudio.ai>.
2. Download a 7B model (Q4_K_M or Q5_K_M).
3. Start the **Local Server** tab — OpenAI-compatible API on `localhost:1234`.
4. Update `.env`:
   ```
   LLM_ENDPOINT=http://localhost:1234/v1
   ```

---

## 4. Clone & install JobAgent

```
git clone <your-fork-url> jobagent
cd jobagent
npm run setup
```

`npm run setup` uses `npm install --prefix` internally — no `cd` chains — so
it works identically in zsh, bash, cmd, and PowerShell.

Create your environment file:

**macOS / Linux**
```bash
cp .env.example .env
```

**Windows PowerShell**
```powershell
Copy-Item .env.example .env
```

**Windows cmd**
```
copy .env.example .env
```

Edit `.env` and set `LLM_ENDPOINT` / `LLM_MODEL` to match your setup.

---

## 5. Install OpenClaw (optional — for browser automation)

OpenClaw is the browser-automation runtime the skills target. You can explore
the dashboard and test the server without it; it's only required to actually
run job-search/apply workflows.

Follow the OpenClaw install guide for your platform, then point JobAgent at
the gateway via `.env`:

```
OPENCLAW_GATEWAY=ws://127.0.0.1:18789
```

**Chrome path override:** OpenClaw auto-detects Chrome at the OS default path.
If you have Chrome in a non-standard location, set `CHROME_PATH` in `.env`:

```
# macOS
CHROME_PATH=/Applications/Google Chrome.app/Contents/MacOS/Google Chrome

# Windows
CHROME_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe

# Linux
CHROME_PATH=/usr/bin/google-chrome
```

### Browser profile and persisted state

OpenClaw stores cookies, logins, and per-site local state inside a workspace
directory on disk — one folder per browser profile:

```
~/.openclaw/workspace/profiles/<OPENCLAW_PROFILE>/
```

JobAgent pins `OPENCLAW_PROFILE=jobagent` so its logins are isolated from any
other OpenClaw usage on the same machine. **Back this folder up if you rely
on persistent logins** (LinkedIn, Indeed, etc.) — wiping it requires logging
into every site from scratch.

To clear the profile when it gets into a bad state, open the dashboard →
**Preferences → Browser Profile → Clear browser profile**. This hits
`DELETE /api/preferences/system/browser-profile` and removes the directory
above. The next agent run starts from a fresh session.

---

## 6. Run it

```
npm run dev
```

This starts both the server (`http://localhost:3001`) and the dashboard
(`http://localhost:5173`) via `concurrently`. Open the dashboard in your
browser.

To run them separately:
```
npm run dev:server
npm run dev:dashboard
```

---

## 7. Verify your setup

```
npm run doctor
```

You should see green checks for Node version, repo layout, storage
writability, `better-sqlite3`, Chrome discovery, and `.env` presence. The LLM
check will warn if Ollama/LM Studio isn't running — that's fine if you haven't
started it yet.

Once the server is up, the app's own readiness endpoint tells you if you're
actually ready to run a workflow:

```
curl http://localhost:3001/api/health/ready
```

Expect `ready: true`. If not, the `missing` array lists exactly what to fix
(upload a resume, set preferences, start the LLM). `workflow-runner` hits this
same endpoint as a hard gate before every workflow.

---

## Port conflicts

Both ports are configurable via `.env`:

```
SERVER_PORT=3001
DASHBOARD_PORT=5173
```

The server reads both and adjusts its CORS origin list automatically. The Vite
dev server reads the same vars and rewrites its proxy target to match.

If you need to expose the dashboard to another machine on your LAN, add the
origin to `EXTRA_CORS_ORIGINS`:

```
EXTRA_CORS_ORIGINS=http://192.168.1.20:5173
```

---

## Safety gates

Phase 5 introduces runtime safety rails for agent runs. You can configure them
in **Preferences → Safety**:

- **Global dry-run** (`preferences.dry_run`) — when on, every agent run is
  forced into simulation mode. Nothing gets submitted. Defaults to **on** on
  fresh installs; flip off only after you've verified approval gates and are
  ready for the agent to take irreversible action.
- **Daily apply limit** (`preferences.daily_apply_limit`) — a hard cap on
  `job-apply` runs per calendar day. Runs past the cap are refused at spawn
  time and surface in the Runs page with `status_detail=daily_cap_reached`.
- **Approval gates** — skills with `requires_approval: true` in their
  `SKILL.md` frontmatter (e.g. `job-apply`, `follow-up`, `email-outreach`)
  queue with `status_detail=awaiting_approval` and wait for an explicit
  `POST /api/runs/:id/approve` (dashboard "Approve" button) before the Python
  subprocess spawns.
- **CAPTCHA pause/resume** — on a `captcha_detected` event the run worker
  freezes the subprocess with SIGSTOP and surfaces a modal in the Run detail
  page. Solve the challenge in the OpenClaw browser, then click
  "I solved it — continue" which SIGCONTs the process.

Run logs live at `storage/logs/runs/<run_id>.ndjson` and are pruned at server
startup (14-day retention, 500-file cap).

---

## Hardware notes

JobAgent runs a local LLM alongside a browser, Node server, and React
dashboard. Rough budget:

- **16 GB RAM:** Works — close browser tabs you don't need.
  - Chrome + OpenClaw: ~3–4 GB
  - Ollama model loaded: ~2–3 GB (system RAM portion)
  - Node server + dashboard: ~500 MB
- **32 GB RAM:** Comfortable, no juggling required.

GPU for local LLM (optional):
- **8 GB VRAM** (e.g. RTX 4070, M1/M2/M3 Mac unified memory): good for 7B Q4_K_M.
- **12 GB+ VRAM:** can run larger quants or 13B models.
- **No GPU:** CPU fallback works but expect 30–60s per generation vs 2–5s.

---

## Troubleshooting

**`npm install` fails on `better-sqlite3`**
- macOS: run `xcode-select --install`
- Windows: install Visual Studio Build Tools (see step 2)
- Make sure Node major version has published prebuilds (v20 / v22)

**Port already in use**
- Change `SERVER_PORT` or `DASHBOARD_PORT` in `.env` and restart `npm run dev`

**Database locked / SQLITE_BUSY on Windows**
- Antivirus may be scanning `storage/jobs.db-wal` or `-shm`. Add `storage/` to
  your AV exclusions. The server already sets `busy_timeout=5000` to ride out
  transient locks.

**Line ending weirdness after git pull**
- The repo ships a `.gitattributes` that forces LF on checkout. If you cloned
  before it existed, run `git add --renormalize .` once.

**CRLF in a shell script**
- `.gitattributes` pins `.sh` files to LF — but if you edited one in a Windows
  editor that rewrote it, run `dos2unix file.sh` or re-checkout the file.

---

## Customizing for Your Location

JobAgent is region-agnostic. All location-specific behaviour is driven by
`preferences.locations` — set it once in the **Preferences** page and every
skill uses it automatically.

### 1. Set your location preference

In the dashboard → **Preferences**, set **Locations** to your target market:

```
London, UK
New York, NY
Berlin, Germany
Sydney, NSW, Australia
```

Comma-separate multiple regions if you're open to several:

```
Toronto, ON, Austin, TX
```

### 2. Choose the right job boards

The default board list includes two **Canada-only** boards:
- `jobbank` — [Job Bank (Government of Canada)](https://www.jobbank.gc.ca/)
- `eluta` — [eluta.ca](https://www.eluta.ca/)

If you're outside Canada, remove them from your workflow's `target_boards`
list (Workflows page → edit the `daily-hunt` workflow params) and replace with
boards relevant to your region. Common alternatives:

| Region | Boards to add |
|--------|--------------|
| UK | `reed`, `totaljobs`, `cv-library` |
| Australia | `seek`, `jora` |
| Germany | `stepstone`, `xing` |
| USA | `usajobs` (government), `dice` (tech) |

These boards are not yet built into the default skill — see step 3 below.

### 3. Adding a new board to `job-search`

Each board is a short section in `skills/job-search/SKILL.md`. To add one:

1. Open `skills/job-search/SKILL.md`.
2. Copy an existing board section (e.g. the **Indeed** block).
3. Paste it and update:
   - The heading (e.g. `#### Reed`)
   - The `Navigate to` URL
   - The field names ("What" / "Where" — check the actual page)
   - Any board-specific notes (login required, anti-bot level, etc.)
4. Add the board key to the `options` list near the top of the file.
5. Add the board's start URL to the `BOARD_URLS` map in
   `server/src/services/run-worker.ts` so board-scoped runs can navigate
   directly to it.

That's all — no code changes needed beyond step 5.

### 4. Adjust contact-finder and email-outreach

`skills/contact-finder/SKILL.md` uses `preferences.locations` for LinkedIn
filters automatically. If your region has a dominant local professional network
other than LinkedIn (e.g. XING in Germany), add a new step to that skill
following the same pattern as the LinkedIn section.

`skills/email-outreach/SKILL.md` uses generic professional tone by default.
If your region has specific norms (formal salutations, local language, etc.),
add a note under the **Tone guidelines** section in that skill file.
