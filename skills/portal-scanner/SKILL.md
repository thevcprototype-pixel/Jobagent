---
name: portal-scanner
title: Portal Scanner
description: Scan company career portals directly for open roles using ATS APIs, browser automation, or web search fallback
category: discovery
plugin: extract
estimated_runtime_min: 5
inputs:
  - key: portal_id
    label: Portal ID
    type: string
    placeholder: optional — leave empty to scan all active portals
  - key: only_new
    label: Only surface new postings
    type: boolean
    default: true
outputs:
  - jobs
  - portals
safety:
  - Prefer official ATS APIs over scraping where available
  - Rate-limit page navigations (2-3s between requests)
  - Skip portals flagged inactive
---

## When to use

- The user asks to "scan company portals", "check target companies", or "hit the career pages directly"
- A workflow wants to discover jobs at specific companies before running generic board search
- The user says "check if $COMPANY is hiring" or "what's new at $COMPANY"
- `daily-hunt` runs and the user has configured target companies via the Portals page

## When NOT to use

- The user wants a broad, multi-board search across unknown companies (use `job-search` instead)
- No portals are configured (check `GET /api/portals` first — if empty, prompt the user to add some)
- The user just wants to score or tailor existing jobs (use `job-scorer` / `resume-tailor`)

## Three-level discovery approach

Use the cheapest reliable method first, escalate only when necessary.

| Level | Method | When to use | Typical time |
|-------|--------|-------------|--------------|
| 1 | ATS API call | Portal has known `ats_type` with public API | <1s per company |
| 2 | Browser automation of career page | Workday, custom sites, API failed | 10-30s per company |
| 3 | Web search fallback | Levels 1+2 returned nothing, or career page hidden | 5-15s per company |

## Instructions

### Step 1: Load configured portals

```
web-fetch GET http://localhost:3001/api/portals
```

Filter to `is_active = 1`. If none, stop and tell the user:
```
No portals configured. Add companies on the Portals page in the dashboard.
```

### Step 2: For each portal, try Level 1 (ATS API)

If the portal has `ats_type` and `ats_slug` set to one of `greenhouse`, `lever`, `ashby`, or `bamboohr`, delegate the scan to the server:

```
web-fetch POST http://localhost:3001/api/portals/:id/scan
```

This hits the public ATS API, normalizes results, and upserts jobs into the `jobs` table with `source = "portal:{company}"`. No browser needed. Fast and reliable.

**Response:**
```json
{
  "scanned": 42,
  "new_jobs": 5,
  "updated_jobs": 37,
  "errors": []
}
```

If the server returns a non-empty `errors` array, fall through to Level 2 for that portal.

### Step 3: Level 2 — browser automation fallback

Use Level 2 when:
- `ats_type = "workday"` (no public API, tenants are locked behind auth-protected boards)
- `ats_type = "custom"` (the server has no scraper)
- Level 1 returned an error

Use the `browser` tool to navigate to `career_url`. Wait 2-3 seconds between page loads. For each listing:

1. Extract title, location, URL, and description
2. Post it to `POST /api/jobs` (URL-based upsert prevents duplicates)
3. Set `source = "portal:{company}"` so analytics can attribute discoveries

Common selectors by ATS:
- **Workday**: `[data-automation-id="jobTitle"]`, pagination via `[data-automation-id="pagination"]`
- **Custom**: fall back to the largest repeating list-item pattern on the page

If the page requires login, **stop** — do not attempt to sign in. Mark the portal's last_scan_status as error with a "login required" message via `PATCH /api/portals/:id`.

### Step 4: Level 3 — web search fallback

Only if Level 1 and Level 2 both returned zero new jobs, use web search:

```
search: "{company}" careers site:lever.co OR site:greenhouse.io OR site:ashbyhq.com
search: "{company}" "we're hiring" 2026
```

Goal: discover whether the company uses a different ATS slug than what's configured, or whether they post on an unexpected board. Feed any results into `POST /api/jobs` the same way.

If this step finds a better `ats_type`/`ats_slug`, update the portal:

```
web-fetch PATCH http://localhost:3001/api/portals/:id
Content-Type: application/json

{ "ats_type": "greenhouse", "ats_slug": "newslug" }
```

### Step 5: Deduplication

All three levels write through `POST /api/jobs`, which upserts on URL. No extra work is needed — duplicates are silently merged.

### Step 6: Score and filter

After scanning, batch-score the new jobs so `daily-hunt` can pick them up with a fit score:

```
web-fetch POST http://localhost:3001/api/jobs/score-batch
Content-Type: application/json

{ "job_ids": ["id1", "id2", "..."] }
```

### Step 7: Report

Produce a short summary:

```
Portal scan complete
====================
Portals scanned:       6/6
  ✓ Shopify (greenhouse):  3 new
  ✓ 1Password (lever):     1 new
  ✓ Clio (ashby):          0 new
  ! Cohere (workday):      browser fallback — 2 new
  ✗ CompanyX (custom):     login wall, skipped
  ✓ Hootsuite (bamboohr):  4 new

Total new jobs:        10
Total updated:         87
Duration:              ~45s
```

## API Endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET    | /api/portals | List configured portals |
| POST   | /api/portals | Add a portal (auto-detects ATS from URL) |
| PATCH  | /api/portals/:id | Update portal config |
| DELETE | /api/portals/:id | Remove portal |
| POST   | /api/portals/detect | Preview ATS detection for a URL |
| POST   | /api/portals/:id/scan | Level-1 ATS API scan for one portal |
| POST   | /api/portals/scan-all | Scan every active portal (Level 1 only) |
| POST   | /api/jobs | Upsert jobs from Level 2/3 browser/search results |
| POST   | /api/jobs/score-batch | Score newly discovered jobs |

## Safety

- Never log into a company career page — bypass walls only via public APIs or public-facing search
- Rate limit: 2-3 seconds between browser navigations on any one domain
- Do not scrape company portals more than once per 4 hours (check `last_scanned_at`)
- On CAPTCHA, abort the portal and record the failure — do not attempt bypass
- `POST /api/portals/scan-all` is expensive — only run on user request or during `daily-hunt`, never on auto-reload
- If an ATS API returns a 401/403, the slug is wrong — surface this for user correction, don't retry
- Never create an account, submit forms, or "Apply" on behalf of the user from this skill — discovery only
