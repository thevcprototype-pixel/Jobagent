# JobAgent - OpenClaw Job Search & Apply Agent

## Project Structure

```
/
├── dashboard/          # React + Vite frontend (port 5173)
│   └── src/
│       ├── api/        # API client (client.ts)
│       ├── components/ # Sidebar, StatCard, StatusBadge, Modal, EmptyState
│       └── pages/      # Dashboard, Jobs, Applications, Resumes, Contacts, Preferences, Workflows, SkillsDoc
├── server/             # Express + TypeScript backend (port 3001)
│   └── src/
│       ├── db.ts       # SQLite setup (WAL mode, better-sqlite3)
│       ├── index.ts    # Express app entry
│       ├── routes/     # REST endpoints: jobs, applications, resumes, preferences, contacts, outreach, workflows, skills-doc, portals, analytics
│       └── services/   # llm-client, resume-parser, job-scorer, analytics, ats-adapters, urgency
├── skills/             # 11 OpenClaw browser automation skills (SKILL.md each)
│   ├── job-search/     # Multi-board search (LinkedIn, Indeed, eluta, Job Bank, etc.)
│   ├── job-apply/      # Form filling + submission
│   ├── job-tracker/    # Pipeline tracking + status reports
│   ├── resume-tailor/  # JD-matched resume customization (no fabrication)
│   ├── follow-up/      # Timed follow-up messages
│   ├── contact-finder/ # Recruiter/hiring manager discovery
│   ├── email-outreach/ # Cold outreach drafting
│   ├── liveness-checker/ # Detects expired/ghost postings
│   ├── portal-scanner/ # ATS (Greenhouse/Lever/Ashby) portal discovery
│   ├── update-docs/    # Docs maintenance
│   └── workflow-runner/# Multi-skill orchestration (daily-hunt, full-pipeline, etc.)
├── storage/            # Runtime data (resumes/, jobs.db)
└── docs/               # SETUP.md, SKILLS.md, WORKFLOWS.md
```

## Tech Stack

- **Frontend:** React 18, React Router 6, React Query 5, Tailwind CSS 4, Lucide icons, Vite 6
- **Backend:** Node.js, Express 4, TypeScript, better-sqlite3, multer, pdf-parse
- **LLM:** OpenAI-compatible API (Ollama, LM Studio, or cloud)
- **Browser Automation:** OpenClaw with local LLM
- **Target Region:** Configured via `preferences.locations` (region-agnostic)

## Commands

```bash
npm run setup          # Install all dependencies
npm run dev            # Start both server (3001) and dashboard (5173)
npm run dev:server     # Server only
npm run dev:dashboard  # Dashboard only
npm run build          # Build dashboard for production
```

## Database

SQLite with WAL journaling at `storage/jobs.db`. Tables: `jobs`, `applications`, `resumes`, `preferences`, `contacts`, `outreach`, `skills_doc`, `portals`.

## API Routes

All routes prefixed with `/api/`:
- `GET|POST|PATCH|DELETE /jobs` - Job listings CRUD
- `GET|POST|PATCH /applications` - Application pipeline
- `GET|POST|DELETE /resumes` + `/resumes/upload`, `/resumes/active`, `/resumes/:id/activate`
- `GET|PUT /preferences` - Key-value config store
- `GET|POST|PATCH|DELETE /contacts` - Recruiter contacts
- `GET|POST|PATCH /outreach` - Outreach records
- `GET|POST /workflows` - Workflow trigger + status
- `GET|PUT /skills-doc` - Skills reference
- `GET|POST|PATCH|DELETE /portals` + `/portals/detect`, `/portals/:id/scan`, `/portals/scan-all` - ATS portal tracking
- `GET /analytics/*` - Score stats, archetype breakdown, funnel, readiness

## Design Conventions

- Dark theme: zinc-900 bg, zinc text scale, blue-600 accents
- Clean, minimal, modern UI (no slop, no unnecessary decoration)
- Icons: Lucide React, 18px, 1.75px stroke
- Sidebar nav with active state (blue-400 text, blue-500 left border)

## Safety Rules

- Never fabricate resume content or skills
- Daily application hard limit (default 15)
- Max 2 follow-ups per application
- Rate limit page navigations (2-3s between)
- CAPTCHA detection pauses workflows
- User approval gates before applying (unless auto_apply=true)
- Never create accounts on behalf of user

## Key Patterns

- Skills are SKILL.md files that instruct the LLM agent on browser automation tasks
- Workflows chain multiple skills in sequence with checkpoints
- Resume tailoring reorders/rephrases existing content using JD keywords (ethical approach)
- Jobs are upserted by URL to prevent duplicates
- Applications track full lifecycle: saved -> applied -> follow_up_sent -> interviewing -> offered/rejected/withdrawn
