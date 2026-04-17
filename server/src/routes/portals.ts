import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db.js';

const router = Router();

type AtsType = 'greenhouse' | 'lever' | 'ashby' | 'bamboohr' | 'workday' | 'custom';

interface Portal {
  id: string;
  company: string;
  career_url: string | null;
  ats_type: AtsType | null;
  ats_slug: string | null;
  last_scanned_at: string | null;
  last_scan_status: string | null;
  last_scan_error: string | null;
  job_count: number;
  is_active: number;
  created_at: string;
}

interface ScanResult {
  scanned: number;
  new_jobs: number;
  updated_jobs: number;
  errors: string[];
}

interface NormalizedJob {
  title: string;
  location: string;
  url: string;
  description?: string;
  posted_at?: string;
}

// Detect ATS type from career URL
export function detectAts(url: string): { ats_type: AtsType; ats_slug: string | null } {
  const lower = url.toLowerCase();

  // Greenhouse — boards.greenhouse.io/{slug} or job-boards.greenhouse.io/{slug}
  const gh = lower.match(/(?:boards|job-boards)\.greenhouse\.io\/([a-z0-9-]+)/);
  if (gh) return { ats_type: 'greenhouse', ats_slug: gh[1] };

  // Lever — jobs.lever.co/{slug}
  const lever = lower.match(/jobs\.lever\.co\/([a-z0-9-]+)/);
  if (lever) return { ats_type: 'lever', ats_slug: lever[1] };

  // Ashby — jobs.ashbyhq.com/{slug} or {slug}.ashbyhq.com
  const ashby1 = lower.match(/jobs\.ashbyhq\.com\/([a-z0-9-]+)/);
  if (ashby1) return { ats_type: 'ashby', ats_slug: ashby1[1] };
  const ashby2 = lower.match(/\/\/([a-z0-9-]+)\.ashbyhq\.com/);
  if (ashby2) return { ats_type: 'ashby', ats_slug: ashby2[1] };

  // BambooHR — {slug}.bamboohr.com
  const bamboo = lower.match(/\/\/([a-z0-9-]+)\.bamboohr\.com/);
  if (bamboo) return { ats_type: 'bamboohr', ats_slug: bamboo[1] };

  // Workday — {tenant}.myworkdayjobs.com or {tenant}.wd*.myworkdayjobs.com
  if (lower.includes('myworkdayjobs.com') || lower.includes('workday.com')) {
    return { ats_type: 'workday', ats_slug: null };
  }

  return { ats_type: 'custom', ats_slug: null };
}

// Fetch jobs from the public API for each known ATS type
async function fetchGreenhouseJobs(slug: string): Promise<NormalizedJob[]> {
  const res = await fetch(
    `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`
  );
  if (!res.ok) throw new Error(`Greenhouse ${slug}: ${res.status}`);
  const data = (await res.json()) as {
    jobs: Array<{
      id: number;
      title: string;
      location: { name: string };
      absolute_url: string;
      content?: string;
      updated_at?: string;
    }>;
  };
  return (data.jobs || []).map((j) => ({
    title: j.title,
    location: j.location?.name || '',
    url: j.absolute_url,
    description: j.content ? stripHtml(j.content) : undefined,
    posted_at: j.updated_at,
  }));
}

async function fetchLeverJobs(slug: string): Promise<NormalizedJob[]> {
  const res = await fetch(`https://api.lever.co/v0/postings/${slug}?mode=json`);
  if (!res.ok) throw new Error(`Lever ${slug}: ${res.status}`);
  const data = (await res.json()) as Array<{
    id: string;
    text: string;
    categories?: { location?: string };
    hostedUrl: string;
    descriptionPlain?: string;
    createdAt?: number;
  }>;
  return data.map((j) => ({
    title: j.text,
    location: j.categories?.location || '',
    url: j.hostedUrl,
    description: j.descriptionPlain,
    posted_at: j.createdAt ? new Date(j.createdAt).toISOString() : undefined,
  }));
}

