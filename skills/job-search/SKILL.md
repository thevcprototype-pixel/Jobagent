---
name: job-search
title: Job Search
description: Search multiple job boards for positions matching the user's profile and preferences
category: discovery
plugin: jobs
estimated_runtime_min: 6
inputs:
  - key: target_role
    label: Target role override
    type: string
    placeholder: leave empty to use preferences
  - key: location
    label: Location override
    type: string
    placeholder: e.g. Toronto, ON
  - key: boards
    label: Boards
    type: select
    options: [all, linkedin, indeed, eluta, jobbank]
    default: all
  - key: board
    label: Single board (set by parallel workflow runner; overrides `boards`)
    type: string
    placeholder: jobbank | indeed | linkedin | eluta | simplify | wellfound | glassdoor
  - key: max_results
    label: Max results
    type: number
    default: 50
outputs:
  - jobs
safety:
  - Rate-limit page navigations (2-3s between requests)
  - Pause on captcha — never solve programmatically
  - Never create accounts on behalf of the user
---

## When to use

- The user asks to search for jobs, find openings, or look for new positions
- A workflow triggers a job search step (e.g., daily-hunt)
- The user wants to refresh their job pipeline with new listings
- The user names a specific job board to search
- The user provides new search terms or target roles to explore

## When NOT to use

- The user wants to apply to a specific job (use `job-apply`)
- The user wants to check the status of existing applications (use `job-tracker`)
- The user is only looking for recruiter contacts, not job listings (use `contact-finder`)
- The user wants to tailor a resume for a job already found (use `resume-tailor`)

## Perception conventions (DOM + screenshot hybrid)

At every step you receive both a DOM snapshot (compact, ref-labeled) and a
screenshot. Use them together — they answer different questions:

| Decision | Source of truth |
|----------|-----------------|
| Which element to click / which field to fill | DOM snapshot — use the `ref` id |
| What is currently visible / above the fold | Screenshot |
| Whether a modal, banner, or overlay is blocking | Screenshot first, confirm via DOM |
| Whether a list is fully loaded / spinner present | Screenshot |
| Reading exact text of a button/label | DOM (avoids OCR errors) |
| Detecting layout breakage / "page looks wrong" | Screenshot |

If DOM and screenshot disagree (e.g. DOM has a button the screenshot doesn't
show), the element is likely off-screen — scroll into view before acting.
If a selector fails twice in a row, emit a `lesson` event describing the
selector and the board so future runs avoid it.

## Login & credential walls

Some boards (LinkedIn, Glassdoor, Wellfound) gate results behind sign-in.
You MUST NOT attempt to log in, create an account, or guess credentials.
When you detect a login screen, SSO prompt, or "Sign in to continue"
interstitial:

1. Emit `{"type":"login_required","url":"<page-url>","reason":"<board> requires sign-in to view results"}`
2. STOP — the supervisor will pause your subprocess (SIGSTOP) and surface a
   modal to the operator.
3. When you resume (SIGCONT), refresh the current page and continue from
   where you left off — the operator has signed in and the session cookie
   should now be set in the persistent browser profile.

## Instructions

### Step 1: Load user preferences and active resume — MANDATORY

You MUST do this before any browser navigation. Do NOT use generic defaults
like "Software Engineer" — those are placeholders, not the user's actual
targets.

```
web-fetch GET http://localhost:3001/api/preferences
web-fetch GET http://localhost:3001/api/resumes/active
```

Build the search query set as follows:

1. Start with `preferences.job_titles` (comma-separated). These are the
   authoritative search terms.
2. If `preferences.job_titles` is empty OR missing:
   - Derive titles from the active resume's `skills` field and the most
     recent role titles in `raw_text`. Use the actual roles the user has
     held — NOT a generic "Software Engineer" fallback.
   - If neither preferences nor resume yields any titles, STOP and emit:
     `{"type":"error","message":"job_titles not set in Preferences and no titles inferrable from active resume — ask the user to set them before searching"}`.
     Do not continue with a guessed query.
