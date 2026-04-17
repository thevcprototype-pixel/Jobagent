import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Activity, ChevronRight, Square, StopCircle } from "lucide-react";
import {
  cancelAllRuns,
  cancelRun,
  listRuns,
  type AgentRun,
  type AgentRunStatus,
} from "@/api/client";
import StatusBadge from "@/components/StatusBadge";
import EmptyState from "@/components/EmptyState";
import { formatTime } from "@/utils/datetime";

const statusOrder: AgentRunStatus[] = [
  "running",
  "queued",
  "completed",
  "failed",
  "cancelled",
];

export default function RunsPage() {
  const qc = useQueryClient();
  const runs = useQuery({
    queryKey: ["runs"],
    queryFn: () => listRuns({ limit: 100 }),
    refetchInterval: 4000,
  });

  const cancelMut = useMutation({
    mutationFn: (id: string) => cancelRun(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["runs"] }),
  });
  const cancelAllMut = useMutation({
    mutationFn: () => cancelAllRuns(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["runs"] }),
  });

  const grouped = (runs.data ?? []).reduce<Record<string, AgentRun[]>>(
    (acc, run) => {
      (acc[run.status] ??= []).push(run);
      return acc;
    },
    {}
  );

  const activeCount =
    (grouped.running?.length ?? 0) + (grouped.queued?.length ?? 0);

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-lg font-semibold text-zinc-100">Live Runs</h1>
        <div className="flex items-center gap-3">
          <span className="text-xs text-zinc-500">
            {runs.data ? `${runs.data.length} run(s)` : "loading…"}
          </span>
          {activeCount > 0 && (
            <button
              onClick={() => {
                if (
                  window.confirm(
                    `Cancel ${activeCount} running/queued run(s)? This will mark every active step as cancelled.`
                  )
                ) {
                  cancelAllMut.mutate();
                }
              }}
              disabled={cancelAllMut.isPending}
              className="flex items-center gap-1.5 text-xs font-medium text-zinc-100 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 px-2.5 py-1 transition-colors"
            >
              <StopCircle size={12} /> Stop all ({activeCount})
            </button>
          )}
        </div>
      </div>

      {(!runs.data || runs.data.length === 0) && (
        <EmptyState
          icon={Activity}
          title="No runs yet"
          message="Trigger a skill or workflow to see live agent activity here."
        />
      )}

      <div className="space-y-6">
        {statusOrder.map((status) => {
          const items = grouped[status];
          if (!items || items.length === 0) return null;
          return (
            <section key={status}>
              <h2 className="text-xs uppercase tracking-wider text-zinc-500 mb-2">
                {status} · {items.length}
              </h2>
              <div className="bg-zinc-900 border border-zinc-800 divide-y divide-zinc-800">
                {items.map((run) => (
                  <RunRow
                    key={run.id}
                    run={run}
                    onCancel={(id) => cancelMut.mutate(id)}
                    cancelling={
                      cancelMut.isPending && cancelMut.variables === run.id
                    }
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function RunRow({
  run,
  onCancel,
  cancelling,
}: {
  run: AgentRun;
  onCancel: (id: string) => void;
  cancelling: boolean;
}) {
  const stoppable = run.status === "running" || run.status === "queued";
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-zinc-800/40 transition-colors">
      <Link to={`/runs/${run.id}`} className="min-w-0 flex-1">
        <div className="flex items-center gap-2 mb-0.5">
          <span className="text-sm text-zinc-200">{run.skill}</span>
          {run.workflow && (
            <span className="text-xs text-zinc-500">· {run.workflow}</span>
          )}
          {run.status_detail && (
            <span className="text-[10px] uppercase tracking-wider text-amber-400 bg-amber-500/10 px-1.5 py-0.5">
              {run.status_detail}
            </span>
          )}
        </div>
        <div className="text-xs text-zinc-500 truncate">
          {run.task_description ?? "(no task)"}
        </div>
      </Link>
      <div className="flex items-center gap-3 flex-shrink-0">
        <span className="text-xs text-zinc-600 tabular-nums">
          {run.steps_taken} steps
        </span>
        <StatusBadge status={run.status} />
        <span className="text-xs text-zinc-600 tabular-nums w-24 text-right">
          {formatTime(run.created_at)}
        </span>
        {stoppable && (
          <button
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onCancel(run.id);
            }}
            disabled={cancelling}
            title="Stop this run"
            className="flex items-center gap-1 text-xs text-zinc-300 hover:text-rose-300 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 px-2 py-1 transition-colors"
          >
            <Square size={11} /> Stop
          </button>
        )}
        <Link to={`/runs/${run.id}`}>
          <ChevronRight size={14} className="text-zinc-600" />
        </Link>
      </div>
    </div>
  );
}
