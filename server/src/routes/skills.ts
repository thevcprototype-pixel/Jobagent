import { Router, Request, Response } from 'express';

import { skillsRegistry } from '../services/skills-registry.js';
import { runWorker } from '../services/run-worker.js';

const router = Router();

// GET /api/skills — catalog with last-run summaries.
router.get('/', (_req: Request, res: Response) => {
  try {
    const skills = skillsRegistry.list();
    const lastRuns = skillsRegistry.lastRuns();
    res.json(
      skills.map((s) => ({
        name: s.name,
        path: s.path,
        mtime: s.mtime,
        frontmatter: s.frontmatter,
        last_run: lastRuns.get(s.name) ?? null,
      }))
    );
  } catch (err) {
    console.error('[skills] list failed:', err);
    res.status(500).json({ error: 'Failed to list skills' });
  }
});

// GET /api/skills/:name — full skill (frontmatter + markdown body).
router.get('/:name', (req: Request, res: Response) => {
  const name = String(req.params.name);
  const skill = skillsRegistry.read(name);
  if (!skill) {
    res.status(404).json({ error: 'skill not found' });
    return;
  }
  const lastRuns = skillsRegistry.lastRuns();
  res.json({
    ...skill,
    last_run: lastRuns.get(skill.name) ?? null,
  });
});

// PATCH /api/skills/:name — update body and/or frontmatter.
router.patch('/:name', (req: Request, res: Response) => {
  try {
    const name = String(req.params.name);
    const { body, frontmatter } = req.body ?? {};

    let updated = skillsRegistry.read(name);
    if (!updated) {
      res.status(404).json({ error: 'skill not found' });
      return;
    }
    if (frontmatter && typeof frontmatter === 'object') {
      updated = skillsRegistry.writeFrontmatter(name, frontmatter);
    }
    if (typeof body === 'string') {
      updated = skillsRegistry.writeBody(name, body);
    }
    res.json(updated);
  } catch (err) {
    console.error('[skills] patch failed:', err);
    res.status(500).json({ error: 'Failed to update skill' });
  }
});

// POST /api/skills/:name/run — kick off a run for this skill.
router.post('/:name/run', async (req: Request, res: Response) => {
  try {
    const name = String(req.params.name);
    const skill = skillsRegistry.read(name);
    if (!skill) {
      res.status(404).json({ error: 'skill not found' });
      return;
    }
    const { params, task_description, max_steps, dry_run, awaiting_approval } =
      req.body ?? {};

    const run = await runWorker.start({
      skill: skill.name,
      plugin: skill.frontmatter.plugin,
      params: params && typeof params === 'object' ? params : undefined,
      taskDescription:
        typeof task_description === 'string' ? task_description : undefined,
      dryRun: typeof dry_run === 'boolean' ? dry_run : undefined,
      maxSteps: typeof max_steps === 'number' ? max_steps : undefined,
      awaitingApproval: !!awaiting_approval,
    });
    res.status(201).json(run);
  } catch (err) {
    console.error('[skills] run failed:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to run skill',
    });
  }
});

export default router;
