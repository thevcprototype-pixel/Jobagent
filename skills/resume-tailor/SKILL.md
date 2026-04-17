---
name: resume-tailor
title: Resume Tailor
description: Adjust resume content to better match a specific job posting while preserving accuracy
category: authoring
plugin: generic
estimated_runtime_min: 3
inputs:
  - key: job_id
    label: Job ID
    type: string
    required: true
    placeholder: id from /jobs
  - key: base_resume_id
    label: Base resume
    type: string
    placeholder: optional — defaults to active resume
  - key: emphasis
    label: Emphasis
    type: select
    options: [keywords, narrative, balanced]
    default: balanced
outputs:
  - resumes
safety:
  - Never fabricate skills, employment history, or credentials
  - Reorder + rephrase existing content only
  - Surface diff to user before saving as a new version
---

## When to use

- The user asks to tailor or customize their resume for a specific job
- A workflow triggers resume tailoring before an application step
- The user wants to optimize their resume for a particular role or company
- The user asks "how well does my resume match this job?"

## When NOT to use

- The user wants to write a resume from scratch (this skill only adjusts an existing resume)
- The user wants to apply without tailoring (use `job-apply` directly)
- The user wants to fabricate or significantly exaggerate their qualifications
- The job description is unavailable or too vague to tailor against

## Instructions

### Step 1: Load the base resume

Fetch the user's current active resume:

```
web-fetch GET http://localhost:3001/api/resumes/active
```

This returns the resume content (structured JSON or raw text) and the file path to the document. Parse and understand:
- Contact information
- Summary/objective statement
- Work experience (company, title, dates, bullet points)
- Education
- Skills list
- Certifications
- Projects

### Step 2: Load the target job description

If the user provides a job URL, navigate to it with the `browser` tool and extract the full description. If referencing a saved job:

```
web-fetch GET http://localhost:3001/api/jobs/:id
```

From the job description, identify:
- **Required skills**: Technical skills, tools, frameworks explicitly listed as required
- **Preferred skills**: Nice-to-have qualifications
- **Key responsibilities**: What the role involves day-to-day
- **Industry keywords**: Domain-specific terminology (e.g., "agile", "CI/CD", "stakeholder management")
- **Seniority signals**: Years of experience expected, leadership language
- **Soft skills**: Communication, teamwork, problem-solving mentions

### Step 3: Analyze the match

Compare the user's resume against the job requirements:

1. **Skill overlap**: Which required and preferred skills does the user already have listed?
2. **Missing keywords**: Which important terms from the job description are absent from the resume but the user likely possesses (based on their experience)?
3. **Emphasis gaps**: Are the user's most relevant experiences buried or under-emphasized?
4. **Order optimization**: Could reordering bullet points or sections improve relevance?

#### Use the keyword extraction endpoint

Ask the server for ranked keywords from the job description vs. the active resume:

```
web-fetch GET http://localhost:3001/api/jobs/:id/keywords?top=20
```

Response shape:
```json
{
  "keywords": ["kubernetes", "terraform", "ci/cd", "go", "postgres", ...],
  "matched": ["kubernetes", "go", "postgres"],
  "missing": ["terraform", "ci/cd"]
}
```

- **Matched** keywords already appear in the resume — make sure they aren't buried
- **Missing** keywords are candidates for *ethical injection*: only add them if the user has demonstrably used that tool/skill based on their existing experience (e.g., they describe building pipelines — CI/CD is fair)
- Never add a missing keyword the user has not actually used — that is fabrication

### Step 3.5: ATS safety pre-check

Before tailoring further, verify the base resume text is ATS-safe:

```
web-fetch POST http://localhost:3001/api/ats/check
Content-Type: application/json

{ "text": "<resume raw text>" }
```

Response tells you:
- `needs_normalization`: true if the resume has smart quotes, em-dashes, fancy bullets, or zero-width characters that will corrupt ATS parsing
- `banned_phrases_found`: list of banned buzzwords detected (e.g., "passionate about", "proven track record", "synergy")

