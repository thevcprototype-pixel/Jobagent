import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Search,
  ChevronDown,
  ChevronUp,
  Briefcase,
  Zap,
  Loader2,
  Activity,
} from "lucide-react";
import {
  fetchJobs,
  updateJob,
  deleteJob,
  triggerWorkflow,
  scoreJob as scoreJobApi,
  scoreJobsBatch,
  checkLiveness as checkLivenessApi,
} from "@/api/client";
import type { Job, ScoreBreakdown } from "@/api/client";
import StatusBadge from "@/components/StatusBadge";
import EmptyState from "@/components/EmptyState";
import { formatDate } from "@/utils/datetime";

function parseBreakdown(raw?: string): ScoreBreakdown | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseSignals(raw?: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const LIVENESS_STYLES: Record<
  string,
  { color: string; label: string; title: string }
> = {
  active: {
    color: "bg-emerald-500",
    label: "Active",
    title: "Posting appears active",
  },
  expired: {
    color: "bg-red-500",
    label: "Expired",
    title: "Posting expired or no longer accepting",
  },
  suspicious: {
    color: "bg-amber-500",
    label: "Suspicious",
    title: "Possible ghost job — check signals",
  },
  unknown: {
    color: "bg-zinc-600",
    label: "Unknown",
    title: "Liveness not yet verified",
  },
};

function LivenessDot({ status }: { status?: string }) {
  const key = status && LIVENESS_STYLES[status] ? status : "unknown";
  const s = LIVENESS_STYLES[key];
  return (
    <span
      title={s.title}
      className={`inline-block w-2 h-2 rounded-full ${s.color} shrink-0`}
    />
  );
}

function ScoreBadge({ score }: { score?: number }) {
  if (score == null) {
    return (
      <span className="text-xs text-zinc-600 tabular-nums">--</span>
    );
  }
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

function BreakdownBar({
  label,
  value,
}: {
  label: string;
  value: number;
}) {
  const pct = (value / 5) * 100;
  const color =
    value >= 4
      ? "bg-emerald-500"
      : value >= 3
        ? "bg-amber-500"
        : "bg-red-500";

  return (
    <div className="flex items-center gap-3">
      <span className="text-xs text-zinc-500 w-24 shrink-0">{label}</span>
      <div className="flex-1 h-1.5 bg-zinc-800 overflow-hidden">
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-zinc-400 tabular-nums w-6 text-right">
        {value.toFixed(1)}
      </span>
    </div>
  );
}

export default function JobsPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [livenessFilter, setLivenessFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [sortByScore, setSortByScore] = useState(false);
  const [scoringId, setScoringId] = useState<string | null>(null);
  const [batchScoring, setBatchScoring] = useState(false);
  const [livenessId, setLivenessId] = useState<string | null>(null);

  const jobs = useQuery({
    queryKey: ["jobs", search, statusFilter, livenessFilter],
    queryFn: () => {
      const params: Record<string, string> = {};
      if (search) params.search = search;
      if (statusFilter) params.status = statusFilter;
      if (livenessFilter) params.is_live = livenessFilter;
      return fetchJobs(params);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Job> }) =>
      updateJob(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["jobs"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: deleteJob,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["jobs"] }),
  });

  const applyMutation = useMutation({
    mutationFn: (jobId: string) =>
      triggerWorkflow("apply", { job_id: jobId }),
  });

  const scoreMutation = useMutation({
    mutationFn: async (jobId: string) => {
      setScoringId(jobId);
      return scoreJobApi(jobId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["jobs"] });
      queryClient.invalidateQueries({ queryKey: ["scoreStats"] });
    },
    onSettled: () => setScoringId(null),
  });

  const batchScoreMutation = useMutation({
    mutationFn: async () => {
      setBatchScoring(true);
      const unscoredIds = (jobs.data ?? [])
        .filter((j) => j.fit_score == null && j.status === "new")
        .map((j) => j.id);
      if (unscoredIds.length === 0) throw new Error("No unscored jobs");
      return scoreJobsBatch(unscoredIds);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["jobs"] });
      queryClient.invalidateQueries({ queryKey: ["scoreStats"] });
    },
    onSettled: () => setBatchScoring(false),
  });

  const livenessMutation = useMutation({
    mutationFn: async (jobId: string) => {
      setLivenessId(jobId);
      return checkLivenessApi(jobId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["jobs"] });
    },
    onSettled: () => setLivenessId(null),
  });

  const statuses = ["", "new", "saved", "applied", "rejected", "skipped"];

  // Sort jobs by score if toggled
  const sortedJobs = (() => {
    const list = jobs.data ?? [];
    if (!sortByScore) return list;
    return [...list].sort((a, b) => {
      const sa = a.fit_score ?? -1;
      const sb = b.fit_score ?? -1;
      return sb - sa;
    });
  })();

  const unscoredCount = (jobs.data ?? []).filter(
    (j) => j.fit_score == null && j.status === "new"
  ).length;

  return (
    <div>
      <h1 className="text-lg font-semibold text-zinc-100 mb-6">Jobs</h1>

      {/* Filters */}
      <div className="flex items-center gap-3 mb-4">
        <div className="relative flex-1 max-w-sm">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
          />
          <input
            type="text"
            placeholder="Search jobs..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-zinc-900 border border-zinc-800 text-sm text-zinc-200 placeholder-zinc-600 pl-9 pr-3 py-2 focus:outline-none focus:border-zinc-700"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="bg-zinc-900 border border-zinc-800 text-sm text-zinc-300 px-3 py-2 focus:outline-none focus:border-zinc-700"
        >
          {statuses.map((s) => (
            <option key={s} value={s}>
              {s || "All Statuses"}
            </option>
          ))}
        </select>
        <select
          value={livenessFilter}
          onChange={(e) => setLivenessFilter(e.target.value)}
          className="bg-zinc-900 border border-zinc-800 text-sm text-zinc-300 px-3 py-2 focus:outline-none focus:border-zinc-700"
        >
          <option value="">All Liveness</option>
          <option value="active">Active</option>
          <option value="suspicious">Suspicious</option>
          <option value="expired">Expired</option>
          <option value="unknown">Unchecked</option>
          <option value="not_expired">Hide Expired</option>
        </select>
        <button
          onClick={() => setSortByScore(!sortByScore)}
          className={`text-xs px-3 py-2 border transition-colors ${
            sortByScore
              ? "border-blue-500/50 text-blue-400 bg-blue-500/10"
              : "border-zinc-800 text-zinc-500 hover:text-zinc-300"
          }`}
        >
          Sort by Score
        </button>
        {unscoredCount > 0 && (
          <button
            onClick={() => batchScoreMutation.mutate()}
            disabled={batchScoring}
            className="flex items-center gap-1.5 text-xs px-3 py-2 border border-zinc-800 text-amber-400 hover:text-amber-300 hover:border-amber-500/30 transition-colors disabled:opacity-50"
          >
            {batchScoring ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Zap size={13} />
            )}
            Score All New ({unscoredCount})
          </button>
        )}
      </div>

      {/* Table */}
      <div className="bg-zinc-900 border border-zinc-800">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-800 text-left">
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider">
                Title
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider">
                Company
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider hidden md:table-cell">
                Location
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider hidden lg:table-cell">
                Source
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider w-16">
                Score
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider">
                Status
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {sortedJobs.map((job) => (
              <>
                <tr
                  key={job.id}
                  className="hover:bg-zinc-800/50 cursor-pointer transition-colors"
                  onClick={() =>
                    setExpandedId(expandedId === job.id ? null : job.id)
                  }
                >
                  <td className="px-5 py-3 text-zinc-200">
                    <div className="flex items-center gap-2">
                      {expandedId === job.id ? (
                        <ChevronUp size={14} className="text-zinc-500" />
                      ) : (
                        <ChevronDown size={14} className="text-zinc-500" />
                      )}
                      <LivenessDot status={job.is_live} />
                      {job.title}
                    </div>
                  </td>
                  <td className="px-5 py-3 text-zinc-400">{job.company}</td>
                  <td className="px-5 py-3 text-zinc-400 hidden md:table-cell">
                    {job.location}
                  </td>
                  <td className="px-5 py-3 text-zinc-500 hidden lg:table-cell">
                    {job.source}
                  </td>
                  <td className="px-5 py-3">
                    <ScoreBadge score={job.fit_score} />
                  </td>
                  <td className="px-5 py-3">
                    <StatusBadge status={job.status} />
                  </td>
                  <td className="px-5 py-3">
                    <div
                      className="flex items-center gap-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        onClick={() => scoreMutation.mutate(job.id)}
                        disabled={scoringId === job.id}
                        className="text-xs text-amber-400 hover:text-amber-300 disabled:opacity-50"
                      >
                        {scoringId === job.id ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          "Score"
                        )}
                      </button>
                      <button
                        onClick={() => livenessMutation.mutate(job.id)}
                        disabled={livenessId === job.id}
                        className="text-xs text-cyan-400 hover:text-cyan-300 disabled:opacity-50 flex items-center gap-1"
                        title="Check liveness"
                      >
                        {livenessId === job.id ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Activity size={13} />
                        )}
                      </button>
                      {job.status === "new" && (
                        <button
                          onClick={() =>
                            updateMutation.mutate({
                              id: job.id,
                              data: { status: "saved" },
                            })
                          }
                          className="text-xs text-blue-400 hover:text-blue-300"
                        >
                          Save
                        </button>
                      )}
                      {(job.status === "new" || job.status === "saved") && (
                        <button
                          onClick={() => applyMutation.mutate(job.id)}
                          className="text-xs text-emerald-400 hover:text-emerald-300"
                        >
                          Apply
                        </button>
                      )}
                      {job.status === "new" && (
                        <button
                          onClick={() =>
                            updateMutation.mutate({
                              id: job.id,
                              data: { status: "skipped" },
                            })
                          }
                          className="text-xs text-zinc-500 hover:text-zinc-400"
                        >
                          Skip
                        </button>
                      )}
                      <button
                        onClick={() => deleteMutation.mutate(job.id)}
                        className="text-xs text-red-400/60 hover:text-red-400"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
                {expandedId === job.id && (
                  <tr key={`${job.id}-detail`}>
                    <td
                      colSpan={7}
                      className="px-5 py-4 bg-zinc-950 border-t border-zinc-800"
                    >
                      <div className="max-w-3xl flex gap-8">
                        {/* Left: job details */}
                        <div className="flex-1 min-w-0">
                          {job.url && (
                            <a
                              href={job.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-blue-400 hover:text-blue-300 mb-2 inline-block"
                            >
                              View Original Listing
                            </a>
                          )}
                          {job.salary && (
                            <p className="text-sm text-zinc-300 mb-2">
                              Salary: {job.salary}
                            </p>
                          )}
                          <p className="text-sm text-zinc-400 whitespace-pre-wrap leading-relaxed">
                            {job.description || "No description available."}
                          </p>
                          {(() => {
                            const signals = parseSignals(job.ghost_signals);
                            if (signals.length === 0) return null;
                            return (
                              <div className="mt-4 pt-3 border-t border-zinc-800">
                                <p className="text-xs text-amber-400 mb-2 flex items-center gap-1.5">
                                  <Activity size={12} />
                                  Ghost signals ({signals.length})
                                </p>
                                <ul className="space-y-1">
                                  {signals.map((sig) => (
                                    <li
                                      key={sig}
                                      className="text-xs text-zinc-500"
                                    >
                                      — {sig.replace(/_/g, " ")}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            );
                          })()}
                          {job.liveness_checked_at && (
                            <p className="text-xs text-zinc-600 mt-3">
                              Liveness checked{" "}
                              {formatDate(job.liveness_checked_at)}
                            </p>
                          )}
                        </div>

                        {/* Right: score breakdown */}
                        {job.fit_score != null && (
                          <div className="w-56 shrink-0">
                            <div className="flex items-baseline gap-2 mb-3">
                              <span className="text-2xl font-semibold text-zinc-100 tabular-nums">
                                {job.fit_score.toFixed(1)}
                              </span>
                              <span className="text-xs text-zinc-500">
                                / 5.0
                              </span>
                            </div>
                            {(() => {
                              const bd = parseBreakdown(job.score_breakdown);
                              if (!bd) return null;
                              return (
                                <div className="space-y-2">
                                  <BreakdownBar
                                    label="Skill Match"
                                    value={bd.skill_match}
                                  />
                                  <BreakdownBar
                                    label="Seniority"
                                    value={bd.seniority_fit}
                                  />
                                  <BreakdownBar
                                    label="Location"
                                    value={bd.location_fit}
                                  />
                                  <BreakdownBar
                                    label="Salary"
                                    value={bd.salary_fit}
                                  />
                                  <BreakdownBar
                                    label="Legitimacy"
                                    value={bd.legitimacy}
                                  />
                                </div>
                              );
                            })()}
                            {job.scored_at && (
                              <p className="text-xs text-zinc-600 mt-3">
                                Scored{" "}
                                {formatDate(job.scored_at)}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </>
            ))}
          </tbody>
        </table>

        {jobs.isLoading && (
          <p className="px-5 py-8 text-sm text-zinc-500 text-center">
            Loading jobs...
          </p>
        )}

        {!jobs.isLoading && jobs.data?.length === 0 && (
          <EmptyState
            icon={Briefcase}
            title="No jobs found"
            description="Jobs will appear here once the agent starts searching."
          />
        )}
      </div>
    </div>
  );
}
