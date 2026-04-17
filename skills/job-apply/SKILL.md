---
name: job-apply
title: Job Apply
description: Apply to a specific job posting via browser automation using the user's profile data
category: application
plugin: jobs
estimated_runtime_min: 8
requires_approval: true
daily_limit: null  # honored dynamically from preferences.daily_apply_limit
inputs:
  - key: job_id
    label: Job ID
    type: string
    required: true
    placeholder: id from /jobs
  - key: resume_id
    label: Resume version
    type: string
    placeholder: optional — defaults to active resume
  - key: cover_letter
    label: Cover letter notes
    type: string
    placeholder: highlights to weave in
outputs:
  - applications
safety:
  - Always require user approval before submit (awaitingApproval)
  - Honor daily_apply_limit preference (default 15)
  - Pause on captcha — never solve programmatically
  - Never create accounts on behalf of the user
---

## When to use

- The user asks to apply to a specific job (by name, URL, or database ID)
- A workflow triggers an application step after resume tailoring
- The user says "apply to this" while viewing a job listing
- The user wants to submit a batch of applications from saved jobs

## When NOT to use

- The user wants to search for jobs first (use `job-search`)
- The user only wants to save or bookmark a job, not apply
- The user wants to tailor their resume before applying (use `resume-tailor` first)
- The job listing is expired or the apply link is dead
- The user wants to send a cold outreach email rather than a formal application (use `email-outreach`)

## Instructions

### Step 1: Load the job details

If the user provides a job URL, navigate directly to it. If they reference a saved job, fetch it:

```
web-fetch GET http://localhost:3001/api/jobs/:id
```

Confirm with the user: display the job title, company, and location. Proceed only if the user confirms or has pre-approved batch applications.

### Step 2: Load the user's profile and resume

Fetch the user's profile data for form filling:

```
web-fetch GET http://localhost:3001/api/preferences
```

This should return: full name, email, phone, address, work authorization status, LinkedIn URL, portfolio URL, and any other standard application fields.

Fetch the active resume (or the tailored version if one was generated for this job):

```
web-fetch GET http://localhost:3001/api/resumes/active
```

Note the file path for the resume PDF/DOCX to upload. If a tailored resume exists for this specific job, prefer it:

```
web-fetch GET http://localhost:3001/api/resumes/tailored?job_id=:id
```

### Step 3: Navigate to the application page

1. Open the job URL in the browser
2. Locate the "Apply" or "Apply Now" button
3. Click it to begin the application flow

#### LinkedIn Easy Apply flow
1. If the job has a "Easy Apply" button on LinkedIn, click it
2. A modal will appear with multi-step form fields
3. Fill each step using profile data (see Step 4)
4. Click "Next" to advance through each step
5. On the review/submit step, verify all fields are correct before clicking "Submit application"
6. Wait for confirmation message

#### External application flow
1. If clicking "Apply" redirects to the company's careers site, follow the redirect
2. Look for the application form on the destination page
3. If the site requires creating an account, STOP and notify the user -- do not create accounts without permission
4. Fill the application form (see Step 4)

### Step 4: Fill application forms

For each form field encountered, map it to the user's profile data:

| Form Field | Source |
|------------|--------|
| First Name | preferences.first_name |
| Last Name | preferences.last_name |
| Email | preferences.email |
| Phone | preferences.phone |
| Address / City / Province | preferences.address |
| LinkedIn URL | preferences.linkedin_url |
| Portfolio / Website | preferences.portfolio_url |
| Resume upload | File path from /api/resumes/active |
| Cover letter | Generate a brief one if required, based on job description and user profile |
| Work authorization | preferences.work_authorization |
| Salary expectations | preferences.salary_expectation (if field is required; leave blank if optional) |
| Start date | preferences.start_date or "Immediately" if not set |
| How did you hear about us | "Job Board" or the specific source board name |

For fields not covered by the user's profile:
- If the field is optional, leave it blank
- If the field is required and has no matching profile data, STOP and ask the user

**CRITICAL: Never fabricate or guess information. If a field asks about experience, certifications, or qualifications not present in the user's profile, do not fill it in. Ask the user.**

### Step 5: Handle multi-step forms

Many applications have multiple pages:

1. After filling each page, take a snapshot to verify fields are filled correctly
2. Click "Next", "Continue", or the equivalent button
3. If a step introduces unexpected required fields (e.g., assessment questions, EEO data), handle as follows:
   - EEO/diversity questions: Select "Prefer not to answer" or "Decline to self-identify" unless the user has set preferences
   - Assessment/screening questions: STOP and present them to the user for manual answers
   - Custom questions about experience: STOP and ask the user
4. On the final review page, take a snapshot and verify all information before submitting

### Step 6: Submit and confirm

1. Click the submit/send button
2. Wait for the confirmation page or message
3. Take a snapshot of the confirmation for records
4. Note the confirmation number or reference ID if one is displayed

### Step 7: Record the application

Save the application record:

```
web-fetch POST http://localhost:3001/api/applications
Content-Type: application/json

{
  "job_id": 123,
  "job_title": "Software Engineer",
  "company": "Example Corp",
  "url": "https://linkedin.com/jobs/view/123456",
  "status": "applied",
  "applied_date": "2026-04-14",
  "resume_version": "tailored_v1",
  "source": "linkedin",
  "confirmation_id": "APP-12345",
  "follow_up_date": "2026-04-21",
  "notes": ""
}
```

Set `follow_up_date` to 5 business days from the application date.

### Step 8: Report to the user

Confirm: "Applied to [Job Title] at [Company]. Application recorded. Follow-up scheduled for [date]."

## API Endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | /api/jobs/:id | Load saved job details |
| GET | /api/preferences | Load user profile for form filling |
| GET | /api/resumes/active | Get active resume file path |
| GET | /api/resumes/tailored?job_id=:id | Get tailored resume for specific job |
| POST | /api/applications | Record submitted application |

## Safety

- **NEVER fabricate information** -- do not invent skills, experience, degrees, certifications, or any other qualifications
- **NEVER create accounts** on external sites without explicit user permission
- Do not submit applications without user confirmation unless running in pre-approved batch mode
- If a CAPTCHA appears, stop and notify the user
- If the application requires a cover letter and the user hasn't provided one, generate a conservative one using only facts from the user's profile -- or ask the user
- Do not agree to terms of service or legal agreements on behalf of the user without their knowledge
- Respect the daily application limit (default 10, configurable in preferences)
- If an application form asks for sensitive information not in the profile (SSN, bank details, etc.), STOP immediately and warn the user -- this may be a scam
- Take a snapshot before clicking submit so the user can review if needed