async function fetchAshbyJobs(slug: string): Promise<NormalizedJob[]> {
  const res = await fetch(
    `https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`
  );
  if (!res.ok) throw new Error(`Ashby ${slug}: ${res.status}`);
  const data = (await res.json()) as {
    jobs: Array<{
      id: string;
      title: string;
      location: string;
      jobUrl: string;
      descriptionPlain?: string;
      publishedDate?: string;
    }>;
  };
  return (data.jobs || []).map((j) => ({
    title: j.title,
    location: j.location || '',
    url: j.jobUrl,
    description: j.descriptionPlain,
    posted_at: j.publishedDate,
  }));
}

async function fetchBambooJobs(slug: string): Promise<NormalizedJob[]> {
  const res = await fetch(`https://${slug}.bamboohr.com/careers/list`);
  if (!res.ok) throw new Error(`BambooHR ${slug}: ${res.status}`);
  const data = (await res.json()) as {
    result: Array<{
      id: number | string;
      jobOpeningName: string;
      location?: { city?: string; state?: string; country?: string };
      jobOpeningStatus?: string;
      datePosted?: string;
    }>;
  };
  return (data.result || [])
    .filter((j) => !j.jobOpeningStatus || j.jobOpeningStatus === 'Open')
    .map((j) => {
      const loc = j.location
        ? [j.location.city, j.location.state, j.location.country]
            .filter(Boolean)
            .join(', ')
        : '';
      return {
        title: j.jobOpeningName,
        location: loc,
        url: `https://${slug}.bamboohr.com/careers/${j.id}`,
        posted_at: j.datePosted,
      };
    });
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchJobsForPortal(portal: Portal): Promise<NormalizedJob[]> {
  if (!portal.ats_slug && portal.ats_type !== 'workday') {
    throw new Error(`Portal "${portal.company}" has no ats_slug configured`);
  }
  switch (portal.ats_type) {
    case 'greenhouse':
      return fetchGreenhouseJobs(portal.ats_slug!);
    case 'lever':
      return fetchLeverJobs(portal.ats_slug!);
    case 'ashby':
      return fetchAshbyJobs(portal.ats_slug!);
    case 'bamboohr':
      return fetchBambooJobs(portal.ats_slug!);
    case 'workday':
      throw new Error('Workday has no public API — use the portal-scanner skill for browser automation');
    default:
      throw new Error(`ATS type "${portal.ats_type}" has no API integration — use the portal-scanner skill`);
  }
}

async function scanPortal(portalId: string): Promise<ScanResult> {
  const db = getDb();
  const portal = db.prepare('SELECT * FROM portals WHERE id = ?').get(portalId) as
    | Portal
    | undefined;
  if (!portal) throw new Error('Portal not found');

  const result: ScanResult = { scanned: 0, new_jobs: 0, updated_jobs: 0, errors: [] };
  const now = new Date().toISOString();

  try {
    const jobs = await fetchJobsForPortal(portal);
    result.scanned = jobs.length;

    const upsert = db.transaction((items: NormalizedJob[]) => {
      const source = `portal:${portal.company}`;
      const findByUrl = db.prepare('SELECT id FROM jobs WHERE url = ?');
      const update = db.prepare(`
        UPDATE jobs SET
          title = COALESCE(?, title),
          location = COALESCE(?, location),
          description = COALESCE(?, description),
          posted_at = COALESCE(?, posted_at),
          source = ?
        WHERE id = ?
      `);
      const insert = db.prepare(`
        INSERT INTO jobs (id, title, company, location, url, description, source, posted_at, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new')
      `);

      for (const j of items) {
        if (!j.url) continue;
        const existing = findByUrl.get(j.url) as { id: string } | undefined;
        if (existing) {
          update.run(j.title, j.location, j.description ?? null, j.posted_at ?? null, source, existing.id);
          result.updated_jobs++;
        } else {
          insert.run(
            uuidv4(),
            j.title,
            portal.company,
            j.location,
            j.url,
            j.description ?? null,
            source,
            j.posted_at ?? null
          );
          result.new_jobs++;
        }
      }
    });

    upsert(jobs);

    db.prepare(
      `UPDATE portals SET last_scanned_at = ?, last_scan_status = 'ok', last_scan_error = NULL, job_count = ? WHERE id = ?`
    ).run(now, jobs.length, portalId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    result.errors.push(msg);
    db.prepare(
      `UPDATE portals SET last_scanned_at = ?, last_scan_status = 'error', last_scan_error = ? WHERE id = ?`
    ).run(now, msg, portalId);
  }

  return result;
}

// GET /api/portals
router.get('/', (_req: Request, res: Response) => {
  try {
    const db = getDb();
    const portals = db
      .prepare('SELECT * FROM portals ORDER BY company COLLATE NOCASE ASC')
      .all();
    res.json(portals);
  } catch (err) {
    console.error('Error fetching portals:', err);
    res.status(500).json({ error: 'Failed to fetch portals' });
  }
});

// POST /api/portals — add company portal, auto-detect ATS type from URL
router.post('/', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const { company, career_url, ats_type: inputType, ats_slug: inputSlug, is_active } = req.body;

    if (!company || typeof company !== 'string') {
      res.status(400).json({ error: 'company is required' });
      return;
    }

    let ats_type: AtsType | null = inputType || null;
    let ats_slug: string | null = inputSlug || null;

    if (career_url && !ats_type) {
      const detected = detectAts(career_url);
      ats_type = detected.ats_type;
      ats_slug = ats_slug || detected.ats_slug;
    }

    const id = uuidv4();
    db.prepare(`
      INSERT INTO portals (id, company, career_url, ats_type, ats_slug, is_active)
      VALUES (?, ?, ?, ?, ?, COALESCE(?, 1))
    `).run(id, company, career_url || null, ats_type, ats_slug, is_active);

    const portal = db.prepare('SELECT * FROM portals WHERE id = ?').get(id);
    res.status(201).json(portal);
  } catch (err) {
    console.error('Error creating portal:', err);
    res.status(500).json({ error: 'Failed to create portal' });
  }
});

