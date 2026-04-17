import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Search,
  Mail,
  Building,
  Layers,
  Play,
  Loader2,
  Square,
} from "lucide-react";
import { triggerWorkflow, fetchWorkflowStatus, cancelRun } from "@/api/client";
import StatusBadge from "@/components/StatusBadge";
import { formatDate } from "@/utils/datetime";

interface WorkflowDef {
  id: string;
  label: string;
  description: string;
  icon: React.ElementType;
  params: { key: string; label: string; type: "text" | "number"; placeholder: string }[];
}

const WORKFLOWS: WorkflowDef[] = [
  {
    id: "daily-hunt",
    label: "Daily Hunt",
    description:
      "Search job boards, tailor your resume, and apply to matching positions.",
    icon: Search,
    params: [
      {
        key: "max_applications",
        label: "Max Applications",
        type: "number",
        placeholder: "10",
      },
      {
        key: "target_role",
        label: "Target Role Override",
        type: "text",
        placeholder: "Leave empty to use preferences",
      },
    ],
  },
  {
    id: "follow-up-round",
    label: "Follow-up Round",
    description:
      "Send follow-up messages for applications that are due for a check-in.",
    icon: Mail,
    params: [],
  },
  {
    id: "research-company",
    label: "Research Company",
    description:
      "Find contacts, gather intel, and draft outreach for a target company.",
    icon: Building,
    params: [
      {
        key: "company",
        label: "Company Name",
        type: "text",
        placeholder: "e.g. Shopify",
      },
    ],
  },
  {
    id: "full-pipeline",
    label: "Full Pipeline",
    description:
      "End-to-end flow: search, tailor, apply, track, and follow up.",
    icon: Layers,
    params: [
      {
        key: "max_applications",
        label: "Max Applications",
        type: "number",
        placeholder: "5",
      },
    ],
  },
];

export default function WorkflowsPage() {
  const navigate = useNavigate();
  const [paramValues, setParamValues] = useState<
    Record<string, Record<string, string | number>>
  >({});

  const runs = useQuery({
    queryKey: ["workflowRuns"],
    queryFn: () => fetchWorkflowStatus(),
    refetchInterval: 5000,
  });

  const cancelMut = useMutation({
    mutationFn: (runId: string) => cancelRun(runId),
    onSuccess: () => runs.refetch(),
  });

  const triggerMut = useMutation({
    mutationFn: ({
      workflow,
      params,
    }: {
      workflow: string;
      params?: Record<string, string | number>;
    }) => triggerWorkflow(workflow, params),
    onSuccess: (data) => {
      // Drop straight into the live run viewer so the user sees event stream
      // immediately. If no first_run_id (queue-only), fall back to runs list.
      if (data.first_run_id) {
        navigate(`/runs/${data.first_run_id}`);
      } else {
        navigate("/runs");
      }
    },
  });

  function setParam(
    workflowId: string,
    key: string,
    value: string | number
  ) {
    setParamValues((prev) => ({
      ...prev,
      [workflowId]: { ...(prev[workflowId] || {}), [key]: value },
    }));
  }

  function lastRun(workflowId: string) {
    if (runs.data?.current?.name === workflowId) return runs.data.current;
    return runs.data?.queue?.find((r) => r.name === workflowId);
  }

  return (
    <div>
      <h1 className="text-lg font-semibold text-zinc-100 mb-6">Workflows</h1>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {WORKFLOWS.map((wf) => {
          const last = lastRun(wf.id);
          const isRunning =
            triggerMut.isPending &&
            triggerMut.variables?.workflow === wf.id;
          const liveRunId =
            last && last.status === "running" ? last.id : null;
          const Icon = wf.icon;

          return (
            <div
              key={wf.id}
              className="bg-zinc-900 border border-zinc-800 p-5 flex flex-col"
            >
              <div className="flex items-start gap-3 mb-3">
                <div className="p-2 bg-zinc-800">
                  <Icon size={18} className="text-zinc-400" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-medium text-zinc-200">
                    {wf.label}
                  </h3>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    {wf.description}
                  </p>
                </div>
              </div>

              {wf.params.length > 0 && (
                <div className="space-y-2 mb-4">
                  {wf.params.map((p) => (
                    <div key={p.key}>
                      <label className="text-xs text-zinc-500 block mb-1">
                        {p.label}
                      </label>
                      <input
                        type={p.type}
                        placeholder={p.placeholder}
                        value={paramValues[wf.id]?.[p.key] ?? ""}
                        onChange={(e) =>
                          setParam(
                            wf.id,
                            p.key,
                            p.type === "number"
                              ? Number(e.target.value)
                              : e.target.value
                          )
                        }
                        className="bg-zinc-950 border border-zinc-800 text-sm text-zinc-300 placeholder-zinc-600 px-2 py-1.5 w-full focus:outline-none focus:border-zinc-700"
                      />
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-auto flex items-center justify-between pt-3 border-t border-zinc-800">
                {last && (
                  <div className="flex items-center gap-2">
                    <StatusBadge status={last.status} />
                    <span className="text-xs text-zinc-600">
                      {formatDate(last.triggered_at)}
                    </span>
                  </div>
                )}
                {!last && <span />}
                <div className="flex items-center gap-2">
                  {liveRunId && (
                    <button
                      onClick={() => cancelMut.mutate(liveRunId)}
                      disabled={cancelMut.isPending}
                      className="flex items-center gap-1.5 text-sm font-medium text-zinc-100 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 px-3 py-1.5 transition-colors"
                      title="Stop the active run for this workflow"
                    >
                      <Square size={14} /> Stop
                    </button>
                  )}
                  <button
                    onClick={() =>
                      triggerMut.mutate({
                        workflow: wf.id,
                        params: paramValues[wf.id],
                      })
                    }
                    disabled={isRunning || !!liveRunId}
                    className="flex items-center gap-1.5 text-sm font-medium text-zinc-100 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-3 py-1.5 transition-colors"
                  >
                    {isRunning ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Play size={14} />
                    )}
                    Run
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
