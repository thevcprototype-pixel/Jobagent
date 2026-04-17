const BASE = "/api";

async function request<T>(
  path: string,
  options?: RequestInit
): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...options?.headers },
    ...options,
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${res.status}: ${body}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

// ── Jobs ──────────────────────────────────────────────

export interface ScoreBreakdown {
  skill_match: number;
  seniority_fit: number;
  location_fit: number;
  salary_fit: number;
  legitimacy: number;
  overall: number;
}

export interface Job {
  id: string;
  title: string;
  company: string;
  location: string;
  source: string;
  status: string;
  url?: string;
  description?: string;
  salary?: string;
  posted_at?: string;
  created_at: string;
  fit_score?: number;
  score_breakdown?: string; // JSON string of ScoreBreakdown
  scored_at?: string;
  is_live?: "active" | "expired" | "suspicious" | "unknown";
  liveness_checked_at?: string;
  ghost_signals?: string; // JSON string of string[]
}

export interface JobStats {
  total: number;
  new: number;
  saved: number;
  applied: number;
  rejected: number;
  skipped: number;
}

export const fetchJobs = (params?: Record<string, string>) => {
  const qs = params ? "?" + new URLSearchParams(params).toString() : "";
  return request<Job[]>(`/jobs${qs}`);
};
export const fetchJob = (id: string) => request<Job>(`/jobs/${id}`);
export const createJob = (data: Partial<Job>) =>
  request<Job>("/jobs", { method: "POST", body: JSON.stringify(data) });
export const updateJob = (id: string, data: Partial<Job>) =>
  request<Job>(`/jobs/${id}`, { method: "PATCH", body: JSON.stringify(data) });
export const deleteJob = (id: string) =>
  request<void>(`/jobs/${id}`, { method: "DELETE" });
export const fetchJobStats = () => request<JobStats>("/jobs/stats/summary");

// ── Scoring ──────────────────────────────────────────

export interface ScoreResult {
  job: Job;
  breakdown: ScoreBreakdown;
}

export interface ScoreBatchResult {
  scored: number;
  results: Record<string, ScoreBreakdown>;
}

export interface ScoreStats {
  avg_score: number | null;
  scored_count: number;
  unscored_new: number;
  top_matches: Job[];
}

export const scoreJob = (id: string) =>
  request<ScoreResult>(`/jobs/${id}/score`, { method: "POST" });
export const scoreJobsBatch = (jobIds: string[]) =>
  request<ScoreBatchResult>("/jobs/score-batch", {
    method: "POST",
    body: JSON.stringify({ job_ids: jobIds }),
  });
export const fetchScoreStats = () => request<ScoreStats>("/jobs/scores/stats");

// ── Liveness ─────────────────────────────────────────

export interface LivenessResult {
  is_live: "active" | "expired" | "suspicious" | "unknown";
  ghost_signals: string[];
  checked_at: string;
}

export const checkLiveness = (id: string) =>
  request<{ job: Job; liveness: LivenessResult }>(`/jobs/${id}/liveness`, {
    method: "POST",
  });
export const checkLivenessBatch = (jobIds: string[]) =>
  request<{ checked: number; results: Record<string, LivenessResult> }>(
    "/jobs/liveness-batch",
    {
      method: "POST",
      body: JSON.stringify({ job_ids: jobIds }),
    }
  );

// ── ATS ──────────────────────────────────────────────

export interface KeywordResult {
  keywords: string[];
  matched: string[];
  missing: string[];
}

export interface BannedPhraseHit {
  phrase: string;
  count: number;
}

export interface AtsCheckResult {
  has_issues: boolean;
  needs_normalization: boolean;
  banned_phrases_found: BannedPhraseHit[];
  char_diff: number;
}

export const fetchJobKeywords = (id: string, top = 20) =>
  request<KeywordResult>(`/jobs/${id}/keywords?top=${top}`);
export const normalizeForAts = (text: string) =>
  request<{ normalized: string; banned_phrases_found: BannedPhraseHit[] }>(
    "/ats/normalize",
    { method: "POST", body: JSON.stringify({ text }) }
  );
