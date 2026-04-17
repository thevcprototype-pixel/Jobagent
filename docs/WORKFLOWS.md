# JobAgent Workflows

This document describes each workflow the agent can run, what it does step by step, and how to customize it.

All workflows start with a **readiness gate**: `workflow-runner` calls `GET /api/health/ready` and refuses to proceed if a resume is missing, preferences are unset, or the LLM endpoint is unreachable.

---

## Daily Hunt (`daily-hunt`)

The primary workflow for finding and applying to jobs.

**What it does:**

1. Reads your preferences (target roles, skills, salary range, location preferences, score thresholds).
2. **Portal scan first** — if any portals are configured via the Portals page, `portal-scanner` hits them directly (Greenhouse, Lever, Ashby, BambooHR) before touching the boards.
3. Searches configured job boards (LinkedIn, Indeed, Glassdoor, Simplify, Wellfound, and optionally eluta.ca / Job Bank) for matching positions.
4. Filters results by:
   - Location: matches `preferences.locations` or remote-friendly positions
   - Keywords: matches against your skills and target roles
   - Excluded companies: skips any companies on your blocklist
   - Recency: prioritizes postings from the last 24-48 hours
5. **Scores** every new job via `POST /api/jobs/score-batch` across 6 dimensions (skill match, seniority, location, salary, legitimacy, overall).
6. **Auto-skips** anything below `score_auto_skip` (default 2.5) and only queues jobs above `score_min_apply` (default 3.5). Jobs above `score_priority_apply` (default 4.5) go first.
7. Runs `liveness-checker` on the queue to drop expired or ghost listings before wasting a tailor cycle.
8. Presents top candidates to you for approval (sorted by `fit_score` descending).
9. For each approved match:
   - Tailors your resume with `resume-tailor` (keyword injection, ATS normalization, no fabrication)
   - Navigates to the application page
   - Fills out application fields with `job-apply`
   - Attaches the tailored resume
   - Submits the application
10. Records every application in the job tracker with status, date, company, and role.
11. Stops when the daily apply limit is reached (configurable, default: **15** per day).

**Trigger:** Run from the Workflows page or invoke `workflow-runner` with `daily-hunt` as the workflow name.

---

## Follow-up Round (`follow-up-round`)

Manages follow-ups for applications that have not received a response, prioritized by urgency.

**What it does:**

1. Queries `GET /api/applications/urgency` — applications are auto-bucketed into `normal`, `high`, or `overdue` based on the stage-specific window:
   - `applied`: normal at 5d, high at 7d, overdue at 10d
   - `follow_up_sent`: normal at 3d, high at 5d, overdue at 7d
   - `interviewing`: high immediately, overdue 2d after the interview
2. For each eligible application, starting with overdue:
   - Checks the maximum follow-up count (default: 2).
   - Drafts a message whose tone matches the urgency bucket (polite check-in → clear status ask).
   - Sends via the appropriate channel:
     - Email (if the recruiter's email is on file)
     - LinkedIn message (if connected on LinkedIn)
   - Updates the tracker with the new follow-up count and date.
3. Skips applications that already received a response (interview scheduled, rejected, etc.).
4. Post-interview follow-ups are framed as thank-you notes rather than status checks.

**Trigger:** Run from the Workflows page or invoke `workflow-runner` with `follow-up-round`.

---

## Research Company (`research-company`)

Deep-dives into a specific company to find contacts and prepare outreach.

**What it does:**

1. Takes a company name as input.
2. Searches LinkedIn for hiring managers and recruiters at that company, filtered by:
   - Job titles: Recruiter, Talent Acquisition, Hiring Manager, Engineering Manager, etc.
   - Location: from `preferences.locations`
3. Cross-references contacts using Apollo (if available) for email addresses.
4. Saves all discovered contacts to the database with:
   - Name, title, LinkedIn profile URL
   - Email address (if found)
   - Company and department
5. Drafts personalized outreach emails for each contact, referencing:
   - The specific role you are interested in
   - Relevant overlap between your experience and the company's work
   - A professional but warm tone

**Trigger:** Run from the Workflows page with a company name, or invoke `workflow-runner` with `research-company [Company Name]`.

---

## Full Pipeline (`full-pipeline`)

Combines all workflows into a single end-to-end run.

**Sequence:**

1. **Portal scan** -- `portal-scanner` hits configured ATS endpoints first (fast and cheap).
2. **Job search** -- board scrape across LinkedIn, Indeed, Glassdoor, Simplify, Wellfound (+ eluta/Job Bank if targeting Canada).
3. **Score + liveness** -- batch score new jobs, drop expired/ghost listings.
4. **Tailor + apply** -- highest `fit_score` first, up to the daily apply limit.
5. **Tracker update** -- record every attempt, success, and skip.
6. **Follow-up round** -- query urgency endpoint, send any due follow-ups.
7. **Daily report** -- summary pushed to the Dashboard and Analytics pages.

**Best used as:** A scheduled weekly task (e.g., Monday and Thursday mornings). The agent runs the full pipeline unattended and you review results in the dashboard afterward.

**Trigger:** Run from the Workflows page or invoke `workflow-runner` with `full-pipeline`.

---

## Custom Workflows

You can create your own workflows by modifying the workflow-runner skill.

### Editing the Workflow Runner

The workflow-runner skill lives at `skills/workflow-runner/SKILL.md`. It defines the sequence of steps and which skills to invoke for each workflow.

To add a custom workflow:

1. Open `skills/workflow-runner/SKILL.md`.
2. Add a new section defining your workflow name and steps. For example:
   ```markdown
   ## Passive Search
   1. Run job-search with passive=true (only bookmarks, no applications)
   2. Run research-company for any new companies found
   3. Update tracker with "watching" status
   ```
3. Copy the updated file to your OpenClaw workspace:
   ```bash
   cp skills/workflow-runner/SKILL.md ~/.openclaw/workspace/skills/workflow-runner/SKILL.md
   ```
4. The workflow-runner will now recognize "passive search" as a valid workflow.

### Scheduling with Cron

To run workflows on a schedule, set up a cron job that triggers the agent via the API.

**Linux/WSL example** (run daily hunt every weekday at 9 AM):
```cron
0 9 * * 1-5 curl -X POST http://localhost:3001/api/workflows/run -H "Content-Type: application/json" -d '{"workflow": "daily-hunt"}'
```

**Windows Task Scheduler:**
1. Open Task Scheduler.
2. Create a new task with a trigger (e.g., daily at 9:00 AM).
3. Set the action to run:
   ```
   powershell -Command "Invoke-RestMethod -Method Post -Uri http://localhost:3001/api/workflows/run -ContentType 'application/json' -Body '{\"workflow\": \"daily-hunt\"}'"
   ```

> **Tip:** Make sure Ollama (or LM Studio) and the JobAgent server are running before the scheduled time.
