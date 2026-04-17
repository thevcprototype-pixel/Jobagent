import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Briefcase,
  Send,
  CalendarCheck,
  TrendingUp,
  Target,
  AlertTriangle,
  X,
  Activity,
  HardDrive,
  Cpu,
  Cloud,
} from "lucide-react";
import { Link } from "react-router-dom";
import {
  fetchJobStats,
  fetchApplicationStats,
  fetchJobs,
  fetchApplications,
  fetchScoreStats,
  fetchReadiness,
  fetchHealth,
  type HealthSnapshot,
} from "@/api/client";
import StatCard from "@/components/StatCard";
import StatusBadge from "@/components/StatusBadge";
import { formatTime, formatTimeWithSeconds } from "@/utils/datetime";

function ScoreBadge({ score }: { score?: number }) {
  if (score == null) return null;
  const color =
    score >= 4
      ? "text-emerald-400 bg-emerald-400/10"
      : score >= 3
        ? "text-amber-400 bg-amber-400/10"
        : "text-red-400 bg-red-400/10";
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium tabular-nums ${color}`}
    >
      {score.toFixed(1)}
    </span>
  );
}

const SETUP_LINKS: Record<string, { label: string; href: string }> = {
  resume_uploaded: { label: "Upload Resume", href: "/resumes" },
  job_titles_set: { label: "Set Job Titles", href: "/preferences" },
  locations_set: { label: "Set Locations", href: "/preferences" },
  llm_reachable: { label: "Check Preferences", href: "/preferences" },
};

export default function DashboardPage() {
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const readiness = useQuery({ queryKey: ["readiness"], queryFn: fetchReadiness });
  const jobStats = useQuery({ queryKey: ["jobStats"], queryFn: fetchJobStats });
  const appStats = useQuery({
    queryKey: ["appStats"],
    queryFn: fetchApplicationStats,
  });
  const recentJobs = useQuery({
    queryKey: ["recentJobs"],
    queryFn: () => fetchJobs().then((rows) => rows.slice(0, 5)),
  });
  const recentApps = useQuery({
    queryKey: ["recentApps"],
    queryFn: () => fetchApplications().then((rows) => rows.slice(0, 5)),
  });
  const scoreStats = useQuery({
    queryKey: ["scoreStats"],
    queryFn: fetchScoreStats,
  });
  const health = useQuery({
    queryKey: ["health"],
    queryFn: fetchHealth,
    // Cheap endpoint, poll every 15s so the widget stays live without
    // hammering the server.
    refetchInterval: 15_000,
  });

  const showBanner =
    !bannerDismissed &&
    readiness.data &&
    !readiness.data.ready &&
    readiness.data.missing.length > 0;

  return (
    <div>
      {showBanner && readiness.data && (
        <div className="mb-6 bg-amber-950/30 border border-amber-900/50 p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle
              size={18}
              strokeWidth={1.75}
              className="text-amber-400 shrink-0 mt-0.5"
            />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-amber-200 mb-2">
                Setup incomplete — workflows will not run
              </p>
              <ul className="space-y-1.5">
                {Object.entries(readiness.data.checks)
                  .filter(([, v]) => !v)
                  .map(([key]) => {
                    const link = SETUP_LINKS[key];
                    return (
                      <li
                        key={key}
                        className="flex items-center justify-between text-xs text-amber-200/90"
                      >
                        <span>
                          {key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}
                        </span>
                        {link && (
                          <Link
                            to={link.href}
                            className="text-amber-300 hover:text-amber-100 underline underline-offset-2 ml-3"
                          >
                            {link.label} →
                          </Link>
                        )}
                      </li>
                    );
                  })}
              </ul>
            </div>
            <button
              onClick={() => setBannerDismissed(true)}
              className="text-amber-400/60 hover:text-amber-200 shrink-0"
              aria-label="Dismiss"
            >
              <X size={16} strokeWidth={1.75} />
            </button>
          </div>
        </div>
      )}

      <h1 className="text-lg font-semibold text-zinc-100 mb-6">Dashboard</h1>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 mb-8">
        <StatCard
          label="Jobs Found"
          value={jobStats.data?.total ?? "--"}
          icon={Briefcase}
        />
        <StatCard
          label="Applications"
          value={appStats.data?.by_status?.total ?? "--"}
          icon={Send}
        />
        <StatCard
          label="Interviewing"
          value={appStats.data?.by_status?.interviewing ?? "--"}
          icon={CalendarCheck}
        />
        <StatCard
          label="Offered"
          value={appStats.data?.by_status?.offered ?? "--"}
          icon={TrendingUp}
        />
        <StatCard
          label="Avg Score"
          value={
            scoreStats.data?.avg_score != null
              ? scoreStats.data.avg_score.toFixed(1)
              : "--"
          }
          icon={Target}
        />
        <StatCard
          label="Overdue Follow-ups"
          value={appStats.data?.overdue ?? "--"}
          icon={AlertTriangle}
          tone={(appStats.data?.overdue ?? 0) > 0 ? "alert" : "default"}
        />
      </div>

      {(appStats.data?.due_today ?? 0) > 0 && (
        <div className="mb-6 px-4 py-3 bg-amber-950/20 border border-amber-900/40 text-sm text-amber-300 flex items-center gap-2">
          <AlertTriangle size={16} strokeWidth={1.75} />
          <span>
            {appStats.data?.due_today} application{appStats.data?.due_today === 1 ? "" : "s"} due for follow-up today.
          </span>
          <a
            href="/applications"
            className="ml-auto text-xs text-amber-200 hover:text-amber-100 underline underline-offset-2"
          >
            Review →
          </a>
        </div>
      )}

      {health.data && <SystemHealthWidget snapshot={health.data} />}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Jobs */}
        <div className="bg-zinc-900 border border-zinc-800">
          <div className="px-5 py-3 border-b border-zinc-800">
            <h2 className="text-sm font-medium text-zinc-300">Recent Jobs</h2>
          </div>
          <div className="divide-y divide-zinc-800">
            {recentJobs.isLoading && (
              <p className="px-5 py-4 text-sm text-zinc-500">Loading...</p>
            )}
            {recentJobs.data?.length === 0 && (
              <p className="px-5 py-4 text-sm text-zinc-500">
                No jobs tracked yet.
              </p>
            )}
            {recentJobs.data?.map((job) => {
              const liveColor =
                job.is_live === "active"
                  ? "bg-emerald-500"
                  : job.is_live === "expired"
                    ? "bg-red-500"
                    : job.is_live === "suspicious"
                      ? "bg-amber-500"
                      : "bg-zinc-600";
              return (
                <div
                  key={job.id}
                  className="px-5 py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span
                      title={job.is_live || "unknown"}
                      className={`w-2 h-2 rounded-full shrink-0 ${liveColor}`}
                    />
                    <div className="min-w-0">
                      <p className="text-sm text-zinc-200 truncate">
                        {job.title}
                      </p>
                      <p className="text-xs text-zinc-500">{job.company}</p>
                    </div>
                  </div>
                  <StatusBadge status={job.status} />
                </div>
              );
            })}
          </div>
        </div>

        {/* Recent Applications */}
        <div className="bg-zinc-900 border border-zinc-800">
          <div className="px-5 py-3 border-b border-zinc-800">
            <h2 className="text-sm font-medium text-zinc-300">
              Recent Applications
            </h2>
          </div>
          <div className="divide-y divide-zinc-800">
            {recentApps.isLoading && (
              <p className="px-5 py-4 text-sm text-zinc-500">Loading...</p>
            )}
            {recentApps.data?.length === 0 && (
              <p className="px-5 py-4 text-sm text-zinc-500">
                No applications yet.
              </p>
            )}
            {recentApps.data?.map((app) => (
              <div
                key={app.id}
                className="px-5 py-3 flex items-center justify-between"
              >
                <div className="min-w-0">
                  <p className="text-sm text-zinc-200 truncate">
                    {app.job_title ?? "Untitled"}
                  </p>
                  <p className="text-xs text-zinc-500">{app.job_company}</p>
                </div>
                <StatusBadge status={app.status} />
              </div>
            ))}
          </div>
        </div>

        {/* Top Matches */}
        <div className="bg-zinc-900 border border-zinc-800">
          <div className="px-5 py-3 border-b border-zinc-800">
            <h2 className="text-sm font-medium text-zinc-300">Top Matches</h2>
          </div>
          <div className="divide-y divide-zinc-800">
            {scoreStats.isLoading && (
              <p className="px-5 py-4 text-sm text-zinc-500">Loading...</p>
            )}
            {!scoreStats.isLoading &&
              (!scoreStats.data?.top_matches ||
                scoreStats.data.top_matches.length === 0) && (
                <p className="px-5 py-4 text-sm text-zinc-500">
                  No scored jobs yet. Score jobs from the Jobs page.
                </p>
              )}
            {scoreStats.data?.top_matches?.map((job) => (
              <div
                key={job.id}
                className="px-5 py-3 flex items-center justify-between"
              >
                <div className="min-w-0">
                  <p className="text-sm text-zinc-200 truncate">{job.title}</p>
                  <p className="text-xs text-zinc-500">{job.company}</p>
                </div>
                <ScoreBadge score={job.fit_score} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function SystemHealthWidget({ snapshot }: { snapshot: HealthSnapshot }) {
  const openclawLabel: Record<HealthSnapshot["openclaw"]["status"], string> = {
    ready: "ready",
    external: "external",
    starting: "starting…",
    degraded: "degraded",
    disabled: "disabled",
    stopped: "stopped",
  };
  const openclawTone =
    snapshot.openclaw.status === "ready" || snapshot.openclaw.status === "external"
      ? "text-emerald-400"
      : snapshot.openclaw.status === "starting"
        ? "text-amber-400"
        : "text-rose-400";

  const storageMb = (snapshot.storage.total_bytes / (1024 * 1024)).toFixed(1);
  const logsMb = (snapshot.storage.run_logs_bytes / (1024 * 1024)).toFixed(1);
  const last = snapshot.runs.last;

  return (
    <div className="mb-6 bg-zinc-900 border border-zinc-800 p-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs uppercase tracking-wider text-zinc-500">
          System Health
        </h2>
        <span className="text-[10px] text-zinc-600 tabular-nums">
          {formatTimeWithSeconds(snapshot.timestamp)}
        </span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="flex items-start gap-2">
          <Cloud size={14} className="text-zinc-500 mt-0.5 flex-shrink-0" />
          <div className="min-w-0">
            <div className="text-zinc-500">OpenClaw</div>
            <div className={`font-medium ${openclawTone}`}>
              {openclawLabel[snapshot.openclaw.status]}
            </div>
            <div className="text-[10px] text-zinc-600 truncate">
              port {snapshot.openclaw.port}
              {snapshot.openclaw.restarts > 0 && (
                <span> · {snapshot.openclaw.restarts} restart(s)</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2">
          <Activity size={14} className="text-zinc-500 mt-0.5 flex-shrink-0" />
          <div className="min-w-0">
            <div className="text-zinc-500">Active Runs</div>
            <div className="font-medium text-zinc-200">
              {snapshot.runs.running} running
            </div>
            <div className="text-[10px] text-zinc-600">
              {snapshot.runs.awaiting_approval} awaiting approval
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2">
          <Cpu size={14} className="text-zinc-500 mt-0.5 flex-shrink-0" />
          <div className="min-w-0">
            <div className="text-zinc-500">Last Run</div>
            <div className="font-medium text-zinc-200 truncate">
              {last ? `${last.skill}` : "—"}
            </div>
            <div className="text-[10px] text-zinc-600 truncate">
              {last ? last.status : "no runs yet"}
              {last?.finished_at && (
                <span>
                  {" · "}
                  {formatTime(last.finished_at)}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2">
          <HardDrive size={14} className="text-zinc-500 mt-0.5 flex-shrink-0" />
          <div className="min-w-0">
            <div className="text-zinc-500">Storage</div>
            <div className="font-medium text-zinc-200">{storageMb} MB</div>
            <div className="text-[10px] text-zinc-600 truncate">
              {logsMb} MB run logs · {snapshot.storage.total_files} files
            </div>
          </div>
        </div>
      </div>
      {snapshot.openclaw.lastError &&
        snapshot.openclaw.status === "degraded" && (
          <div className="mt-3 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 px-2 py-1.5">
            {snapshot.openclaw.lastError}
          </div>
        )}
    </div>
  );
}
