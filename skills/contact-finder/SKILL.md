---
name: contact-finder
title: Contact Finder
description: Find recruiter and hiring manager contact information at target companies using public sources
category: outreach
plugin: research
estimated_runtime_min: 4
inputs:
  - key: company
    label: Company
    type: string
    required: true
    placeholder: e.g. Shopify
  - key: role_hint
    label: Role / department
    type: string
    placeholder: e.g. backend engineering
  - key: limit
    label: Max contacts
    type: number
    default: 5
outputs:
  - contacts
safety:
  - Only public sources (LinkedIn public profiles, company sites, press releases)
  - Never harvest private email addresses or phone numbers
---

## When to use

- The user asks to find the recruiter or hiring manager for a specific job or company
- A workflow needs contacts before triggering `email-outreach`
- The user wants to know who to reach out to at a company
- The user asks "who's hiring at [Company]?" or "find me the recruiter for this role"

## When NOT to use

- The user already has the contact info and wants to send a message (use `email-outreach`)
- The user wants to search for jobs, not people (use `job-search`)
- The user wants to look up a personal contact (this skill is for professional/recruiting contacts only)
- The contact information is needed for non-job-search purposes

## Instructions

### Step 1: Identify the target company and role

Determine what the user is looking for:
- Company name
- Specific role or department (if applicable)
- What type of contact they need (recruiter, hiring manager, HR)

If a saved job exists, fetch it for context:

```
web-fetch GET http://localhost:3001/api/jobs/:id
```

### Step 2: Check existing contacts

Before searching, check if contacts are already saved for this company:

```
web-fetch GET http://localhost:3001/api/contacts?company=CompanyName
```

If relevant contacts already exist, present them to the user and ask if they need additional ones.

### Step 3: Search Apollo.io

Apollo is the primary source for professional contact data.

1. Navigate to `https://app.apollo.io/` using the `browser` tool
2. Confirm the user is logged in; if not, notify the user to log in first
3. Use the People search:
   - Set Company filter to the target company name
   - Set Title filter to include relevant titles:
     - "Recruiter", "Talent Acquisition", "Technical Recruiter"
     - "Hiring Manager", "Engineering Manager", "VP Engineering"
     - "HR Manager", "People Operations"
   - Set Location to `preferences.locations` if applicable
4. From the results, extract for each contact:
   - Full name
   - Job title
   - Email address (if revealed/available)
   - LinkedIn profile URL
   - Phone number (if available and relevant)
5. Limit extraction to the top 5 most relevant contacts

### Step 4: Search LinkedIn

Supplement Apollo results with LinkedIn research.

1. Navigate to `https://www.linkedin.com/search/results/people/`
2. Search for the company name combined with titles like "recruiter" or "hiring manager"
3. Use filters:
   - Current Company: target company
   - Title: "Recruiter", "Talent Acquisition", "Hiring Manager", "[Department] Manager"
   - Location: `preferences.locations` (or broader if the company is fully remote)
4. From search results, extract:
   - Full name
   - Current title
   - LinkedIn profile URL
   - Connection degree (1st, 2nd, 3rd)
5. Note 1st-degree connections (can message directly) vs 2nd/3rd-degree
6. Do NOT click into profiles excessively -- LinkedIn may flag this as suspicious activity

### Step 5: Prioritize contacts

Rank found contacts by usefulness:

1. **Internal Technical Recruiter** at the company (best: they own the req)
2. **Hiring Manager** for the specific team/role (decision maker)
3. **Internal HR / Talent Acquisition** (general but still helpful)
4. **External Recruiter / Agency** with active postings for the company (less direct)
5. **Team members** in the target department (useful for referrals if connected)

Prefer contacts who:
- Are based in or relevant to `preferences.locations`
- Have recent activity (posted recently, active profile)
- Are 1st or 2nd-degree LinkedIn connections
- Have email addresses available

### Step 6: Save contacts

For each relevant contact found:

```
web-fetch POST http://localhost:3001/api/contacts
Content-Type: application/json

{
  "name": "Jane Smith",
  "title": "Technical Recruiter",
  "company": "Example Corp",
  "email": "jane.smith@example.com",
  "linkedin_url": "https://linkedin.com/in/janesmith",
  "phone": null,
  "source": "apollo",
  "connection_degree": 2,
  "priority": "high",
  "notes": "Recruiter for engineering roles, based in Toronto",
  "found_date": "2026-04-14"
}
```

### Step 7: Report to the user

Present the found contacts in priority order:

```
Contacts found at Example Corp:
1. Jane Smith - Technical Recruiter (jane.smith@example.com) [LinkedIn]
   Source: Apollo | Connection: 2nd degree | Priority: High
   
2. Bob Johnson - Engineering Manager (bjohnson@example.com) [LinkedIn]
   Source: LinkedIn | Connection: 3rd degree | Priority: Medium

Recommended action: Send outreach to Jane Smith first (internal recruiter).
```

Suggest next steps: use `email-outreach` to contact them, or note if LinkedIn messaging would be more appropriate.

## API Endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | /api/jobs/:id | Load job details for context |
| GET | /api/contacts?company=X | Check existing saved contacts |
| POST | /api/contacts | Save a newly found contact |

## Safety

- **Only collect publicly available professional information** -- do not attempt to circumvent privacy settings or access restricted data
- Do not scrape personal email addresses (Gmail, Yahoo, etc.) -- only collect work/professional emails
- Do not extract personal details beyond professional contact information (no home addresses, personal phone numbers, etc.)
- Limit LinkedIn browsing to avoid triggering rate limits: view no more than 15-20 profiles per session
- If Apollo.io shows contact info behind a credit/reveal wall, note the availability but do not spend credits without user approval
- Do not impersonate anyone or use deceptive methods to obtain contact information
- Respect "do not contact" signals on profiles
- If a contact's information seems outdated (e.g., they no longer work at the company), note this and skip
- Never store or expose sensitive personal information -- only professional contact details relevant to the job search
- Be transparent about intent if asked why you are reaching out; comply with local privacy norms for your region
