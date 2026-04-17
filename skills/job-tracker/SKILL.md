---
name: job-tracker
title: Job Tracker
description: Track, manage, and report on the user's job application pipeline and statuses
category: tracking
plugin: generic
estimated_runtime_min: 2
inputs:
  - key: report_type
    label: Report
    type: select
    options: [summary, weekly, by_company, stale]
    default: summary
  - key: range_days
    label: Range (days)
    type: number
    default: 30
outputs:
  - applications
safety:
  - Read-only on external sites — only writes to local SQLite
---

## When to use

- The user asks about their application status or pipeline overview
- The user wants to update the status of an application (e.g., got an interview, received a rejection)
- The user asks "how many jobs have I applied to?" or "what's my pipeline look like?"
- The user wants a daily or weekly summary report
- A workflow needs to check application health or flag stale items

## When NOT to use

- The user wants to search for new jobs (use `job-search`)
- The user wants to apply to a job (use `job-apply`)
- The user wants to send a follow-up message (use `follow-up`)
- The user wants to find contacts at a company (use `contact-finder`)

## Instructions

### Step 1: Fetch all tracked applications

Load the full pipeline:

```
web-fetch GET http://localhost:3001/api/applications
```

This returns all applications with their current statuses. Parse and organize them by status.

### Step 2: Respond to the user's request

Handle the following request types:

#### Pipeline overview

Organize applications into status buckets and present a clear summary:

```
Pipeline Summary (as of 2026-04-14)
------------------------------------
Saved (not yet applied):    12
Applied (awaiting response): 8
Follow-up sent:              3
Interviewing:                2
Offered:                     1
Rejected:                    4
Withdrawn:                   1
------------------------------------
Total tracked:              31
```

Include the most recent activity for each active status (e.g., "Last application: Software Engineer at Shopify on Apr 12").

#### Status update

When the user reports a status change (e.g., "I got an interview at Shopify" or "TechCorp rejected me"):

```
web-fetch PATCH http://localhost:3001/api/applications/:id
Content-Type: application/json

{
  "status": "interviewing",
  "notes": "Phone screen scheduled for April 18"
}
```

The server automatically bumps `stage_changed_at` (resetting the follow-up urgency window) and computes `days_to_response` on the first transition to `interviewing`, `offered`, or `rejected`.

**When marking as `rejected`**, always prompt the user for a reason (optional but valuable for analytics). Examples: `seniority mismatch`, `location`, `stack mismatch`, `ghosted`, `took another candidate`, `budget`, `unknown`. Normalize to lowercase short phrases.

```
web-fetch PATCH http://localhost:3001/api/applications/:id
Content-Type: application/json

{
  "status": "rejected",
  "rejection_reason": "seniority mismatch",
  "notes": "Wanted staff-level, I'm senior"
}
```

Valid status transitions:
- `saved` -> `applied`, `withdrawn`
- `applied` -> `follow_up_sent`, `interviewing`, `rejected`, `withdrawn`
- `follow_up_sent` -> `interviewing`, `rejected`, `withdrawn`
- `interviewing` -> `offered`, `rejected`, `withdrawn`
- `offered` -> `withdrawn` (accepted offers end tracking)

#### Stale application detection

Flag applications with no activity or response after 2 weeks:

```
web-fetch GET http://localhost:3001/api/applications?status=applied&stale=true
```

Or compute locally: any application where `applied_date` is more than 14 days ago, `status` is still "applied" or "follow_up_sent", and `follow_up_count` is 2 (all follow-ups exhausted).

Present stale applications and suggest:
- Moving them to a "no response" state
- Trying alternative contacts at the company
- Deprioritizing and focusing effort elsewhere

#### Daily report

Generate when the user asks for a daily update or when triggered by workflow:

```
Daily Job Hunt Report - April 14, 2026
=======================================
New applications today:        2
Follow-ups sent today:         1
Responses received:            0
Interviews scheduled:          1 (Shopify - Apr 18)

Active pipeline:
  Awaiting response:           8
  In interview process:        2

Upcoming:
  Follow-ups due tomorrow:     2 (TechCorp, StartupXYZ)
  Interviews this week:        1 (Shopify - Apr 18)

Stale (>2 weeks, no response): 3
  - DataCo (applied Mar 28)
  - CloudInc (applied Mar 30)
  - BigBank (applied Apr 1)
```

#### Pattern insights (analytics)

For weekly reports and recommendation prompts, pull pattern data from the analytics endpoints:

```
web-fetch GET http://localhost:3001/api/analytics/funnel?range=30
web-fetch GET http://localhost:3001/api/analytics/patterns?range=30
web-fetch GET http://localhost:3001/api/analytics/recommendations?range=30
```

Use these to surface:
- Conversion rates (apply → interview → offer) by archetype (`backend`, `frontend`, `fullstack`, `devops`, `data`, `mobile`, `management`, `other`)
- Best/worst performing sources (LinkedIn vs direct portals, etc.)
- Top rejection reasons
- Average `days_to_response`

Include the `recommendations` array verbatim in the weekly report's "Recommendations" section — the server already computes data-driven suggestions.

#### Weekly report

More comprehensive summary:

```
Weekly Summary - April 8-14, 2026
==================================
Applications submitted:        7
Response rate:                 28% (2/7)
Interviews secured:            1
Rejections received:           1
Follow-ups sent:               4

Top sources for applications:
  LinkedIn:      4
  Indeed:        2
  Job Bank:      1

Pipeline health:
  Active applications:         15
  Stale (action needed):       3
  Interview conversion rate:   13%

Recommendations:
  - Consider expanding search to include [related role]
  - 3 stale applications may need alternative approach
```

### Step 3: Handle specific queries

The user may ask targeted questions:

- "Which companies am I interviewing with?" -> Filter by status=interviewing
- "When did I apply to Shopify?" -> Search by company name
- "Show me all rejected applications" -> Filter by status=rejected
- "What jobs did I save but not apply to?" -> Filter by status=saved
- "Delete the application for [company]" -> Confirm, then:

```
web-fetch DELETE http://localhost:3001/api/applications/:id
```

### Step 4: Provide recommendations

Based on pipeline analysis, proactively suggest:
- If the apply rate is low, suggest running `job-search` for fresh listings
- If the interview rate is low, suggest using `resume-tailor` more aggressively
- If follow-ups are overdue, suggest running `follow-up`
- If the user has many saved jobs but few applications, encourage applying
- If stale applications pile up, suggest outreach via `email-outreach` or `contact-finder`

## API Endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | /api/applications | List all tracked applications |
| GET | /api/applications?status=X | Filter by status |
| GET | /api/applications?stale=true | Get stale applications |
| GET | /api/applications/urgency | Urgency-sorted non-terminal applications (Phase 4) |
| PATCH | /api/applications/:id | Update application status (server computes stage_changed_at + days_to_response) |
| DELETE | /api/applications/:id | Remove an application record |
| GET | /api/analytics/funnel | Conversion funnel: discovered → applied → interview → offer |
| GET | /api/analytics/patterns | Pattern breakdown by archetype, source, rejection reasons |
| GET | /api/analytics/recommendations | AI-generated strategy recommendations |

## Safety

- Never delete application records without user confirmation
- Status updates should be confirmed with the user before saving (e.g., "Marking Shopify as 'interviewing' -- correct?")
- Do not make assumptions about application outcomes -- only update based on information the user provides
- Reports should be factual and data-driven; avoid overly optimistic or pessimistic framing
- Protect the user's privacy -- do not include sensitive data in report outputs if they might be shared
- If the database returns errors, report the issue rather than presenting partial data as complete
