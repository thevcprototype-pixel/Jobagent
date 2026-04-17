import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import {
  fetchApplications,
  fetchApplicationsByUrgency,
  updateApplication,
} from "@/api/client";
import type { Application, Urgency } from "@/api/client";
import StatusBadge from "@/components/StatusBadge";
import EmptyState from "@/components/EmptyState";
import { parseServerDate } from "@/utils/datetime";

const STATUS_TABS = [
  { label: "All", value: "" },
  { label: "Overdue", value: "overdue" },
  { label: "Applied", value: "applied" },
  { label: "Interviewing", value: "interviewing" },
  { label: "Offered", value: "offered" },
  { label: "Rejected", value: "rejected" },
];

const STATUS_OPTIONS = [
  "applied",
  "follow_up_sent",
  "interviewing",
  "offered",
  "rejected",
  "withdrawn",
];

const URGENCY_ORDER: Record<Urgency, number> = {
  overdue: 0,
  high: 1,
  normal: 2,
  low: 3,
};

function UrgencyBadge({ urgency }: { urgency?: Urgency }) {
  if (!urgency || urgency === "low") return null;
  const styles: Record<Urgency, string> = {
    overdue: "text-red-400 bg-red-400/10 animate-pulse",
    high: "text-orange-400 bg-orange-400/10",
    normal: "text-zinc-400 bg-zinc-700/40",
    low: "",
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider ${styles[urgency]}`}
    >
      {urgency}
    </span>
  );
}

export default function ApplicationsPage() {
  const queryClient = useQueryClient();
  const [tabFilter, setTabFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editNotes, setEditNotes] = useState<Record<string, string>>({});

  const isOverdueTab = tabFilter === "overdue";

  const apps = useQuery({
    queryKey: ["applications", tabFilter],
    queryFn: () => {
      if (isOverdueTab) return fetchApplicationsByUrgency();
      const params: Record<string, string> = {};
      if (tabFilter) params.status = tabFilter;
      return fetchApplications(params);
    },
  });

  const updateMut = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Application> }) =>
      updateApplication(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["applications"] });
      queryClient.invalidateQueries({ queryKey: ["appStats"] });
    },
  });

  function formatDate(d?: string) {
    if (!d) return "--";
    return (
      parseServerDate(d)?.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      }) ?? "--"
    );
  }

  function followUpLabel(app: Application) {
    if (!app.follow_up_at) return "not needed";
    const due = parseServerDate(app.follow_up_at);
    if (app.urgency === "overdue") return "overdue";
    if (!due) return "--";
    return due <= new Date() ? "due" : formatDate(app.follow_up_at);
  }

  // Sort overdue/high to top so they're visible on any tab
  const sorted = [...(apps.data ?? [])].sort(
    (a, b) =>
      (URGENCY_ORDER[a.urgency ?? "normal"] ?? 2) -
      (URGENCY_ORDER[b.urgency ?? "normal"] ?? 2)
  );

  const displayed = isOverdueTab
    ? sorted.filter((a) => a.urgency === "overdue" || a.urgency === "high")
    : sorted;

  return (
    <div>
      <h1 className="text-lg font-semibold text-zinc-100 mb-6">Applications</h1>

      {/* Status Tabs */}
      <div className="flex items-center gap-1 mb-4 border-b border-zinc-800">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.value}
            onClick={() => setTabFilter(tab.value)}
            className={`px-4 py-2 text-sm transition-colors border-b-2 -mb-px ${
              tabFilter === tab.value
                ? "border-blue-500 text-zinc-100"
                : "border-transparent text-zinc-500 hover:text-zinc-300"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="bg-zinc-900 border border-zinc-800">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-800 text-left">
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider">
                Job Title
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider">
                Company
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider hidden md:table-cell">
                Applied
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider">
                Status
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider hidden lg:table-cell">
                Follow-up
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {displayed.map((app) => (
              <tr key={app.id}>
                <td
                  className="px-5 py-3 text-zinc-200 cursor-pointer"
                  onClick={() =>
                    setExpandedId(expandedId === app.id ? null : app.id)
                  }
                >
                  <div className="flex items-center gap-2">
                    <span>{app.job_title ?? "Untitled"}</span>
                    <UrgencyBadge urgency={app.urgency} />
                  </div>
                </td>
                <td className="px-5 py-3 text-zinc-400">{app.job_company}</td>
                <td className="px-5 py-3 text-zinc-500 hidden md:table-cell">
                  {formatDate(app.applied_at)}
                </td>
                <td className="px-5 py-3">
                  <select
                    value={app.status}
                    onChange={(e) =>
                      updateMut.mutate({
                        id: app.id,
                        data: { status: e.target.value },
                      })
                    }
                    className="bg-transparent text-xs text-zinc-300 border border-zinc-700 px-2 py-1 focus:outline-none"
                  >
                    {STATUS_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        {s.replace(/_/g, " ")}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-5 py-3 hidden lg:table-cell">
                  <StatusBadge status={followUpLabel(app)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Expanded notes section */}
        {expandedId &&
          displayed
            .filter((a) => a.id === expandedId)
            .map((app) => (
              <div
                key={`${app.id}-notes`}
                className="px-5 py-4 border-t border-zinc-800 bg-zinc-950"
              >
                <label className="text-xs text-zinc-500 block mb-1">
                  Notes
                </label>
                <textarea
                  rows={3}
                  className="w-full max-w-lg bg-zinc-900 border border-zinc-800 text-sm text-zinc-300 px-3 py-2 focus:outline-none focus:border-zinc-700 resize-none"
                  value={editNotes[app.id] ?? app.notes ?? ""}
                  onChange={(e) =>
                    setEditNotes({ ...editNotes, [app.id]: e.target.value })
                  }
                />
                <button
                  onClick={() =>
                    updateMut.mutate({
                      id: app.id,
                      data: { notes: editNotes[app.id] ?? app.notes },
                    })
                  }
                  className="mt-2 text-xs text-blue-400 hover:text-blue-300"
                >
                  Save Notes
                </button>
              </div>
            ))}

        {apps.isLoading && (
          <p className="px-5 py-8 text-sm text-zinc-500 text-center">
            Loading applications...
          </p>
        )}

        {!apps.isLoading && displayed.length === 0 && (
          <EmptyState
            icon={Send}
            title={
              isOverdueTab
                ? "Nothing overdue"
                : "No applications yet"
            }
            description={
              isOverdueTab
                ? "All follow-ups are on schedule."
                : "Applications will be tracked here once you start applying to jobs."
            }
          />
        )}
      </div>
    </div>
  );
}
