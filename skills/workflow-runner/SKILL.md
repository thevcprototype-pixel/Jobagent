---
name: workflow-runner
title: Workflow Runner
description: Chain multiple skills into automated workflows for end-to-end job search operations
category: orchestration
plugin: generic
estimated_runtime_min: 15
inputs:
  - key: workflow
    label: Workflow
    type: select
    options: [daily-hunt, follow-up-round, research-company, full-pipeline, apply]
    required: true
  - key: max_applications
    label: Max applications
    type: number
    default: 10
outputs:
  - jobs
  - applications
  - outreach
safety:
  - Honor every step's individual approval gates
  - Stop the chain if any step fails or hits captcha
---

## When to use

- The user asks to "run the daily hunt" or "do a full pipeline run"
- The user wants to automate a multi-step job search process
- The user says "search, tailor, and apply" or similar compound requests
- A scheduled cron trigger fires for a predefined workflow
- The user asks to "do everything" or "run the full routine"

## When NOT to use

- The user wants to run a single specific skill (call that skill directly)
- The user wants to configure preferences or settings (not a workflow task)
- The user wants to review or browse results without taking action

## Instructions

### Step 0: Readiness gate (always run first)

Before starting any workflow, verify the system is set up:

```
web-fetch GET http://localhost:3001/api/health/ready
```

If the response has `ready: false`, **stop immediately**. List every item in `missing` to the user with specific next steps, then exit. Do not run a workflow with partial setup — scoring, tailoring, and applying will all produce degraded output.

Example halt message:
```
Cannot run daily-hunt — setup is incomplete:
  • Upload an active resume (Resumes page)
  • LLM endpoint not responding — start Ollama or LM Studio
```

Only proceed to Step 1 once `ready: true`.

### Step 0.5: Respect the data contract

Before any workflow writes to the database, re-read `DATA_CONTRACT.md` at the project root. Key rules:
- **Never overwrite uploaded resume files** in `storage/resumes/` — those are user-owned
- **Never modify user-written notes** on applications unless the user explicitly asked
- **Append-only** for jobs, applications, contacts — only update fields the workflow is responsible for
- Auto-created records must clearly indicate they were agent-generated (e.g., tailored resumes carry `is_tailored = 1`)

### Step 1: Identify the requested workflow

Match the user's request to a predefined workflow template, or assemble a custom sequence.

#### Predefined workflows

**daily-hunt**
Purpose: Find new jobs, score them, filter the best matches, tailor resumes, and apply.
Steps:
0. `portal-scanner` -- if any portals are configured (`GET /api/portals`), scan them first for direct-from-source listings. Skip if none configured.
1. `job-search` -- search all configured boards for new listings (auto-scores via batch endpoint)
2. Filter by fit score -- only proceed with jobs scoring above `score_min_apply` (default: 3.5)
3. Prioritize jobs above `score_priority_apply` (default: 4.5) first
4. Present top candidates to user for approval (sorted by fit_score descending)
5. `resume-tailor` -- tailor resume for each approved job
6. `job-apply` -- apply to approved jobs with tailored resumes
7. `job-tracker` -- update pipeline and report summary

**follow-up-round**
Purpose: Handle all pending follow-ups.
Steps:
1. `job-tracker` -- identify applications due for follow-up
2. `follow-up` -- draft and send follow-ups for each due application
3. `job-tracker` -- update statuses and report results

**research-company**
Purpose: Deep-dive into a specific company before outreach.
Steps:
1. `contact-finder` -- find recruiters and hiring managers at the target company
2. `job-search` -- search specifically for open roles at that company
3. `resume-tailor` -- tailor resume if a matching role is found
4. `email-outreach` -- draft and send outreach to the best contact

**full-pipeline**
Purpose: Complete end-to-end workflow covering all aspects.
Steps:
0. `portal-scanner` -- scan configured company portals first (Level 1 ATS API is cheap and fast)
1. `job-search` -- find new listings across all boards (auto-scores via batch endpoint)
2. Filter by `score_min_apply` threshold and present top matches sorted by fit_score for user approval
3. `resume-tailor` -- tailor resume for each approved job
4. `job-apply` -- submit applications (prioritize highest-scored jobs first)
5. `job-tracker` -- update pipeline
6. `follow-up` -- send any due follow-ups
7. `job-tracker` -- generate daily report

### Step 2: Load configuration parameters

Fetch user preferences for workflow limits:

```
web-fetch GET http://localhost:3001/api/preferences
```

Key parameters (with defaults):
- `max_applications_per_run`: Maximum applications to submit in one run (default: 10)
- `target_roles`: List of job titles to search for
- `target_boards`: Which boards to search (default: all)
- `auto_apply`: Whether to apply without per-job confirmation (default: false)
- `score_min_apply`: Minimum fit score (1-5) to proceed with application (default: 3.5, from preferences)
- `score_priority_apply`: Priority fit score threshold for immediate application (default: 4.5, from preferences)
- `daily_application_limit`: Hard cap on applications per day across all runs (default: 15)

