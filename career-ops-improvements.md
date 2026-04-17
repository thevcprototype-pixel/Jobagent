# Career-Ops Improvements — Phased Implementation Plan

Improvements inspired by [santifer/career-ops](https://github.com/santifer/career-ops), mapped to our existing JobAgent architecture.

---

## Phase 1: Job Quality Scoring

**Goal:** Stop wasting applications on bad-fit jobs. Score every discovered job before applying.

### 1A. Database — Add scoring columns to `jobs` table

```sql
ALTER TABLE jobs ADD COLUMN fit_score REAL;           -- 1.0 to 5.0
ALTER TABLE jobs ADD COLUMN score_breakdown TEXT;      -- JSON: { skill_match, seniority_fit, location_fit, salary_fit, legitimacy, overall }
ALTER TABLE jobs ADD COLUMN scored_at TEXT;
```

No new tables. `score_breakdown` stores the 6-dimension JSON so we don't need a separate scores table.

### 1B. Server — Scoring endpoint

New file: `server/src/routes/scoring.ts`

| Endpoint | Purpose |
|----------|---------|
| `POST /api/jobs/:id/score` | Score a single job against active resume + preferences |
| `POST /api/jobs/score-batch` | Score multiple jobs (accepts `{ job_ids: string[] }`) |

Scoring logic lives in new service: `server/src/services/job-scorer.ts`

**Six scoring dimensions (each 1-5):**

| Dimension | What it checks | Data source |
|-----------|---------------|-------------|
| `skill_match` | JD required skills vs resume `raw_text` + `skills` | `resumes.raw_text`, `jobs.description` |
| `seniority_fit` | JD seniority signals vs resume experience level | `jobs.description`, `resumes.raw_text` |
| `location_fit` | Job location vs `preferences.locations` + remote policy | `jobs.location`, `preferences.locations`, `preferences.remote_preference` |
| `salary_fit` | Posted salary vs `preferences.salary_min` | `jobs.salary`, `preferences.salary_min` |
| `legitimacy` | Posting age, description quality, red flags | `jobs.posted_at`, `jobs.description` |
| `overall` | Weighted average (skill 35%, seniority 25%, location 15%, salary 15%, legitimacy 10%) | Computed |

Uses `llm-client.ts` for skill_match and seniority_fit (needs text analysis). Location, salary, legitimacy can be rule-based.

**Thresholds (stored in preferences):**
- `score_auto_skip`: 2.5 (below this = auto-mark as `skipped`)
- `score_min_apply`: 3.5 (won't apply below this)
- `score_priority_apply`: 4.5 (apply immediately)

### 1C. Dashboard — Score display

**JobsPage.tsx changes:**
- Add `Score` column to jobs table (show `fit_score` as colored badge: red <3, yellow 3-4, green 4+)
- Add "Score" button in actions column (calls `POST /api/jobs/:id/score`)
- Add "Score All New" bulk action in header
- Clicking score badge expands to show `score_breakdown` radar/bar chart
- Add sort-by-score option to existing sort

**DashboardPage.tsx changes:**
- Add stat card: "Avg Score" showing mean fit_score of applied jobs
- Add "Top Matches" section: top 5 unscored/high-scored new jobs

### 1D. Skill — Update `job-search` and `workflow-runner`

**job-search/SKILL.md:**
- After saving jobs, call `POST /api/jobs/score-batch` with new job IDs
- Auto-skip jobs below `score_auto_skip` threshold

**workflow-runner/SKILL.md:**
- `daily-hunt` workflow: add scoring step between search and tailor
- Only tailor/apply jobs above `score_min_apply`
- Prioritize `score_priority_apply` jobs first
- Update `min_match_score` config to use `fit_score` instead of resume match_score alone

### 1E. API Client — Types

Add to `dashboard/src/api/client.ts`:
```typescript
interface ScoreBreakdown {
  skill_match: number;
  seniority_fit: number;
  location_fit: number;
  salary_fit: number;
  legitimacy: number;
  overall: number;
}

// Extend Job interface:
fit_score?: number;
score_breakdown?: ScoreBreakdown;
scored_at?: string;
```

---

## Phase 2: Ghost Job Detection & Liveness Checking

**Goal:** Filter out dead listings, reposted roles, and ghost jobs before applying.

### 2A. Database — Add liveness columns to `jobs` table

```sql
ALTER TABLE jobs ADD COLUMN is_live TEXT DEFAULT 'unknown';  -- 'active', 'expired', 'suspicious', 'unknown'
ALTER TABLE jobs ADD COLUMN liveness_checked_at TEXT;
ALTER TABLE jobs ADD COLUMN ghost_signals TEXT;               -- JSON array of detected red flags
```

### 2B. New Skill — `skills/liveness-checker/SKILL.md`

Browser automation skill (no LLM needed) that:

1. Navigates to `jobs.url`
2. Checks for:
   - Apply button presence and clickability
   - "This position has been filled" / "no longer accepting" text
   - Redirect to generic careers page (not the specific listing)
   - 404 or error pages
3. Ghost job signals (saved to `ghost_signals` JSON):
   - Posting older than 60 days (`posted_at` vs now)
   - Same role reposted multiple times by same company (query `jobs` table)
   - Company had recent layoffs (web search signal)
   - Vague JD with no specific tech stack or requirements
   - No salary range + "competitive compensation" language
4. Updates `is_live` and `ghost_signals` via `PATCH /api/jobs/:id`

### 2C. Server — Liveness endpoint

Add to existing `server/src/routes/jobs.ts`:

| Endpoint | Purpose |
|----------|---------|
| `PATCH /api/jobs/:id` | Already exists — just needs to accept `is_live`, `liveness_checked_at`, `ghost_signals` fields |
| `GET /api/jobs?is_live=active` | Add `is_live` filter to existing query |
| `GET /api/jobs/stats/summary` | Include `is_live` breakdown in response |

### 2D. Dashboard — Liveness indicators

**JobsPage.tsx:**
- Add liveness icon next to job title (green dot = active, red = expired, yellow = suspicious, gray = unknown)
- Add "Check Liveness" button in actions
- Filter dropdown: add "Active Only" / "Hide Expired" options
- Expandable row: show `ghost_signals` as warning list

### 2E. Integration with Phase 1

- Liveness score feeds into `legitimacy` dimension of job scoring
- `is_live = 'expired'` → auto-skip, don't waste a score calculation
- `ghost_signals.length > 2` → cap legitimacy score at 2.0

---

## Phase 3: ATS-Safe Resume Generation

**Goal:** Ensure tailored resumes don't get silently rejected by ATS parsers.

### 3A. Server — ATS normalization service

New file: `server/src/services/ats-normalizer.ts`

```typescript
function normalizeForATS(text: string): string {
  // Smart quotes → straight quotes
  // Em/en dashes → hyphens
  // Ellipsis character → three dots
  // Zero-width spaces/joiners → removed
  // Non-breaking spaces → regular spaces
  // Ligatures (ﬁ, ﬂ) → expanded (fi, fl)
  // Fancy bullets (•, ▪, ▸) → standard dash
  // Curly apostrophes → straight
}
```

### 3B. Skill — Update `resume-tailor/SKILL.md`

Add to tailoring instructions:
- After generating tailored content, call normalization endpoint
- Extract top 15-20 keywords from JD
- Ensure keywords appear naturally in resume text (ethical injection — rephrase existing experience using JD vocabulary, never invent)
- Add "Keywords Matched" count to match_score calculation

### 3C. Server — Keyword extraction endpoint

Add to `server/src/services/job-scorer.ts` (reuse for scoring too):

| Endpoint | Purpose |
|----------|---------|
| `POST /api/jobs/:id/keywords` | Extract ranked keywords from job description |

Returns `{ keywords: string[], matched: string[], missing: string[] }` compared against active resume.

### 3D. Banned Phrases List

New preference key: `banned_phrases`

Default value (comma-separated):
```
passionate about, proven track record, leveraged, synergy, think outside the box,
go-getter, self-starter, hit the ground running, wear many hats, fast-paced environment,
detail-oriented (when used generically), results-driven
```

`resume-tailor` and `email-outreach` skills check generated content against this list and rephrase.

---

## Phase 4: Smart Follow-Up Cadence

**Goal:** Replace flat 5-day follow-up with context-aware urgency scoring.

### 4A. Database — Extend applications table

```sql
ALTER TABLE applications ADD COLUMN urgency TEXT DEFAULT 'normal';  -- 'low', 'normal', 'high', 'overdue'
ALTER TABLE applications ADD COLUMN stage_changed_at TEXT;
```

### 4B. Server — Urgency computation

Add to `server/src/services/follow-up-engine.ts`:

| Application status | Follow-up window | Urgency logic |
|-------------------|-----------------|---------------|
| `applied` | 7 business days | normal at 5d, high at 7d, overdue at 10d |
| `follow_up_sent` | 5 business days | normal at 3d, high at 5d, overdue at 7d |
| `interviewing` | 1 business day after interview | high immediately, overdue at 2d |

Urgency endpoint:
| Endpoint | Purpose |
|----------|---------|
| `GET /api/applications/urgency` | Returns applications sorted by urgency (overdue first) |
| `GET /api/applications/stats/summary` | Extend to include `{ overdue: count, due_today: count }` |

### 4C. Dashboard — Urgency indicators

**ApplicationsPage.tsx:**
- Add urgency badge next to follow-up date (red pulse = overdue, orange = high, gray = normal)
- Add "Overdue" tab to status tabs
- Sort overdue items to top of list

**DashboardPage.tsx:**
- Add "Overdue Follow-ups" stat card with count and red coloring when > 0
- Add "Due Today" action prompt

### 4D. Skill — Update `follow-up/SKILL.md`

- Fetch from `/api/applications/urgency` instead of flat filter
- Prioritize overdue applications first
- Adjust tone by urgency:
  - `normal`: standard polite check-in
  - `high`: slightly more direct, reference specific timeline
  - `overdue`: respectful but clear ask for status update
- After interview stage: follow-up is a thank-you note, not a status check

---

## Phase 5: Rejection Pattern Analysis

**Goal:** Learn from rejections to refine job search strategy over time.

### 5A. Database — Add outcome tracking

```sql
ALTER TABLE applications ADD COLUMN rejection_reason TEXT;   -- user-entered or auto-detected
ALTER TABLE applications ADD COLUMN days_to_response INTEGER; -- computed on status change
ALTER TABLE jobs ADD COLUMN archetype TEXT;                    -- role classification
```

**Role archetypes** (stored in `jobs.archetype`):
- `backend` — Backend/API/infrastructure roles
- `frontend` — Frontend/UI roles
- `fullstack` — Full-stack roles
- `devops` — DevOps/SRE/platform roles
- `data` — Data engineering/science roles
- `mobile` — Mobile development roles
- `management` — Engineering management/lead roles
- `other` — Everything else

Auto-classified during scoring (Phase 1) based on JD keywords.

### 5B. Server — Analytics endpoint

New file: `server/src/routes/analytics.ts`

| Endpoint | Purpose |
|----------|---------|
| `GET /api/analytics/funnel` | Conversion rates: discovered → applied → interviewing → offered |
| `GET /api/analytics/patterns` | Rejection patterns by archetype, company size, source, location |
| `GET /api/analytics/recommendations` | Strategy suggestions based on data |

**Funnel response:**
```json
{
  "discovered": 150,
  "applied": 45,
  "interviewing": 12,
  "offered": 3,
  "conversion_rates": {
    "apply_rate": 0.30,
    "interview_rate": 0.27,
    "offer_rate": 0.25
  }
}
```

**Patterns response:**
```json
{
  "by_archetype": {
    "backend": { "applied": 20, "interviewed": 8, "offered": 2, "avg_score": 4.1 },
    "frontend": { "applied": 10, "interviewed": 1, "offered": 0, "avg_score": 3.2 }
  },
  "by_source": { ... },
  "top_rejection_reasons": [ "seniority mismatch", "location", "stack mismatch" ],
  "recommendations": [
    "Your interview rate for backend roles (40%) is 3x higher than frontend (10%). Consider focusing on backend.",
    "Jobs from LinkedIn have 0% interview rate vs 35% from direct applications. Prioritize company career pages."
  ]
}
```

### 5C. Dashboard — Analytics page

New file: `dashboard/src/pages/AnalyticsPage.tsx`

- Conversion funnel visualization (horizontal bar chart)
- Performance by archetype (table with color-coded rates)
- Performance by source (table)
- Top rejection reasons (ranked list)
- AI-generated recommendations (from `/api/analytics/recommendations`)
- Time range filter (last 30/60/90 days, all time)

Add "Analytics" to Sidebar navigation.

### 5D. Skill — Update `job-tracker/SKILL.md`

- When user reports rejection, prompt for reason (optional)
- Compute `days_to_response` on every status change
- Weekly report includes pattern insights from `/api/analytics/patterns`
- Recommendations section in reports pulls from analytics

---

## Phase 6: Session Onboarding & Data Safety

**Goal:** Prevent errors from missing setup, protect user data from agent overwrites.

### 6A. Server — Readiness check endpoint

Add to `server/src/routes/preferences.ts`:

| Endpoint | Purpose |
|----------|---------|
| `GET /api/health/ready` | Returns checklist of prerequisites |

Response:
```json
{
  "ready": false,
  "checks": {
    "resume_uploaded": false,
    "job_titles_set": true,
    "locations_set": true,
    "llm_reachable": false
  },
  "missing": ["Upload a resume", "LLM endpoint not responding"]
}
```

### 6B. Dashboard — Setup banner

**DashboardPage.tsx:**
- If `/api/health/ready` returns `ready: false`, show yellow banner at top listing missing items with links to relevant pages
- Banner dismissible per-session but returns if checks still failing

### 6C. Skill — Update `workflow-runner/SKILL.md`

Before any workflow:
1. Call `GET /api/health/ready`
2. If not ready, list missing items and stop
3. Don't proceed with partial setup

### 6D. Data contract

New file: `DATA_CONTRACT.md` at project root

Defines:
- **User-owned files** (never auto-modified): uploaded resumes in `storage/resumes/`, user preferences, application notes
- **System-managed files** (safe to auto-update): CLAUDE.md, README.md, SKILL.md files, server code, dashboard code
- **Shared data** (append-only by agent): jobs table, applications table, contacts table

Skills must respect this contract — particularly `workflow-runner` and `job-apply` which modify application data.

---

## Phase 7: Portal Scanner with ATS API Integration

**Goal:** Direct API access to company career portals for faster, more reliable job discovery.

### 7A. New Skill — `skills/portal-scanner/SKILL.md`

Three-level discovery approach:

| Level | Method | When to use |
|-------|--------|-------------|
| 1 | Direct browser automation of career pages | Always (primary) |
| 2 | ATS API calls (Greenhouse, Ashby, Lever, BambooHR, Workday) | When company uses known ATS |
| 3 | Web search fallback | When Level 1+2 miss results |

**ATS API patterns (no auth needed for public job listings):**

| ATS | API pattern |
|-----|-------------|
| Greenhouse | `https://boards-api.greenhouse.io/v1/boards/{company}/jobs` |
| Lever | `https://api.lever.co/v0/postings/{company}` |
| Ashby | `https://api.ashbyhq.com/posting-api/job-board/{company}` |
| BambooHR | `https://{company}.bamboohr.com/careers/list` |
| Workday | Requires browser automation (no public API) |

### 7B. Database — Company portals table

```sql
CREATE TABLE portals (
  id TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  career_url TEXT,
  ats_type TEXT,           -- 'greenhouse', 'lever', 'ashby', 'bamboohr', 'workday', 'custom'
  ats_slug TEXT,           -- company slug for API calls
  last_scanned_at TEXT,
  job_count INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1
);
```

### 7C. Server — Portal management endpoints

New file: `server/src/routes/portals.ts`

| Endpoint | Purpose |
|----------|---------|
| `GET /api/portals` | List configured portals |
| `POST /api/portals` | Add company portal (auto-detect ATS type from URL) |
| `PATCH /api/portals/:id` | Update portal config |
| `DELETE /api/portals/:id` | Remove portal |

### 7D. Dashboard — Portals page

New file: `dashboard/src/pages/PortalsPage.tsx`

- Add/remove target companies
- Show ATS type (auto-detected), last scan date, job count
- "Scan Now" button per company
- "Scan All" bulk action
- Add "Portals" to Sidebar navigation

### 7E. Integration

- `workflow-runner` `daily-hunt` can optionally run portal scan before board search
- Portal results feed into same `jobs` table with `source = 'portal:{company}'`
- Deduplication against existing jobs by URL

---

## Implementation Order & Dependencies

```
Phase 1 (Scoring)          ← Start here. Foundation for everything else.
  ↓
Phase 2 (Liveness)         ← Feeds into Phase 1 legitimacy scoring
  ↓
Phase 3 (ATS Resume)       ← Uses Phase 1 keyword extraction
  ↓
Phase 4 (Follow-up)        ← Independent, can start after Phase 1
  ↓
Phase 5 (Analytics)        ← Needs Phase 1 scores + enough data accumulated
  ↓
Phase 6 (Onboarding)       ← Independent, can be done anytime
  ↓
Phase 7 (Portal Scanner)   ← Independent, can be done anytime
```

Phases 4, 6, and 7 have no dependencies on other phases and can be built in parallel with anything.

---

## Estimated Scope Per Phase

| Phase | New files | Modified files | DB changes |
|-------|-----------|---------------|------------|
| 1. Scoring | 2 (route + service) | 6 (db, client, JobsPage, DashboardPage, 2 skills) | 3 columns on jobs |
| 2. Liveness | 1 (skill) | 4 (db, route, client, JobsPage) | 3 columns on jobs |
| 3. ATS Resume | 1 (service) | 3 (skill, client, route) | 0 |
| 4. Follow-up | 1 (service) | 4 (db, skill, ApplicationsPage, DashboardPage) | 2 columns on applications |
| 5. Analytics | 2 (route + page) | 4 (db, Sidebar, client, skill) | 3 columns on jobs+applications |
| 6. Onboarding | 1 (DATA_CONTRACT.md) | 3 (route, DashboardPage, skill) | 0 |
| 7. Portal Scanner | 3 (skill + route + page) | 3 (db, Sidebar, client) | 1 new table |