3. Locations: use `preferences.locations`. If empty, stop and emit:
   `{"type":"error","message":"locations not set in Preferences — ask the user to set their target location before searching"}`.
   Honor `preferences.remote_preference`.
4. Filter out any company in `preferences.excluded_companies`.
5. Append `preferences.keywords` to refine queries on each board.

Log the resolved query set as a `lesson` event of kind `tip` so future runs
can verify the right titles were used:

```
{"type":"lesson","kind":"tip","message":"resolved titles=<...> locations=<...>"}
```

### Step 2: Search each job board

Your VERY FIRST action in this step is `browser.navigate` to the first board
in the list below. Do NOT inspect the current page first — Chrome may be on
example.com, a stale tab, or `chrome://newtab` and that is irrelevant. Just
navigate.

Do NOT call `fail` because the current page isn't a job site — that is the
expected starting state. `fail` is only for impossible tasks (e.g. no titles
in preferences AND none derivable from resume).

**Board scope (parallel runs):** If `params.board` is set (e.g. `jobbank`,
`indeed`, `linkedin`), run ONLY that board's section below and skip the
rest. The workflow runner fans out one subprocess per board so each run is
scoped to a single source. If `board` is unset or `all`, iterate every
board in the order below.

Search boards in this order — easier-to-scrape boards first, anti-bot-heavy
boards last so we get usable results even if the hard ones fail:

1. Job Bank (jobbank.gc.ca) — Canada only, no login, low anti-bot
2. eluta.ca — Canada only, light anti-bot
3. Indeed — moderate anti-bot
4. Simplify Jobs — usually fine
5. Wellfound — moderate
6. LinkedIn Jobs — heavy anti-bot, often detaches the page frame
7. Glassdoor — heavy anti-bot

### Submitting a search — CRITICAL

Typing into the search field is NOT submitting. Every board needs an
explicit submit action or the URL stays on `/jobs/` (empty landing page).
After you fill the title input:

1. If a location input exists on the same form, FILL IT before submitting
   — LinkedIn in particular refuses to search with an empty location.
2. Submit by emitting `{"action":"key","value":"Enter","reasoning":"submit search"}`
   from the input you just typed into. Do NOT click an autosuggest
   `option`/`listbox` entry — those are suggestions, not results. Do NOT
   click "Recent searches" chips by ref — refs become stale across
   snapshots and you'll get "Unknown ref". As a fallback only, click the
   visible "Search" / "Find jobs" submit button by its current ref.
3. Wait for the URL to change — it must contain a query parameter like
   `keywords=`, `q=`, or `searchterm=`. If the URL is still `/jobs/`
   after 3 seconds, the submit didn't land — click the search button
   explicitly and wait again.
4. Only then extract listings. If results are still empty, the search
   didn't fire — do not hallucinate results from the landing page.

An autosuggest dropdown under the search field is NOT a results list. Do
not extract from it. Dismiss it (Escape) if it blocks the submit button.

If a navigation fails with `Frame was detached` or the snapshot returns 500
twice in a row for the same board:
- Emit `{"type":"lesson","kind":"failure","message":"<board> detached frame on /<path> — skipping"}`
- Skip that board for this run and continue with the next.
- Do NOT retry the same board more than twice — anti-bot scripts will keep
  detaching it.

For each board, navigate via the `browser` tool, enter search terms, apply
location filters, and extract results.

#### LinkedIn Jobs
1. Navigate to `https://www.linkedin.com/jobs/`
2. Enter the target job title into the search field
3. Set location to `preferences.locations`
4. Apply filters: Date Posted = Past Week, Remote/On-site as appropriate
5. Scroll through results and extract listings
6. For each listing extract: title, company name, location, salary range (if shown), job URL, and the first 2-3 lines of description
7. Handle pagination by clicking "See more jobs" or scrolling to load additional results
8. Stop after 3 pages or 75 listings, whichever comes first

#### Indeed
1. Navigate to `https://www.indeed.com/`
2. Enter job title in the "What" field, `preferences.locations` in the "Where" field
3. Sort by date to get newest postings
4. Extract listing details: title, company, location, salary (if shown), URL, snippet
5. Navigate through up to 3 pages of results

