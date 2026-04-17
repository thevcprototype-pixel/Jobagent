import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Square,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  FlaskConical,
} from "lucide-react";
import {
  fetchRun,
  streamRun,
  cancelRun,
  approveRun,
  resumeRun,
  type AgentRun,
  type AgentRunEvent,
} from "@/api/client";
import StatusBadge from "@/components/StatusBadge";
import Modal from "@/components/Modal";
import { formatTimeWithSeconds, parseServerDate } from "@/utils/datetime";

export default function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [events, setEvents] = useState<AgentRunEvent[]>([]);
  const [run, setRun] = useState<AgentRun | null>(null);
  const [captchaDismissed, setCaptchaDismissed] = useState(false);
  const [loginDismissed, setLoginDismissed] = useState(false);
  const eventsEndRef = useRef<HTMLDivElement | null>(null);
  const seenIds = useRef<Set<number>>(new Set());

  const initial = useQuery({
    queryKey: ["run", id],
    queryFn: () => fetchRun(id!),
    enabled: !!id,
    refetchInterval: false,
  });

  // Seed from REST then upgrade to live SSE.
  useEffect(() => {
    if (!initial.data) return;
    setRun(initial.data.run);
    setEvents(initial.data.events);
    seenIds.current = new Set(initial.data.events.map((e) => e.id));
  }, [initial.data]);

  useEffect(() => {
    if (!id) return;
    if (!initial.data) return;

    const isTerminal = ["completed", "failed", "cancelled"].includes(
      initial.data.run.status
    );
    if (isTerminal) return;

    const es = streamRun(
      id,
      (evt) => {
        // SSE replay always includes id=-1 for live events; persisted ones
        // carry the row id and let us dedupe against the REST seed.
        if (evt.id > 0 && seenIds.current.has(evt.id)) return;
        if (evt.id > 0) seenIds.current.add(evt.id);
        setEvents((prev) => [...prev, evt]);
      },
      (closed) => {
        if (closed) setRun(closed);
      }
    );
    return () => es.close();
  }, [id, initial.data]);

  // Auto-scroll new events into view.
  useEffect(() => {
    eventsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [events.length]);

  // A run parks in `running` with `status_detail='captcha'` when the agent
  // hits a challenge we will never solve programmatically. The subprocess is
  // SIGSTOPed server-side; the dashboard shows a modal pointing the user at
  // the live OpenClaw window. "I solved it" hits /resume (SIGCONT).
  const captchaEvent = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].type === "captcha_detected") return events[i];
      if (events[i].type === "log") {
        const p = events[i].payload as { captcha_cleared?: boolean } | null;
        if (p?.captcha_cleared) return null;
      }
    }
    return null;
  }, [events]);

  if (!id) return null;
  if (initial.isLoading || !run) {
    return <div className="text-zinc-500 text-sm">Loading run…</div>;
  }

  const isRunning = run.status === "running";
  const awaitingApproval =
    run.status === "queued" && run.status_detail === "awaiting_approval";
  // Trust the event stream here — status_detail on the `run` row lags until
  // the next REST fetch, but captcha_detected lands in events instantly.
  const onCaptcha =
    run.status === "running" &&
    (run.status_detail === "captcha" || captchaEvent != null);

  const loginEvent = (() => {
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].type === "login_required") return events[i];
      if (events[i].type === "log") {
        const p = events[i].payload as { login_cleared?: boolean } | null;
        if (p?.login_cleared) return null;
      }
    }
    return null;
  })();
  const onLogin =
    run.status === "running" &&
    (run.status_detail === "login_required" || loginEvent != null);
  const paramsDryRun = (() => {
    try {
      const parsed = JSON.parse(run.params_json ?? "{}");
      return parsed?.dry_run === true;
    } catch {
      return false;
    }
  })();

  return (
    <div className="flex flex-col h-full max-w-5xl">
      <Link
        to="/runs"
        className="flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-300 mb-3"
      >
        <ArrowLeft size={12} /> back to runs
      </Link>

      <header className="flex items-start justify-between mb-4 gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-lg font-semibold text-zinc-100 truncate">
              {run.skill}
            </h1>
            {run.workflow && (
              <span className="text-xs text-zinc-500">· {run.workflow}</span>
            )}
            <StatusBadge status={run.status} />
          </div>
          <p className="text-sm text-zinc-400 max-w-2xl truncate">
            {run.task_description ?? "(no task)"}
          </p>
          <div className="text-xs text-zinc-500 mt-1 flex flex-wrap gap-3">
            <span>
              created{" "}
              {parseServerDate(run.created_at)?.toLocaleString(undefined, {
                hour: "2-digit",
                minute: "2-digit",
                day: "2-digit",
                month: "short",
              })}
            </span>
            <span>{run.steps_taken} steps</span>
            {run.pid && <span>pid {run.pid}</span>}
            {run.final_url && (
              <a
                className="text-blue-400 hover:underline truncate"
                href={run.final_url}
                target="_blank"
                rel="noreferrer"
              >
                {run.final_url}
              </a>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          {awaitingApproval && (
            <button
              onClick={() => approveRun(id).then((r) => setRun(r))}
              className="flex items-center gap-1.5 text-sm font-medium text-zinc-100 bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 transition-colors"
            >
              <ShieldCheck size={14} /> Approve
            </button>
          )}
          {isRunning && (
            <button
              onClick={() => cancelRun(id).then((r) => setRun(r.run))}
              className="flex items-center gap-1.5 text-sm font-medium text-zinc-100 bg-zinc-800 hover:bg-zinc-700 px-3 py-1.5 transition-colors"
            >
              <Square size={14} /> Cancel
            </button>
          )}
        </div>
      </header>

      {paramsDryRun && (
        <div className="bg-amber-500/10 border border-amber-500/30 px-3 py-2 mb-4 flex items-center gap-2">
          <FlaskConical size={14} className="text-amber-400 flex-shrink-0" />
          <span className="text-xs text-amber-200">
            Dry-run mode — the agent will simulate but never submit
            irreversible actions.
          </span>
        </div>
      )}

      {run.error && (
        <div className="bg-rose-500/10 border border-rose-500/30 px-3 py-2 mb-4 flex items-start gap-2">
          <AlertTriangle size={14} className="text-rose-400 mt-0.5 flex-shrink-0" />
          <span className="text-sm text-rose-200 break-all">{run.error}</span>
        </div>
      )}

      {onCaptcha && !captchaDismissed && (
        <Modal
          open
          onClose={() => setCaptchaDismissed(true)}
          title="CAPTCHA detected — action required"
        >
          <div className="space-y-4">
            <div className="flex items-start gap-2 text-sm text-amber-200 bg-amber-500/10 border border-amber-500/30 p-3">
              <ShieldAlert size={16} className="text-amber-400 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">The agent is paused.</p>
                <p className="text-xs text-amber-200/80 mt-1">
                  Switch to the OpenClaw browser window, solve the challenge
                  manually, then click "I solved it" to continue. The
                  subprocess is frozen (SIGSTOP) so no extra steps will fire.
                </p>
                {captchaEvent?.payload && (
                  <p className="text-[10px] text-amber-300/70 mt-2 font-mono break-all">
                    {(captchaEvent.payload as { url?: string }).url ?? ""}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800">
              <button
                onClick={() => cancelRun(id).then((r) => setRun(r.run))}
                className="text-sm text-zinc-400 hover:text-zinc-200 px-3 py-1.5"
              >
                Cancel run
              </button>
              <button
                onClick={() =>
                  resumeRun(id).then((r) => {
                    setRun(r);
                    setCaptchaDismissed(true);
                  })
                }
                className="flex items-center gap-1.5 text-sm font-medium text-zinc-100 bg-blue-600 hover:bg-blue-500 px-3 py-1.5 transition-colors"
              >
                <ShieldCheck size={14} /> I solved it — continue
              </button>
            </div>
          </div>
        </Modal>
      )}

      {onLogin && !loginDismissed && (
        <Modal
          open
          onClose={() => setLoginDismissed(true)}
          title="Login required — please sign in"
        >
          <div className="space-y-4">
            <div className="flex items-start gap-2 text-sm text-blue-200 bg-blue-500/10 border border-blue-500/30 p-3">
              <ShieldAlert size={16} className="text-blue-400 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">The agent is paused for login.</p>
                <p className="text-xs text-blue-200/80 mt-1">
                  Switch to the OpenClaw browser window and sign in with your
                  credentials. The subprocess is frozen (SIGSTOP) so no extra
                  steps will fire. Click "I'm signed in" when done.
                </p>
                {loginEvent?.payload && (
                  <p className="text-[10px] text-blue-300/70 mt-2 font-mono break-all">
                    {(loginEvent.payload as { url?: string; reason?: string }).url ?? ""}
                    {(loginEvent.payload as { reason?: string }).reason
                      ? ` — ${(loginEvent.payload as { reason?: string }).reason}`
                      : ""}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800">
              <button
                onClick={() => cancelRun(id).then((r) => setRun(r.run))}
                className="text-sm text-zinc-400 hover:text-zinc-200 px-3 py-1.5"
              >
                Cancel run
              </button>
              <button
                onClick={() =>
                  resumeRun(id).then((r) => {
                    setRun(r);
                    setLoginDismissed(true);
                  })
                }
                className="flex items-center gap-1.5 text-sm font-medium text-zinc-100 bg-blue-600 hover:bg-blue-500 px-3 py-1.5 transition-colors"
              >
                <ShieldCheck size={14} /> I'm signed in — continue
              </button>
            </div>
          </div>
        </Modal>
      )}

      <div className="flex-1 bg-zinc-900 border border-zinc-800 overflow-hidden flex flex-col">
        <div className="px-4 py-2 border-b border-zinc-800 flex items-center justify-between">
          <span className="text-xs uppercase tracking-wider text-zinc-500">
            Event log
          </span>
          <span className="text-xs text-zinc-600">{events.length}</span>
        </div>
        <div className="flex-1 overflow-auto p-3 font-mono text-xs space-y-1">
          {events.length === 0 && (
            <div className="text-zinc-600">Waiting for events…</div>
          )}
          {events.map((evt, idx) => (
            <EventRow key={evt.id > 0 ? evt.id : `live-${idx}`} evt={evt} />
          ))}
          <div ref={eventsEndRef} />
        </div>
      </div>
    </div>
  );
}

function EventRow({ evt }: { evt: AgentRunEvent }) {
  const color = colorForType(evt.type);
  const summary = summarize(evt);
  const ts = formatTimeWithSeconds(evt.ts);
  return (
    <div className="flex items-start gap-2">
      <span className="text-zinc-600 tabular-nums">{ts}</span>
      <span className={`uppercase tracking-wider ${color} w-32 flex-shrink-0`}>
        {evt.type}
      </span>
      <span className="text-zinc-300 break-all flex-1">{summary}</span>
    </div>
  );
}

function colorForType(type: string): string {
  switch (type) {
    case "step":
      return "text-blue-400";
    case "job_found":
      return "text-emerald-400";
    case "captcha_detected":
      return "text-amber-400";
    case "error":
    case "stderr":
      return "text-rose-400";
    case "run_complete":
      return "text-emerald-400";
    case "run_started":
      return "text-cyan-400";
    default:
      return "text-zinc-500";
  }
}

function summarize(evt: AgentRunEvent): string {
  const p = (evt.payload ?? {}) as Record<string, unknown>;
  if (evt.type === "step") {
    const action = p.action as { type?: string; ref?: string; reasoning?: string } | undefined;
    const ok = (p.ok as boolean) === true ? "ok" : "fail";
    return `#${(p.step as number) ?? "?"} ${action?.type ?? "?"} ref=${action?.ref ?? "—"} [${ok}] ${
      action?.reasoning ?? ""
    }`;
  }
  if (evt.type === "run_started") {
    return `task="${(p.task as string) ?? ""}" plugin=${(p.plugin as string) ?? ""}`;
  }
  if (evt.type === "run_complete") {
    return `status=${(p.status as string) ?? ""} steps=${(p.steps as number) ?? 0} ${
      (p.summary as string) ?? ""
    }`;
  }
  if (evt.type === "job_found") {
    const data = p.data as Record<string, unknown> | undefined;
    return `${(data?.title as string) ?? "?"} @ ${(data?.company as string) ?? "?"}`;
  }
  if (evt.type === "captcha_detected") {
    return `${(p.url as string) ?? ""}`;
  }
  if (evt.type === "error") {
    return (p.message as string) ?? JSON.stringify(p);
  }
  if (evt.type === "stderr" || evt.type === "stdout" || evt.type === "log") {
    return (p.message as string) ?? "";
  }
  return JSON.stringify(p).slice(0, 200);
}