export const checkAts = (text: string) =>
  request<AtsCheckResult>("/ats/check", {
    method: "POST",
    body: JSON.stringify({ text }),
  });

// ── Resumes ───────────────────────────────────────────

export interface Resume {
  id: string;
  filename: string;
  is_active: number;
  raw_text?: string;
  skills?: string;
  created_at: string;
}

export const fetchResumes = () => request<Resume[]>("/resumes");
export const fetchActiveResume = () => request<Resume>("/resumes/active");
export const uploadResume = (file: File) => {
  const form = new FormData();
  form.append("resume", file);
  return fetch(`${BASE}/resumes/upload`, { method: "POST", body: form }).then(
    async (res) => {
      if (!res.ok) throw new Error(await res.text());
      return res.json() as Promise<Resume>;
    }
  );
};
export const activateResume = (id: string) =>
  request<Resume>(`/resumes/${id}/activate`, { method: "PATCH" });
export const deleteResume = (id: string) =>
  request<void>(`/resumes/${id}`, { method: "DELETE" });

// ── Applications ──────────────────────────────────────

export type Urgency = "low" | "normal" | "high" | "overdue";

export interface Application {
  id: string;
  job_id: string;
  job_title?: string;
  job_company?: string;
  status: string;
  applied_at: string;
  follow_up_at?: string;
  follow_up_count?: number;
  last_follow_up_at?: string;
  stage_changed_at?: string;
  urgency?: Urgency;
  notes?: string;
  response?: string;
}

export interface ApplicationStats {
  by_status: Record<string, number>;
  weekly_trend: Array<{ week: string; count: number }>;
  urgency: Record<Urgency, number>;
  overdue: number;
  due_today: number;
}

export const fetchApplications = (params?: Record<string, string>) => {
  const qs = params ? "?" + new URLSearchParams(params).toString() : "";
  return request<Application[]>(`/applications${qs}`);
};
export const fetchApplication = (id: string) =>
  request<Application>(`/applications/${id}`);
export const createApplication = (data: Partial<Application>) =>
  request<Application>("/applications", {
    method: "POST",
    body: JSON.stringify(data),
  });
