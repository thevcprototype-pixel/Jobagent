# JobAgent Skills Reference

This document is a quick reference for all 11 OpenClaw skills that power JobAgent. Each skill is a self-contained browser automation module (a `SKILL.md` file) that the agent invokes as part of its workflows.

---

## Overview

| Skill | Purpose |
|-------|---------|
| job-search | Find job postings on configured boards |
| job-apply | Fill out and submit job applications |
| job-tracker | Record and manage application status |
| resume-tailor | Customize resume for a specific role |
| follow-up | Send urgency-prioritized follow-ups for pending applications |
| contact-finder | Discover hiring managers and recruiters |
| email-outreach | Draft and send personalized outreach |
| liveness-checker | Detect expired, filled, or ghost postings |
| portal-scanner | Scan company career portals via ATS APIs |
| update-docs | Keep README / docs / SKILL files consistent with the code |
| workflow-runner | Orchestrate multi-skill workflows |

---

## job-search

**Purpose:** Searches job boards for positions matching your criteria.

**Trigger phrases:**
- "Search for jobs"
- "Find new positions"
- "Look for [role] jobs in [your city/region]"

**Key capabilities:**
- Searches LinkedIn, Indeed, Glassdoor, Simplify, Wellfound, and optionally eluta.ca / Job Bank (Canada-only boards)
- Filters by location (from `preferences.locations`), remote, hybrid
- Filters by keywords, salary range, and experience level
- Excludes companies on your blocklist
- Deduplicates by URL before inserting into the `jobs` table
- Triggers batch scoring (`POST /api/jobs/score-batch`) on new listings

---

## job-apply

**Purpose:** Fills out job application forms and submits them.

**Trigger phrases:**
- "Apply to this job"
- "Submit application for [role]"
- "Fill out application"

**Key capabilities:**
- Navigates multi-page application forms
- Fills text fields, dropdowns, and checkboxes
- Uploads resume and cover letter attachments
- Handles common application platforms (Workday, Lever, Greenhouse, etc.)
- Detects and skips duplicate applications

---

## job-tracker

**Purpose:** Maintains a database of all job applications and their status.

**Trigger phrases:**
- "Track this application"
- "Update application status"
- "Show my applications"

**Key capabilities:**
- Records company, role, date applied, status, and notes
- Updates status (applied, interviewing, offered, rejected, ghosted)
- Tracks follow-up dates and counts
- Exports data for the dashboard to display

---

## resume-tailor

**Purpose:** Customizes your base resume for a specific job posting.

**Trigger phrases:**
- "Tailor my resume for [role]"
- "Customize resume for this job"
- "Adjust resume to match posting"

**Key capabilities:**
- Reads the job posting requirements
- Highlights matching skills and experience from your base resume
- Adjusts summary/objective section
- Reorders bullet points by relevance
- Outputs a tailored resume file

---

## follow-up

**Purpose:** Drafts and sends follow-up messages for pending applications.

**Trigger phrases:**
- "Follow up on my applications"
- "Send follow-up for [company]"
- "Check which applications need follow-up"

**Key capabilities:**
- Reads `GET /api/applications/urgency` to prioritize overdue items
- Adjusts tone by urgency (`normal`, `high`, `overdue`)
- Sends via email or LinkedIn message
- Respects maximum follow-up limits (default: 2)
- Updates tracker with follow-up history

---

## contact-finder

**Purpose:** Finds hiring managers and recruiters at target companies.

**Trigger phrases:**
- "Find contacts at [company]"
- "Who is hiring at [company]"
- "Look up recruiters at [company]"

**Key capabilities:**
- Searches LinkedIn for relevant job titles (Recruiter, Hiring Manager, etc.)
- Cross-references with Apollo for email addresses
- Filters by location and department
- Saves contacts to the database

---

## email-outreach

**Purpose:** Drafts and sends personalized outreach emails to contacts.

**Trigger phrases:**
- "Draft outreach to [contact]"
- "Send networking email to [name]"
- "Write cold email for [company]"

