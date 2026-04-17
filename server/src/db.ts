import Database from 'better-sqlite3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DB_PATH = path.resolve(__dirname, '../../storage/jobs.db');

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (db) return db;

  // Ensure storage directory exists
  const storageDir = path.dirname(DB_PATH);
  if (!fs.existsSync(storageDir)) {
    fs.mkdirSync(storageDir, { recursive: true });
  }

  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  initTables(db);
  migrateSchema(db);
  seedDefaults(db);

  return db;
}

export function getPreference(key: string): string {
  const row = getDb()
    .prepare('SELECT value FROM preferences WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row?.value ?? '';
}

export function closeDb(): void {
  if (db) {
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      // best-effort checkpoint
    }
    db.close();
    db = null;
  }
}

function initTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      title TEXT,
      company TEXT,
      location TEXT,
      salary TEXT,
      url TEXT UNIQUE,
      description TEXT,
      source TEXT,
      skills TEXT,
      posted_at TEXT,
      discovered_at TEXT DEFAULT CURRENT_TIMESTAMP,
      status TEXT DEFAULT 'new',
      fit_score REAL,
      score_breakdown TEXT,
      scored_at TEXT,
      is_live TEXT DEFAULT 'unknown',
      liveness_checked_at TEXT,
      ghost_signals TEXT
    );

    CREATE TABLE IF NOT EXISTS resumes (
      id TEXT PRIMARY KEY,
      filename TEXT,
      content TEXT,
      raw_text TEXT,
      skills TEXT,
      is_active INTEGER DEFAULT 0,
      is_tailored INTEGER DEFAULT 0,
      tailored_for_job_id TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      job_id TEXT REFERENCES jobs(id),
      resume_id TEXT REFERENCES resumes(id),
      cover_letter TEXT,
      status TEXT DEFAULT 'applied',
      applied_at TEXT DEFAULT CURRENT_TIMESTAMP,
      follow_up_at TEXT,
      follow_up_count INTEGER DEFAULT 0,
      last_follow_up_at TEXT,
      notes TEXT,
      response TEXT,
      urgency TEXT DEFAULT 'normal',
      stage_changed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS preferences (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY,
      name TEXT,
      title TEXT,
      company TEXT,
      email TEXT,
      linkedin_url TEXT,
      source TEXT,
      discovered_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS outreach (
      id TEXT PRIMARY KEY,
      contact_id TEXT REFERENCES contacts(id),
      job_id TEXT,
      type TEXT,
      subject TEXT,
      body TEXT,
      sent_at TEXT DEFAULT CURRENT_TIMESTAMP,
      status TEXT DEFAULT 'sent'
    );

    CREATE TABLE IF NOT EXISTS skills_doc (
      id TEXT PRIMARY KEY,
      content TEXT,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS portals (
      id TEXT PRIMARY KEY,
      company TEXT NOT NULL,
      career_url TEXT,
      ats_type TEXT,
      ats_slug TEXT,
      last_scanned_at TEXT,
      last_scan_status TEXT,
      last_scan_error TEXT,
      job_count INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      skill TEXT NOT NULL,
      workflow TEXT,
      status TEXT NOT NULL,
      status_detail TEXT,
      task_description TEXT,
      params_json TEXT,
      pid INTEGER,
      started_at TEXT,
      finished_at TEXT,
      error TEXT,
      steps_taken INTEGER DEFAULT 0,
      stats_json TEXT,
      final_url TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_agent_runs_status
      ON agent_runs(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_runs_skill
      ON agent_runs(skill, created_at DESC);

    CREATE TABLE IF NOT EXISTS agent_run_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
      ts TEXT DEFAULT CURRENT_TIMESTAMP,
      event_type TEXT NOT NULL,
      payload_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_agent_run_events_run
      ON agent_run_events(run_id, id);

    CREATE TABLE IF NOT EXISTS run_lessons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      skill TEXT NOT NULL,
      run_id TEXT,
      kind TEXT NOT NULL,
      lesson TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_run_lessons_skill
      ON run_lessons(skill, created_at DESC);
  `);
}

function migrateSchema(db: Database.Database): void {
  // Add scoring columns if they don't exist (for existing databases)
  const cols = db.prepare("PRAGMA table_info(jobs)").all() as Array<{ name: string }>;
  const colNames = new Set(cols.map((c) => c.name));

  if (!colNames.has('fit_score')) {
    db.exec('ALTER TABLE jobs ADD COLUMN fit_score REAL');
  }
  if (!colNames.has('score_breakdown')) {
    db.exec('ALTER TABLE jobs ADD COLUMN score_breakdown TEXT');
  }
  if (!colNames.has('scored_at')) {
    db.exec('ALTER TABLE jobs ADD COLUMN scored_at TEXT');
  }
  if (!colNames.has('is_live')) {
    db.exec("ALTER TABLE jobs ADD COLUMN is_live TEXT DEFAULT 'unknown'");
  }
  if (!colNames.has('liveness_checked_at')) {
    db.exec('ALTER TABLE jobs ADD COLUMN liveness_checked_at TEXT');
  }
  if (!colNames.has('ghost_signals')) {
    db.exec('ALTER TABLE jobs ADD COLUMN ghost_signals TEXT');
  }

  const appCols = db.prepare("PRAGMA table_info(applications)").all() as Array<{ name: string }>;
  const appColNames = new Set(appCols.map((c) => c.name));

  if (!appColNames.has('urgency')) {
    db.exec("ALTER TABLE applications ADD COLUMN urgency TEXT DEFAULT 'normal'");
  }
  if (!appColNames.has('stage_changed_at')) {
    db.exec('ALTER TABLE applications ADD COLUMN stage_changed_at TEXT');
    // Backfill existing rows using applied_at so urgency math works immediately
    db.exec('UPDATE applications SET stage_changed_at = applied_at WHERE stage_changed_at IS NULL');
  }
  if (!appColNames.has('rejection_reason')) {
    db.exec('ALTER TABLE applications ADD COLUMN rejection_reason TEXT');
  }
  if (!appColNames.has('days_to_response')) {
    db.exec('ALTER TABLE applications ADD COLUMN days_to_response INTEGER');
  }
  if (!colNames.has('archetype')) {
    db.exec('ALTER TABLE jobs ADD COLUMN archetype TEXT');
  }
}

function seedDefaults(db: Database.Database): void {
  const defaults: Record<string, string> = {
    job_titles: '',
    locations: 'Ontario, Canada',
    remote_preference: '',
    salary_min: '',
    keywords: '',
    excluded_companies: '',
    daily_apply_limit: '10',
    follow_up_days: '5',
    // Phase 5: global safety gate. When "true" every agent run is forced into
    // dry-run mode (no submissions, no irreversible actions) regardless of the
    // caller's request. Flip off only after you've validated approval gates.
    dry_run: 'true',
    llm_endpoint: 'http://localhost:11434/v1',
    llm_model: 'qwen2.5:7b',
    score_auto_skip: '2.5',
    score_min_apply: '3.5',
    score_priority_apply: '4.5',
    banned_phrases:
      'passionate about, proven track record, leveraged, synergy, think outside the box, go-getter, self-starter, hit the ground running, wear many hats, fast-paced environment, results-driven, detail-oriented',
  };

  const insert = db.prepare(
    'INSERT OR IGNORE INTO preferences (key, value) VALUES (?, ?)'
  );

  const seedTx = db.transaction(() => {
    for (const [key, value] of Object.entries(defaults)) {
      insert.run(key, value);
    }
  });

  seedTx();
}