export const updateApplication = (id: string, data: Partial<Application>) =>
  request<Application>(`/applications/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
export const fetchApplicationStats = () =>
  request<ApplicationStats>("/applications/stats/summary");
export const fetchApplicationsByUrgency = () =>
  request<Application[]>("/applications/urgency");

// ── Preferences ───────────────────────────────────────

export interface Preferences {
  job_titles?: string;
  locations?: string;
  remote_preference?: string;
  salary_min?: number;
  keywords?: string;
  excluded_companies?: string;
  daily_apply_limit?: number;
  follow_up_days?: number;
  llm_endpoint?: string;
  llm_model?: string;
  dry_run?: string;
  [key: string]: string | number | undefined;
}

export interface BrowserProfileInfo {
  path: string;
  profile: string;
  exists: boolean;
  size_bytes: number;
  file_count: number;
}

export const fetchBrowserProfile = () =>
  request<BrowserProfileInfo>("/preferences/system/browser-profile");
export const clearBrowserProfile = () =>
  request<{ cleared: boolean; path: string; reason?: string }>(
    "/preferences/system/browser-profile",
    { method: "DELETE" }
  );

export const fetchPreferences = () =>
  request<Preferences>("/preferences");
export const updatePreferences = (data: Preferences) =>
  request<Preferences>("/preferences", {
    method: "PUT",
    body: JSON.stringify(data),
  });
export const updatePreference = (key: string, value: string | number) =>
  request<Preferences>(`/preferences/${key}`, {
    method: "PUT",
    body: JSON.stringify({ value }),
  });

// ── Contacts ──────────────────────────────────────────

export interface Contact {
  id: string;
  name: string;
  title?: string;
  company?: string;
  email?: string;
  linkedin_url?: string;
  source?: string;
  discovered_at: string;
}

export const fetchContacts = (params?: Record<string, string>) => {
  const qs = params ? "?" + new URLSearchParams(params).toString() : "";
  return request<Contact[]>(`/contacts${qs}`);
};
export const createContact = (data: Partial<Contact>) =>
  request<Contact>("/contacts", { method: "POST", body: JSON.stringify(data) });
export const updateContact = (id: string, data: Partial<Contact>) =>
  request<Contact>(`/contacts/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
export const deleteContact = (id: string) =>
  request<void>(`/contacts/${id}`, { method: "DELETE" });

// ── Outreach ──────────────────────────────────────────

export interface Outreach {
  id: string;
  contact_id: string;
  job_id?: string;
  type?: string;
  subject?: string;
  body?: string;
  sent_at?: string;
  status: string;
}

export const fetchOutreach = (contactId?: string) => {
  const qs = contactId ? `?contact_id=${contactId}` : "";
  return request<Outreach[]>(`/outreach${qs}`);
};
export const createOutreach = (data: Partial<Outreach>) =>
  request<Outreach>("/outreach", {
    method: "POST",
    body: JSON.stringify(data),
  });

// ── Skills Doc / Profile ──────────────────────────────

export interface SkillsDoc {
  content: string;
  updated_at: string;
}

export const fetchSkillsDoc = () => request<SkillsDoc>("/skills-doc");
export const updateSkillsDoc = (content: string) =>
  request<SkillsDoc>("/skills-doc", {
    method: "PUT",
    body: JSON.stringify({ content }),
  });

// `/api/profile` is the new alias for the user profile doc.
export const fetchProfileDoc = () => request<SkillsDoc>("/profile");
export const updateProfileDoc = (content: string) =>
  request<SkillsDoc>("/profile", {
    method: "PUT",
    body: JSON.stringify({ content }),
  });

// ── Skills Registry ───────────────────────────────────

export type SkillCategory =
  | "discovery"
  | "application"
  | "tracking"
  | "outreach"
  | "authoring"
  | "maintenance"
  | "orchestration";

export interface SkillInputSpec {
  key: string;
  label?: string;
  type?: "string" | "number" | "boolean" | "select";
  required?: boolean;
  default?: string | number | boolean;
  options?: string[];
  placeholder?: string;
  description?: string;
}

export interface SkillFrontmatter {
  name: string;
  description: string;
  title?: string;
  category?: SkillCategory;
  plugin?: string;
  inputs?: SkillInputSpec[];
  outputs?: string[];
  safety?: string[];
  estimated_runtime_min?: number;
}

export interface SkillLastRun {
  id: string;
  status: string;
  started_at: string | null;
  finished_at: string | null;
  steps_taken: number;
  error: string | null;
}

export interface SkillSummary {
  name: string;
  path: string;
  mtime: string;
  frontmatter: SkillFrontmatter;
  last_run: SkillLastRun | null;
}

export interface SkillDetail extends SkillSummary {
  body: string;
}

export const fetchSkills = () => request<SkillSummary[]>("/skills");
export const fetchSkill = (name: string) =>
  request<SkillDetail>(`/skills/${encodeURIComponent(name)}`);
export const updateSkill = (
  name: string,
  patch: { body?: string; frontmatter?: Partial<SkillFrontmatter> }
) =>
  request<SkillDetail>(`/skills/${encodeURIComponent(name)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
export const runSkill = (
  name: string,
  body: {
    params?: Record<string, unknown>;
    task_description?: string;
    max_steps?: number;
    dry_run?: boolean;
    awaiting_approval?: boolean;
  } = {}
) =>
  request<AgentRun>(`/skills/${encodeURIComponent(name)}/run`, {
    method: "POST",
    body: JSON.stringify(body),
  });

// ── Workflows ─────────────────────────────────────────

export interface WorkflowRun {
  id: string;
  name: string;
  status: string;
  triggered_at: string;
  started_at?: string;
  completed_at?: string;
  params?: Record<string, string | number>;
  error?: string;
}

export interface WorkflowTriggerResponse {
  workflow: string;
  runs: AgentRun[];
  first_run_id: string | null;
}

export const triggerWorkflow = (
  workflow: string,
  params?: Record<string, string | number>
) =>
  request<WorkflowTriggerResponse>("/workflows/trigger", {
    method: "POST",
    body: JSON.stringify({ workflow, params }),
  });
export interface WorkflowStatusResponse {
  current: WorkflowRun | null;
  queue: WorkflowRun[];
  recent: WorkflowRun[];
}

export const fetchWorkflowStatus = () =>
  request<WorkflowStatusResponse>("/workflows/status");

// ── Agent Runs ────────────────────────────────────────

export type AgentRunStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export interface AgentRun {
  id: string;
  skill: string;
  workflow: string | null;
  status: AgentRunStatus;
  status_detail: string | null;
  task_description: string | null;
  params_json: string | null;
  pid: number | null;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  steps_taken: number;
  stats_json: string | null;
  final_url: string | null;
  created_at: string;
}

export interface AgentRunEvent {
  id: number;
  ts: string;
  type: string;
  payload: Record<string, unknown> | null;
}

export interface AgentRunDetail {
  run: AgentRun;
  events: AgentRunEvent[];
}

export const listRuns = (filters?: {
  status?: string;
  skill?: string;
  limit?: number;
}) => {
  const qs = filters
    ? "?" +
      new URLSearchParams(
        Object.fromEntries(
          Object.entries(filters)
            .filter(([, v]) => v != null && v !== "")
            .map(([k, v]) => [k, String(v)])
        )
      ).toString()
    : "";
  return request<AgentRun[]>(`/runs${qs}`);
};
export const fetchRun = (id: string) => request<AgentRunDetail>(`/runs/${id}`);
export const createRun = (body: {
  skill: string;
  params?: Record<string, unknown>;
  task_description?: string;
  plugin?: string;
  dry_run?: boolean;
  max_steps?: number;
  browser_profile?: string;
  awaiting_approval?: boolean;
}) =>
  request<AgentRun>("/runs", {
    method: "POST",
    body: JSON.stringify(body),
  });
export const cancelRun = (id: string) =>
  request<{ ok: boolean; run: AgentRun }>(`/runs/${id}/cancel`, {
    method: "POST",
  });
export const cancelAllRuns = (workflow?: string) =>
  request<{ cancelled: number }>(`/runs/cancel-all`, {
    method: "POST",
    body: JSON.stringify(workflow ? { workflow } : {}),
  });
export const approveRun = (id: string) =>
  request<AgentRun>(`/runs/${id}/approve`, { method: "POST" });
export const resumeRun = (id: string) =>
  request<AgentRun>(`/runs/${id}/resume`, { method: "POST" });

/** Subscribe to live run events. Returns the EventSource so the caller can close it. */
export function streamRun(
  id: string,
  onEvent: (evt: AgentRunEvent) => void,
  onClose?: (run: AgentRun | null) => void
): EventSource {
  const es = new EventSource(`${BASE}/runs/${id}/stream`);
  const types = [
    "run_started",
    "step",
    "job_found",
    "captcha_detected",
    "login_required",
    "lesson",
    "log",
    "error",
    "stdout",
    "stderr",
  ];
  for (const type of types) {
    es.addEventListener(type, (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data);
        onEvent({
          id: data.id ?? -1,
          ts: data.ts ?? new Date().toISOString(),
          type,
          payload: data.payload ?? data,
        });
      } catch {
        /* ignore malformed event */
      }
    });
  }
  es.addEventListener("close", (e) => {
    try {
      const data = JSON.parse((e as MessageEvent).data) as AgentRun | null;
      onClose?.(data);
    } catch {
      onClose?.(null);
    }
    es.close();
  });
  return es;
}

// ── Analytics ─────────────────────────────────────────

export interface Funnel {
  discovered: number;
  applied: number;
  interviewing: number;
  offered: number;
  rejected: number;
  conversion_rates: {
    apply_rate: number;
    interview_rate: number;
    offer_rate: number;
  };
}

export interface ArchetypeStats {
  applied: number;
  interviewed: number;
  offered: number;
  rejected: number;
  avg_score: number | null;
  interview_rate: number;
  offer_rate: number;
}

export interface SourceStats {
  applied: number;
  interviewed: number;
  offered: number;
  rejected: number;
  interview_rate: number;
}

export interface Patterns {
  by_archetype: Record<string, ArchetypeStats>;
  by_source: Record<string, SourceStats>;
  top_rejection_reasons: Array<{ reason: string; count: number }>;
  avg_days_to_response: number | null;
}

export const fetchFunnel = (range?: string) =>
  request<Funnel>(`/analytics/funnel${range ? `?range=${range}` : ""}`);
export const fetchPatterns = (range?: string) =>
  request<Patterns>(`/analytics/patterns${range ? `?range=${range}` : ""}`);
export const fetchRecommendations = (range?: string) =>
  request<{ recommendations: string[] }>(
    `/analytics/recommendations${range ? `?range=${range}` : ""}`
  );

// ── Health / Readiness ───────────────────────────────

export interface ReadinessChecks {
  resume_uploaded: boolean;
  job_titles_set: boolean;
  locations_set: boolean;
  llm_reachable: boolean;
}

export interface ReadinessResponse {
  ready: boolean;
  checks: ReadinessChecks;
  missing: string[];
}

export const fetchReadiness = () =>
  request<ReadinessResponse>("/health/ready");

export interface HealthSnapshot {
  status: string;
  timestamp: string;
  openclaw: {
    status: "stopped" | "starting" | "ready" | "degraded" | "external" | "disabled";
    pid: number | null;
    port: number;
    startedAt: string | null;
    readyAt: string | null;
    lastError: string | null;
    restarts: number;
  };
  runs: {
    running: number;
    awaiting_approval: number;
    last: {
      id: string;
      skill: string;
      status: string;
      started_at: string | null;
      finished_at: string | null;
      error: string | null;
    } | null;
  };
  storage: {
    total_bytes: number;
    total_files: number;
    run_logs_bytes: number;
  };
}

export const fetchHealth = () => request<HealthSnapshot>("/health");

// ── Portals ──────────────────────────────────────────

export type AtsType =
  | "greenhouse"
  | "lever"
  | "ashby"
  | "bamboohr"
  | "workday"
  | "custom";

export interface Portal {
  id: string;
  company: string;
  career_url: string | null;
  ats_type: AtsType | null;
  ats_slug: string | null;
  last_scanned_at: string | null;
  last_scan_status: "ok" | "error" | null;
  last_scan_error: string | null;
  job_count: number;
  is_active: number;
  created_at: string;
}

export interface PortalScanResult {
  scanned: number;
  new_jobs: number;
  updated_jobs: number;
  errors: string[];
}

export interface PortalScanAllResult {
  portals_scanned: number;
  total_new_jobs: number;
  total_updated_jobs: number;
  results: Record<string, PortalScanResult>;
}

export interface AtsDetection {
  ats_type: AtsType;
  ats_slug: string | null;
}

export const fetchPortals = () => request<Portal[]>("/portals");

export const createPortal = (data: Partial<Portal>) =>
  request<Portal>("/portals", {
    method: "POST",
    body: JSON.stringify(data),
  });

export const updatePortal = (id: string, data: Partial<Portal>) =>
  request<Portal>(`/portals/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });

export const deletePortal = (id: string) =>
  request<void>(`/portals/${id}`, { method: "DELETE" });

export const detectPortalAts = (url: string) =>
  request<AtsDetection>("/portals/detect", {
    method: "POST",
    body: JSON.stringify({ url }),
  });

export const scanPortal = (id: string) =>
  request<PortalScanResult>(`/portals/${id}/scan`, { method: "POST" });

export const scanAllPortals = () =>
  request<PortalScanAllResult>("/portals/scan-all", { method: "POST" });
