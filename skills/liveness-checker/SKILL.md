---
name: liveness-checker
title: Liveness Checker
description: Verify whether a saved job posting is still active, expired, or a suspected ghost job
category: discovery
plugin: extract
estimated_runtime_min: 4
inputs:
  - key: job_ids
    label: Job IDs (comma-separated)
    type: string
    placeholder: leave empty to scan stale jobs in batch
  - key: max_age_days
    label: Re-check if older than (days)
    type: number
    default: 7
  - key: limit
    label: Max jobs to check
    type: number
    default: 25
outputs:
  - jobs
safety:
  - Read-only HEAD/GET — never submits forms or creates accounts
  - Mark suspicious rather than auto-deleting; user decides
---

## When to use

- A workflow triggers liveness verification before applying (e.g., `daily-hunt`, `full-pipeline`)
- The user asks to "check if these jobs are still open" or "filter out dead listings"
- A job is older than 30 days and hasn't been verified recently
- After scoring, before spending effort tailoring a resume for a specific listing

## When NOT to use

- The job was just discovered moments ago (fresh results from `job-search`)
- The user only wants to score jobs, not verify them (use scoring endpoint)
- The listing has already been applied to (status = `applied`)

## Instructions

### Step 1: Load candidate jobs

Fetch jobs that need liveness verification:

```
web-fetch GET http://localhost:3001/api/jobs?is_live=unknown
```

Or target a specific status bucket:

```
web-fetch GET http://localhost:3001/api/jobs?status=saved&is_live=unknown
```

Skip any job where `liveness_checked_at` is within the last 24 hours to avoid wasted browser traffic.

### Step 2: For each job, visit the URL

Use the `browser` tool to navigate to `job.url`. Respect rate limits: wait 2-3 seconds between page loads.

For each page, check the signals in priority order:

#### Expired signals (strongest)

- HTTP 404 or error page
- Redirected to a generic careers landing page (URL changed to `/careers`, `/jobs`, etc., and the original posting is gone)
- Visible text matching any of:
  - "This position has been filled"
  - "No longer accepting applications"
  - "This job is no longer available"
  - "Position closed"
  - "Job posting expired"
- No apply button or apply button is disabled/greyed out

If any expired signal is present → `is_live = "expired"`.

#### Suspicious signals (weaker — indicate a possible ghost job)

Inspect the listing and accumulate signals into `ghost_signals` array:

- `posting_older_60d` — `posted_at` is more than 60 days old
- `no_salary_competitive_language` — no salary range and JD uses "competitive compensation" phrasing
- `vague_requirements` — long JD (>200 chars) with no specific tech stack, years of experience, or degree requirement
- `repeat_posting` — the same company+title appears multiple times in the database (check via `GET /api/jobs?search=<title>`)
- `recent_layoffs` — company had publicly reported layoffs in the last 90 days (optional: use web search)
- `thin_description` — description length under 100 characters
- `generic_apply_link` — the apply button leads to a generic form rather than a role-specific flow

If 2 or more suspicious signals are present → `is_live = "suspicious"`.
If only 1 signal is present → still `is_live = "active"` but record the signal.

#### Active signals

- Apply button is present, clickable, and leads to a specific application form
- Description has specific requirements and responsibilities
- Page is still at the original URL

### Step 3: Update the job record

Persist the result:

```
web-fetch PATCH http://localhost:3001/api/jobs/:id
Content-Type: application/json

{
  "is_live": "active",
  "liveness_checked_at": "2026-04-15T14:00:00Z",
  "ghost_signals": "[\"posting_older_60d\"]"
}
```

`ghost_signals` must be a JSON-stringified array. Use `[]` (as a string) if no signals.

### Step 4: Rule-based inference fallback

If the browser is unavailable or the URL is behind a login wall, fall back to rule-based inference using stored job data:

```
web-fetch POST http://localhost:3001/api/jobs/:id/liveness
```

This runs the server-side `inferLiveness` logic (checks age, description thinness, red flags, repost frequency) without hitting the page. Use this for batch mode when verifying dozens of jobs quickly:

```
web-fetch POST http://localhost:3001/api/jobs/liveness-batch
Content-Type: application/json

{ "job_ids": ["id1", "id2", "id3"] }
```

### Step 5: Report summary

Produce a short report:
- Total checked
- `active`: N
- `expired`: N (auto-moved to `skipped` status)
- `suspicious`: N (flagged for user review)
- Top 3 ghost signal reasons by frequency

## API Endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | /api/jobs?is_live=unknown | List jobs that need verification |
| PATCH | /api/jobs/:id | Update liveness fields after browser check |
| POST | /api/jobs/:id/liveness | Run rule-based inference for a single job |
| POST | /api/jobs/liveness-batch | Batch rule-based inference |

## Safety

- Never apply during liveness checks — this skill is read-only at the job board level
- Rate limit: wait 2-3 seconds between navigations on any one domain
- Stop if CAPTCHA appears; fall back to rule-based inference for remaining jobs
- Do not log into any site to bypass login walls; skip and mark as `unknown`
- Expired jobs are auto-skipped (status → `skipped`); do not re-queue them
- Suspicious jobs are NOT auto-skipped — surface them for user decision
- Liveness feeds into the `legitimacy` dimension of job scoring; a fresh check improves score accuracy