// PATCH /api/portals/:id
router.patch('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM portals WHERE id = ?').get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Portal not found' });
      return;
    }

    const fields = ['company', 'career_url', 'ats_type', 'ats_slug', 'is_active'];
    const updates: string[] = [];
    const values: unknown[] = [];

    for (const field of fields) {
      if (req.body[field] !== undefined) {
        updates.push(`${field} = ?`);
        values.push(req.body[field]);
      }
    }

    if (updates.length === 0) {
      res.status(400).json({ error: 'No fields to update' });
      return;
    }

    values.push(req.params.id);
    db.prepare(`UPDATE portals SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    const updated = db.prepare('SELECT * FROM portals WHERE id = ?').get(req.params.id);
    res.json(updated);
  } catch (err) {
    console.error('Error updating portal:', err);
    res.status(500).json({ error: 'Failed to update portal' });
  }
});

// DELETE /api/portals/:id
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const result = db.prepare('DELETE FROM portals WHERE id = ?').run(req.params.id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Portal not found' });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    console.error('Error deleting portal:', err);
    res.status(500).json({ error: 'Failed to delete portal' });
  }
});

// POST /api/portals/detect — preview ATS detection for a URL without saving
router.post('/detect', (req: Request, res: Response) => {
  const { url } = req.body;
  if (!url || typeof url !== 'string') {
    res.status(400).json({ error: 'url is required' });
    return;
  }
  res.json(detectAts(url));
});

// POST /api/portals/:id/scan
router.post('/:id/scan', async (req: Request, res: Response) => {
  try {
    const result = await scanPortal(String(req.params.id));
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Error scanning portal:', msg);
    res.status(500).json({ error: msg });
  }
});

// POST /api/portals/scan-all — scan every active portal
router.post('/scan-all', async (_req: Request, res: Response) => {
  try {
    const db = getDb();
    const portals = db
      .prepare('SELECT id FROM portals WHERE is_active = 1')
      .all() as Array<{ id: string }>;

    const results: Record<string, ScanResult> = {};
    let totalNew = 0;
    let totalUpdated = 0;

    for (const p of portals) {
      const r = await scanPortal(p.id);
      results[p.id] = r;
      totalNew += r.new_jobs;
      totalUpdated += r.updated_jobs;
    }

    res.json({
      portals_scanned: portals.length,
      total_new_jobs: totalNew,
      total_updated_jobs: totalUpdated,
      results,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Error scanning all portals:', msg);
    res.status(500).json({ error: msg });
  }
});

export default router;