**Key capabilities:**
- Generates personalized email content based on the contact's profile
- References specific roles and company details
- Maintains a professional but approachable tone
- Sends via configured email client
- Tracks outreach in the database

---

## liveness-checker

**Purpose:** Verifies a job posting is still live before spending effort on tailoring or applying.

**Trigger phrases:**
- "Check if this job is still open"
- "Filter out dead listings"
- "Verify liveness on new jobs"

**Key capabilities:**
- Navigates to `jobs.url` and checks for the apply button / "no longer accepting" text
- Flags red flags (stale posting age, reposts, vague JDs, missing salary)
- Writes `is_live` (`active` / `expired` / `suspicious` / `unknown`) and `ghost_signals` to the `jobs` table via `PATCH /api/jobs/:id`
- Feeds the legitimacy dimension of the job scorer

---

## portal-scanner

**Purpose:** Discovers jobs directly from company career portals (ATS APIs) instead of scraping boards.

**Trigger phrases:**
- "Scan configured portals"
- "Add [Company] to portals"
- "Run portal scan before daily hunt"

**Key capabilities:**
- Auto-detects ATS type (Greenhouse, Lever, Ashby, BambooHR, Workday) from a career URL
- Hits the public JSON endpoint for supported ATSs (no auth needed)
- Falls back to browser automation for Workday and custom portals
- Upserts jobs with `source = 'portal:{company}'` and deduplicates by URL
- Updates `last_scanned_at` and `job_count` in the `portals` table

---

## update-docs

**Purpose:** Keeps README, `docs/*.md`, and individual `SKILL.md` files in sync with the current codebase.

**Trigger phrases:**
- "Refresh the docs"
- "Update SKILL.md files to match the new endpoints"
- "Check docs for drift"

**Key capabilities:**
- Diffs documented commands, routes, and skill names against the actual repo state
- Flags outdated sections (removed endpoints, renamed workflows, missing skills)
- Proposes edits without touching user-owned files listed in `DATA_CONTRACT.md`

---

## workflow-runner

**Purpose:** Orchestrates multi-skill workflows in sequence.

**Trigger phrases:**
- "Run daily hunt"
- "Start full pipeline"
- "Run follow-up round"

**Key capabilities:**
- Gates on `GET /api/health/ready` and refuses to run with partial setup
- Re-reads `DATA_CONTRACT.md` before touching the database
- Executes predefined sequences (`daily-hunt`, `follow-up-round`, `research-company`, `full-pipeline`)
- Passes context between skills
- Handles errors and retries
- Respects daily limits and rate controls

---

## Installing Skills into OpenClaw

All skills live in the `skills/` directory of this project. Each skill has its own folder with a `SKILL.md` file that defines its behavior.

To install or update skills in your OpenClaw workspace:

```bash
# Copy all skills at once
cp -r skills/* ~/.openclaw/workspace/skills/

# Or copy a single skill
cp -r skills/job-search ~/.openclaw/workspace/skills/
```

After copying, restart the OpenClaw gateway for changes to take effect.

---

## Customizing Skill Behavior

Each skill's behavior is defined in its `SKILL.md` file. To customize:

1. Open the skill's `SKILL.md` file (e.g., `skills/job-search/SKILL.md`).
2. Modify the instructions, constraints, or parameters as needed. Common customizations:
   - **job-search:** Add or remove job boards, change default location filters.
   - **job-apply:** Add handling for niche application platforms.
   - **resume-tailor:** Adjust the tone or emphasis of tailored resumes.
   - **follow-up:** Change the follow-up interval or message templates.
   - **workflow-runner:** Add new workflow sequences or modify existing ones.
3. Copy the updated file to your OpenClaw workspace:
   ```bash
   cp skills/<skill-name>/SKILL.md ~/.openclaw/workspace/skills/<skill-name>/SKILL.md
   ```
4. Restart the OpenClaw gateway.

> **Tip:** Keep your customizations minimal and focused. The LLM interprets the SKILL.md instructions, so clear and concise instructions produce better results than lengthy ones.
