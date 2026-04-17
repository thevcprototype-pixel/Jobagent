---
name: follow-up
title: Follow-up
description: Send professional follow-up messages using urgency-aware cadence (overdue > high > normal)
category: tracking
plugin: generic
estimated_runtime_min: 5
requires_approval: true
inputs:
  - key: application_id
    label: Application ID
    type: string
    placeholder: optional — leave empty for the urgency batch
  - key: max_messages
    label: Max follow-ups this run
    type: number
    default: 5
outputs:
  - applications
  - outreach
safety:
  - Hard cap of 2 follow-ups per application
  - Never follow up on applications older than 60 days without user confirmation
  - Always require user approval before send (gate via awaitingApproval)
---

## When to use

- The user asks to follow up on applications
- A workflow triggers the follow-up step (e.g., daily follow-up-round)
- The user asks "have I heard back from any applications?" or "what needs follow-up?"
- The urgency engine reports any application at `high` or `overdue`

## When NOT to use

- The application is still at `normal` or `low` urgency (not yet due)
- The user has already received a response (interview → offer/rejection) for that application
- Two follow-ups have already been sent for the application
- The user wants to send a cold outreach to someone they haven't applied to (use `email-outreach`)
- The user wants to withdraw an application

## Urgency model

Urgency is computed server-side based on business days since the application's `stage_changed_at`:

| Status | normal at | high at | overdue at |
|--------|-----------|---------|------------|
| `applied` | 5 bd | 7 bd | 10 bd |
| `follow_up_sent` | 3 bd | 5 bd | 7 bd |
| `interviewing` | immediately | 1 bd | 2 bd |

Handle `overdue` first, then `high`. Skip `normal` and `low` unless the user explicitly asks.

## Instructions

### Step 1: Fetch applications by urgency

```
web-fetch GET http://localhost:3001/api/applications/urgency
```

This returns all non-terminal applications sorted overdue → high → normal → low. The server recomputes urgency on every read, so the ordering is always current.

If the list is empty or all are `low`, inform the user that nothing is due.

### Step 2: Gather context for each follow-up

For each application at `overdue` or `high`, collect:
- The original job title, company, and posting URL
- The date the application was submitted (`applied_at`)
- The `stage_changed_at` timestamp (this is what the urgency window is anchored on)
- `follow_up_count` (0, 1, or 2)
- `urgency` level — used to set tone
- The recruiter or hiring manager contact if known:

```
web-fetch GET http://localhost:3001/api/contacts?company=CompanyName
```

### Step 3: Draft the follow-up message

Tone must match urgency:

#### `normal` — standard polite check-in
- Reference the specific role applied for and the date
- Express continued interest
- Briefly reinforce one key qualification (pull from resume)
- Offer to provide additional information
- Professional closing
- Under 150 words

#### `high` — slightly more direct, timeline-aware
- Acknowledge the specific number of days since application
- Reference the exact role and application date
- One concrete qualification tied to a JD requirement
- Direct ask: "I wanted to confirm my application is still being considered and check on the next steps."
- Under 130 words

#### `overdue` — respectful but clear
- Short, no preamble
- Reference the application date and prior follow-up if `follow_up_count > 0`
- Clear ask: "Could you share an update on the hiring timeline or whether the role is still open?"
- Reaffirm interest in one sentence
- Close professionally
- Under 100 words
- Never sound frustrated, entitled, or passive-aggressive

#### After interview stage
If `status == interviewing`, the follow-up is a **thank-you note**, not a status check:
- Thank the interviewer(s) by name
- Reference a specific topic from the conversation
- Reinforce fit in one sentence
- Short and genuine — under 120 words

### Step 4: Choose delivery method and send

#### Email (preferred if email is available)
1. Open Gmail or Outlook in the browser
2. Click Compose/New Email
3. Enter the recipient's email address
4. Set subject line: "Following Up - [Job Title] Application - [Your Name]"
5. Paste the drafted message
6. Take a snapshot to verify before sending
7. Click Send

#### LinkedIn Message (if no email, but LinkedIn connection exists)
1. Navigate to the contact's LinkedIn profile
2. Click "Message"
3. Paste a condensed version (LinkedIn messages should be more concise)
4. Take a snapshot to verify
5. Click Send

If neither email nor LinkedIn is available, inform the user and suggest `contact-finder`.

### Step 5: Update the application record

After sending, update the application. The server will auto-bump `stage_changed_at` because `status` changes, which resets the urgency window.

```
web-fetch PATCH http://localhost:3001/api/applications/:id
Content-Type: application/json

{
  "status": "follow_up_sent",
  "follow_up_count": 1,
  "last_follow_up_at": "2026-04-15T10:30:00Z",
  "notes": "First follow-up (was overdue) sent via email to recruiter@example.com"
}
```

For the second follow-up, set `follow_up_count: 2`. No more follow-ups will be scheduled after that — the urgency engine drops such rows to `low`.

### Step 6: Report to the user

Summarize:
- Number of follow-ups sent this round, broken down by urgency (overdue / high)
- Which companies/roles were followed up on
- Delivery method used for each
- Any applications where both follow-ups are exhausted with no response (suggest marking as `withdrawn`)
- The count still sitting at `normal` or `low` that will become due soon

## API Endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | /api/applications/urgency | Urgency-sorted list of non-terminal applications |
| GET | /api/applications/stats/summary | Dashboard stats including `overdue` and `due_today` counts |
| GET | /api/contacts?company=X | Find recruiter/hiring manager contacts |
| PATCH | /api/applications/:id | Update follow-up status (server auto-bumps stage_changed_at) |

## Safety

- **Never send more than 2 follow-ups per application** — beyond that is counterproductive
- Always show the drafted message to the user before sending (unless running in pre-approved batch mode)
- Do not follow up on applications in a terminal state (`offered`, `rejected`, `withdrawn`)
- Do not send follow-ups on weekends — the urgency engine uses business days, but scheduling still needs to land on a weekday
- Only use official contact info or recruiter emails, never scraped personal addresses
- If the user asks to follow up on a `normal` or `low` application, warn it may appear overeager but proceed if they insist
- Rate limit: do not send more than 10 follow-up messages in a single session
- `overdue` tone must remain respectful — never convey urgency through emotional language