#### eluta.ca
1. Navigate to `https://www.eluta.ca/`
2. Enter job title search terms
3. Set location to `preferences.locations` if location filter is available
4. Extract listings with available details
5. Note: eluta.ca aggregates from employer career pages, so URLs may link to external sites

#### Job Bank (Government of Canada)
1. Navigate to `https://www.jobbank.gc.ca/jobsearch/`
2. Enter job title keywords
3. Set location filter to `preferences.locations`
4. Use NOC code filters if the user has specified them in preferences
5. Extract listings including NOC codes and salary ranges (Job Bank typically shows these)
6. Navigate through up to 3 pages

#### Simplify Jobs
1. Navigate to `https://simplify.jobs/`
2. Search using the user's target role keywords
3. Filter by location using `preferences.locations` or Remote if applicable
4. Extract available listing details
5. Note which positions support one-click apply

#### Glassdoor
1. Navigate to `https://www.glassdoor.com/Job/`
2. Enter job title and set location to `preferences.locations`
3. Extract listings with any salary estimates Glassdoor provides
4. Limit to 2 pages of results

#### Wellfound (AngelList)
1. Navigate to `https://wellfound.com/jobs`
2. Search by role and filter for `preferences.locations` or Remote
3. Extract startup job listings with compensation details if shown
4. Focus on roles that match the user's seniority level

### Step 3: Deduplicate results

Before saving, check for duplicate listings:
- Compare by company name + job title (case-insensitive, fuzzy match)
- If the same job appears on multiple boards, keep the version with the most detail and note all source URLs
- Compare against existing jobs in the database:

```
web-fetch GET http://localhost:3001/api/jobs?status=active
```

Skip any job that already exists in the database (match on company + title or URL).

### Step 4: Save results to the database

For each new unique job listing, save it:

```
web-fetch POST http://localhost:3001/api/jobs
Content-Type: application/json

{
  "title": "Software Engineer",
  "company": "Example Corp",
  "location": "Toronto, ON",
  "salary": "$80,000 - $100,000",
  "url": "https://linkedin.com/jobs/view/123456",
  "source": "linkedin",
  "description_snippet": "We are looking for a software engineer to join...",
  "date_posted": "2026-04-12",
  "remote": false,
  "status": "new"
}
```

### Step 5: Score new jobs

After saving all new jobs, score them against the user's resume and preferences:

```
web-fetch POST http://localhost:3001/api/jobs/score-batch
Content-Type: application/json

{
  "job_ids": ["id1", "id2", "id3"]
}
```

This scores each job on 6 dimensions (skill match, seniority fit, location, salary, legitimacy) and produces an overall 1-5 score.

After scoring:
- Jobs below the `score_auto_skip` threshold (default: 2.5) are automatically marked as `skipped`
- Only jobs above `score_min_apply` (default: 3.5) should be considered for application
- Jobs above `score_priority_apply` (default: 4.5) are high-priority candidates

### Step 6: Report results to the user

Summarize what was found:
- Total new listings found (by board)
- Top matches based on keyword relevance
- Any notable companies or salary ranges
- Listings that might be especially good fits based on the user's skills

## API Endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | /api/preferences | Load user search preferences and target roles |
| GET | /api/resumes/active | Get active resume for keyword extraction |
| GET | /api/jobs?status=active | Check existing jobs for deduplication |
| POST | /api/jobs | Save a new job listing |
| POST | /api/jobs/score-batch | Score multiple jobs against resume + preferences |

## Safety

- Never apply to jobs during search -- only collect and save listings
- Respect rate limits: wait 2-3 seconds between page navigations on any single site
- Do not create accounts or sign up for new services on the user's behalf
- If a site requires login and the user is not logged in, skip that board and notify the user
- Stop searching a board if CAPTCHA or bot-detection is triggered; report it to the user
- Do not scrape personal data about other users from any platform
- Limit total search time to avoid excessive browser automation; cap at 200 listings per run
- If a job board layout has changed and selectors fail, report the issue rather than guessing
