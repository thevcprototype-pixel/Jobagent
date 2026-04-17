---
name: update-docs
title: Update Docs
description: Updates CLAUDE.md and README.md to reflect the current state of the project. Use this skill whenever the user says "/update-docs", asks to update project documentation, or at the end of any session where code structure changed (new skills, routes, pages, dependencies, or config). Also trigger when the user mentions syncing docs, refreshing the readme, or keeping documentation current.
category: maintenance
plugin: generic
estimated_runtime_min: 2
inputs: []
outputs:
  - docs
safety:
  - Never overwrite user-authored sections without surfacing a diff
  - Read-only on jobs/applications data
---

# Update Docs

Keep CLAUDE.md and README.md in sync with the actual project state. These files are the single source of truth for anyone (human or AI) working in this repo.

## When to run

- User invokes `/update-docs`
- End of a session where structural changes were made (new files, new skills, new routes, new dependencies, renamed or removed modules)
- User asks to "update docs", "refresh readme", "sync documentation", etc.

## Process

### 1. Scan the project

Read these sources to build a current picture:

```
# Structure
ls /dashboard/src/pages/
ls /dashboard/src/components/
ls /server/src/routes/
ls /server/src/services/
ls /skills/

# Config & dependencies
Read package.json (root, server, dashboard)
Read .env.example
Read server/src/db.ts (for table schemas)
Read server/src/index.ts (for middleware/route registration)
Read dashboard/src/App.tsx (for routing)

# Skills
Read each skills/*/SKILL.md (just the frontmatter + first paragraph is enough)
```

### 2. Read existing docs

Read the current CLAUDE.md and README.md from the project root.

### 3. Diff and update

Compare what you found against what the docs say. Only update sections where the reality has diverged from the documentation. Typical changes:

- **New or removed skill** → update the skills list in both files, update the project structure tree in CLAUDE.md
- **New or removed API route** → update the API Routes section in CLAUDE.md
- **New or removed dashboard page/component** → update the project structure tree and any UI feature descriptions
- **Dependency changes** → update tech stack sections if a major framework was added/removed/upgraded
- **New npm scripts** → update the Commands section in CLAUDE.md
- **Database schema changes** → update the Database section in CLAUDE.md
- **New workflow** → update the Workflows section in README.md

### 4. Writing rules

- Preserve the existing section structure and formatting style — don't reorganize
- Don't add commentary or changelog entries, just update the facts
- Keep descriptions concise (match the tone of existing content)
- If nothing changed, say so and don't touch the files
- Use Edit tool for surgical updates rather than rewriting entire files

### 5. Report

After updating, briefly tell the user what changed:

```
Updated CLAUDE.md:
- Added `scoring` to API Routes
- Added `ScorePage` to project structure

Updated README.md:
- Added `job-scorer` to Skills table

No other changes needed.
```

If nothing changed: "Docs are already up to date — no changes needed."