If issues are found, normalize the text and rephrase the banned phrases during tailoring in Step 4.

### Step 4: Make adjustments

Apply ONLY the following types of changes:

#### Allowed adjustments
- **Reorder bullet points** within a job entry to put the most relevant ones first
- **Reorder the skills list** to lead with skills mentioned in the job description
- **Adjust the summary/objective** to reference the target role type and key qualifications
- **Add keywords** the user demonstrably has (e.g., if they used React at a job but didn't list it explicitly, it can be added to the skills section)
- **Rephrase bullet points** to incorporate job description terminology while keeping the same factual content (e.g., change "built web apps" to "developed full-stack web applications" if the job uses that phrasing)
- **Emphasize relevant projects** by expanding slightly on details that match the job
- **Adjust section order** if the job emphasizes education or certifications more than typical

#### NEVER do the following
- Add skills, tools, or technologies the user has never used
- Invent or fabricate work experience, projects, or achievements
- Change job titles, company names, or dates of employment
- Add certifications or degrees the user does not have
- Inflate metrics or results (e.g., changing "improved performance by 15%" to "50%")
- Remove truthful information to hide gaps or irrelevant experience
- Copy phrases verbatim from the job description into experience bullet points in a way that misrepresents the user's actual work

### Step 5: Generate the tailored version

Produce the adjusted resume content. Clearly note what was changed and why:

```
Changes made:
1. Reordered skills section to lead with Python, AWS, Docker (mentioned as required)
2. Adjusted summary to reference "cloud infrastructure" (key theme in JD)
3. Moved S3/Lambda project bullet points to top of most recent role
4. Rephrased "made dashboards" to "developed data visualization dashboards"
5. Replaced "passionate about engineering" with "deeply engaged with engineering problems" (banned phrase)
```

#### ATS normalization pass

Before saving, run the generated text through the ATS normalization endpoint:

```
web-fetch POST http://localhost:3001/api/ats/normalize
Content-Type: application/json

{ "text": "<tailored resume text>" }
```

The response returns:
- `normalized`: text with smart quotes, em-dashes, ligatures, fancy bullets, zero-width characters replaced or stripped
- `banned_phrases_found`: any remaining banned phrases that slipped through

Use the `normalized` string when saving. Iterate if `banned_phrases_found` is non-empty — rephrase and run the endpoint again.

### Step 6: Save the tailored resume

Save the tailored version linked to the specific job:

```
web-fetch PUT http://localhost:3001/api/resumes/tailored
Content-Type: application/json

{
  "job_id": 123,
  "base_resume_id": "active",
  "content": { ... },
  "changes_summary": "Reordered skills, adjusted summary for cloud focus, emphasized AWS experience",
  "match_score": 78,
  "created_at": "2026-04-14"
}
```

Include a `match_score` (0-100) estimating how well the tailored resume aligns with the job requirements.

### Step 7: Report to the user

Present:
- The list of changes made (and why)
- The estimated match score
- Any gaps that cannot be addressed by tailoring (e.g., "The job requires 5 years of Kubernetes experience; your resume shows 2 years -- this cannot be adjusted")
- Recommendation on whether to proceed with the application

## API Endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | /api/resumes/active | Load the user's base resume |
| GET | /api/jobs/:id | Load the target job description |
| GET | /api/jobs/:id/keywords | Extract ranked keywords vs. active resume |
| POST | /api/ats/check | Check text for normalization issues + banned phrases |
| POST | /api/ats/normalize | Apply ATS-safe normalization to text |
| PUT | /api/resumes/tailored | Save the tailored resume version |

## Safety

- **NEVER fabricate experience, skills, or qualifications** -- this is the most critical rule
- Changes must be cosmetic and organizational, not substantive misrepresentations
- Always show the user what was changed before saving
- If the job is a very poor match (match score below 30), advise the user rather than forcing a tailored version
- Do not remove content that might be relevant to other applications -- the tailored version is a copy, not a replacement
- Preserve the original resume format and styling as closely as possible
- If the user's resume is already a strong match (score above 85), recommend applying without changes to avoid over-optimization