The user can override any parameter when invoking the workflow:
- "Run daily-hunt but only search LinkedIn and Indeed"
- "Full pipeline, max 5 applications, only remote jobs"

### Step 3: Execute the workflow steps

Run each step in sequence. Between steps:

1. **Log progress**: Record what was completed at each step

```
web-fetch POST http://localhost:3001/api/workflow-logs
Content-Type: application/json

{
  "workflow": "daily-hunt",
  "step": "job-search",
  "status": "completed",
  "details": "Found 23 new listings across 5 boards",
  "timestamp": "2026-04-14T09:30:00Z"
}
```

2. **Check for blockers**: Before proceeding to the next step, verify:
   - The previous step succeeded (or partially succeeded with usable results)
   - Application limits have not been reached
   - No errors require user intervention (CAPTCHA, login required, etc.)

3. **User checkpoints**: At key decision points, pause for user input unless `auto_apply` is true:
   - After job search: present top matches for the user to approve/reject
   - After resume tailoring: show changes for user to review
   - Before each application: confirm the user wants to proceed (unless batch-approved)

4. **Error handling**: If a step fails:
   - Log the failure with details
   - Determine if the workflow can continue (e.g., if one board fails during search, continue with others)
   - If a critical step fails (e.g., cannot load resume for tailoring), pause and report to the user
   - Never silently skip failed steps

### Step 4: Respect limits

Track application counts throughout the run:

```
web-fetch GET http://localhost:3001/api/applications?applied_date=2026-04-14
```

Count today's applications. If approaching the daily limit:
- Warn the user when 80% of the limit is reached
- Hard stop at the configured limit
- Suggest continuing tomorrow or adjusting the limit

### Step 5: Generate workflow report

At the end of every workflow run, produce a summary:

```
Workflow: daily-hunt
Completed: 2026-04-14 10:45 AM
Duration: ~45 minutes
================================

Job Search:
  Boards searched:       5/7 (Wellfound and Glassdoor skipped - login required)
  New listings found:    23
  Duplicates filtered:   4
  Net new jobs saved:    19

Filtering:
  Matched user criteria: 8/19
  User approved:         5/8

Resume Tailoring:
  Resumes tailored:      5
  Avg match score:       72%

Applications:
  Submitted:             5
  Failed:                0
  Daily total:           7/15 (limit)

Pipeline Update:
  Active applications:   18
  Follow-ups due today:  2 (handled in separate run)

Next suggested action: Run follow-up-round this afternoon
```

### Step 6: Scheduled / cron execution

For cron-triggered runs (e.g., daily at 9 AM):

1. The workflow runs with `auto_apply: false` by default (safety first)
2. If configured for unattended execution:
   - Use `auto_apply: true` only if the user has explicitly enabled it
   - Apply stricter limits (max 5 applications per unattended run)
   - Generate a detailed report and save it for user review
   - If any step requires user input, pause the workflow and notify the user

To set up a cron schedule, use the `exec` tool:

```
exec: crontab configuration for scheduled workflow triggers
```

Or use the API-based scheduling if available:

```
web-fetch POST http://localhost:3001/api/schedules
Content-Type: application/json

{
  "workflow": "daily-hunt",
  "cron": "0 9 * * 1-5",
  "parameters": {
    "max_applications_per_run": 5,
    "auto_apply": false,
    "target_boards": ["linkedin", "indeed", "jobbank"]
  },
  "enabled": true
}
```

## API Endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | /api/preferences | Load workflow configuration and limits |
| GET | /api/applications?applied_date=X | Check daily application count |
| POST | /api/workflow-logs | Log workflow step progress |
| POST | /api/schedules | Create scheduled workflow triggers |
| GET | /api/schedules | List configured schedules |
| PATCH | /api/schedules/:id | Update a schedule |
| DELETE | /api/schedules/:id | Remove a schedule |

## Safety

- **Always respect the daily application limit** -- this is a hard cap, never exceeded
- Unattended/cron runs must use `auto_apply: false` unless the user has explicitly opted in with full understanding
- Never run destructive workflows (mass apply, mass outreach) without user confirmation
- If a workflow step hits a CAPTCHA, login wall, or error, pause the entire workflow and report -- do not attempt to bypass
- Log every action taken during a workflow for full auditability
- If the user's session expires mid-workflow (logged out of a site), pause and notify rather than attempting to re-login
- Do not chain more than 20 applications in a single workflow run regardless of settings
- Scheduled workflows should not run outside of business hours (8 AM - 8 PM ET) unless the user configures otherwise
- If the API at localhost:3001 is unreachable, abort the workflow immediately -- do not proceed without tracking capability
- Always generate and present the workflow report, even if the workflow was interrupted or partially completed
