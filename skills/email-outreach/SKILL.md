---
name: email-outreach
title: Email Outreach
description: Compose and send professional cold outreach emails to recruiters and hiring managers
category: outreach
plugin: generic
estimated_runtime_min: 3
requires_approval: true
inputs:
  - key: contact_id
    label: Contact ID
    type: string
    required: true
    placeholder: id from /contacts
  - key: job_id
    label: Related job ID
    type: string
    placeholder: optional — anchors the email to a posting
  - key: tone
    label: Tone
    type: select
    options: [warm, neutral, formal]
    default: warm
outputs:
  - outreach
safety:
  - Always require user approval before send
  - Honor unsubscribe / "do not contact" flags on the contact record
  - One outreach per contact per 7 days max
---

## When to use

- The user asks to reach out to a recruiter or hiring manager about a job
- The user wants to send a networking email to someone at a target company
- A workflow triggers outreach after finding contacts via `contact-finder`
- The user wants to express interest in a company that may not have a public posting
- The user asks to send a cold email introducing themselves

## When NOT to use

- The user wants to follow up on an existing application (use `follow-up`)
- The user wants to apply through an official job portal (use `job-apply`)
- The user wants to find contacts first (use `contact-finder` first, then this skill)
- The user wants to message someone they already know well (personal messages are not this skill's scope)

## Instructions

### Step 1: Gather context

Identify the target company and role. Load relevant data:

```
web-fetch GET http://localhost:3001/api/preferences
```

```
web-fetch GET http://localhost:3001/api/resumes/active
```

If a specific contact has been saved:

```
web-fetch GET http://localhost:3001/api/contacts?company=CompanyName
```

If a specific job posting exists:

```
web-fetch GET http://localhost:3001/api/jobs?company=CompanyName
```

Gather:
- Contact name and email address
- Contact's title/role at the company
- The specific job posting (if applicable)
- The user's most relevant experience highlights for this company/role
- Any connection points (shared background, mutual contacts, company news)

### Step 2: Research the company (brief)

Using the `browser` tool, do a quick check:
1. Visit the company's website or LinkedIn page
2. Note recent news, product launches, or notable achievements
3. Identify something specific to reference in the email (shows genuine interest)

Keep this to 2-3 minutes maximum. The goal is one personalized detail, not a full research report.

### Step 3: Draft the outreach email

Compose a concise, professional email following these principles:

#### Structure
1. **Subject line**: Short, specific, and not spammy
   - Good: "Experienced Backend Engineer - Interest in [Role] at [Company]"
   - Good: "[Mutual Connection] suggested I reach out - [Role] inquiry"
   - Bad: "Job Inquiry" (too vague)
   - Bad: "AMAZING CANDIDATE FOR YOUR TEAM!!!" (unprofessional)

2. **Opening** (1-2 sentences): State who you are and why you are writing. Reference something specific about the company or the contact's work.

3. **Value proposition** (2-3 sentences): Briefly highlight your most relevant experience. Connect your background to what the company or team does. Use concrete details, not generic claims.

4. **Ask** (1 sentence): Clear and specific. Request a brief conversation, ask about the role, or express interest in being considered.

5. **Closing** (1 sentence): Thank them for their time. Include your LinkedIn profile or portfolio link.

#### Tone guidelines
- Professional but warm, not stiff or robotic
- Confident without being arrogant
- Concise: the entire email should be 100-150 words maximum
- Appropriate for the Ontario/Canadian professional context (polite, not overly casual)
- Never use phrases like "I'm the perfect candidate" or "you'd be lucky to have me"
- No buzzword soup ("synergistic paradigm-shifting thought leader")

#### Example structure

```
Subject: [Specific Role] at [Company] - [Your Relevant Background]

Hi [Name],

I came across [specific thing -- job posting, company project, article]. [Brief company-specific observation].

I'm a [title/background] with [X years] of experience in [relevant area]. At [recent company], I [specific achievement relevant to target role]. I'm particularly interested in [Company] because [genuine reason].

Would you be open to a brief conversation about the [role/team]? I'd love to learn more about what you're building.

Thank you for your time.

Best regards,
[Name]
[LinkedIn URL]
[Portfolio URL if relevant]
```

### Step 4: Present draft to the user

Show the complete email draft to the user before sending. Include:
- Recipient name and email
- Subject line
- Email body
- Rationale for the approach taken

Wait for user approval or edits.

### Step 5: Send the email

Once approved:

1. Open Gmail or Outlook in the browser
2. Click Compose / New Email
3. Enter recipient email in the To field
4. Enter the subject line
5. Paste the email body
6. Take a snapshot to verify everything looks correct
7. Click Send
8. Wait for confirmation that the email was sent

### Step 6: Record the outreach

Save the outreach record:

```
web-fetch POST http://localhost:3001/api/outreach
Content-Type: application/json

{
  "contact_name": "Jane Smith",
  "contact_email": "jane.smith@example.com",
  "contact_title": "Engineering Manager",
  "company": "Example Corp",
  "job_id": 123,
  "subject": "Experienced Backend Engineer - Interest in Senior Developer Role",
  "sent_date": "2026-04-14",
  "channel": "email",
  "status": "sent",
  "notes": "Referenced their recent Series B announcement"
}
```

### Step 7: Report to the user

Confirm the outreach was sent and recorded. Suggest a follow-up timeline (5-7 business days if no response).

## API Endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | /api/preferences | Load user profile and contact info |
| GET | /api/resumes/active | Get resume for experience highlights |
| GET | /api/contacts?company=X | Find saved contacts at the company |
| GET | /api/jobs?company=X | Find related job postings |
| POST | /api/outreach | Record the sent outreach email |

## Safety

- **Always show the email draft to the user before sending** -- never send without approval
- Do not send outreach to the same person more than once unless the user explicitly asks for a follow-up
- Do not send more than 5 cold outreach emails in a single session to avoid appearing spammy
- Never misrepresent the user's qualifications or fabricate credentials in outreach
- Do not use aggressive or manipulative persuasion tactics
- If no email address is available, suggest LinkedIn messaging as an alternative but note it may be less effective for cold outreach
- Do not scrape personal email addresses -- only use professional/work emails from public profiles or company pages
- Respect opt-out signals: if a contact's profile says "not open to solicitations" or similar, skip them
- Space out outreach to the same company: do not email multiple people at the same company in the same day
