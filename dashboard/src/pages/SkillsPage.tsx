import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Boxes,
  Play,
  Pencil,
  Loader2,
  Save,
  ShieldAlert,
  Clock,
} from "lucide-react";
import {
  fetchSkills,
  fetchSkill,
  runSkill,
  updateSkill,
  type SkillSummary,
  type SkillInputSpec,
  type SkillFrontmatter,
} from "@/api/client";
import StatusBadge from "@/components/StatusBadge";
import EmptyState from "@/components/EmptyState";
import Modal from "@/components/Modal";

export default function SkillsPage() {
  const skills = useQuery({
    queryKey: ["skills"],
    queryFn: fetchSkills,
    refetchInterval: 8000,
  });

  const [runOpen, setRunOpen] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<string, SkillSummary[]>();
    for (const s of skills.data ?? []) {
      const cat = s.frontmatter.category ?? "uncategorized";
      (map.get(cat) ?? map.set(cat, []).get(cat)!).push(s);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [skills.data]);

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-lg font-semibold text-zinc-100">Skills</h1>
        <span className="text-xs text-zinc-500">
          {skills.data ? `${skills.data.length} skill(s)` : "loading…"}
        </span>
      </div>

      {(!skills.data || skills.data.length === 0) && !skills.isLoading && (
        <EmptyState
          icon={Boxes}
          title="No skills found"
          message="Add a SKILL.md under skills/<name>/ to register a new skill."
        />
      )}

      <div className="space-y-8">
        {grouped.map(([category, items]) => (
          <section key={category}>
            <h2 className="text-xs uppercase tracking-wider text-zinc-500 mb-3">
              {category} · {items.length}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {items.map((s) => (
                <SkillCard
                  key={s.name}
                  skill={s}
                  onRun={() => setRunOpen(s.name)}
                  onEdit={() => setEditOpen(s.name)}
                />
              ))}
            </div>
          </section>
        ))}
      </div>

      {runOpen && (
        <RunSkillModal
          name={runOpen}
          onClose={() => setRunOpen(null)}
        />
      )}
      {editOpen && (
        <EditSkillModal
          name={editOpen}
          onClose={() => setEditOpen(null)}
        />
      )}
    </div>
  );
}

function SkillCard({
  skill,
  onRun,
  onEdit,
}: {
  skill: SkillSummary;
  onRun: () => void;
  onEdit: () => void;
}) {
  const fm = skill.frontmatter;
  const last = skill.last_run;
  return (
    <div className="bg-zinc-900 border border-zinc-800 p-5 flex flex-col">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-zinc-200">
            {fm.title ?? fm.name}
          </h3>
          <p className="text-xs text-zinc-500 mt-0.5 line-clamp-2">
            {fm.description}
          </p>
        </div>
        {fm.estimated_runtime_min != null && (
          <span className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-zinc-600 flex-shrink-0">
            <Clock size={10} /> ~{fm.estimated_runtime_min}m
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 mt-2 text-[10px] uppercase tracking-wider text-zinc-500">
        {fm.plugin && (
          <span className="bg-zinc-800/70 px-1.5 py-0.5">
            plugin · {fm.plugin}
          </span>
        )}
        {(fm.outputs ?? []).map((o) => (
          <span key={o} className="bg-zinc-800/70 px-1.5 py-0.5">
            writes · {o}
          </span>
        ))}
        {fm.safety && fm.safety.length > 0 && (
          <span className="flex items-center gap-1 text-amber-500">
            <ShieldAlert size={10} /> {fm.safety.length} safety rule(s)
          </span>
        )}
      </div>

      <div className="mt-auto flex items-center justify-between pt-4 border-t border-zinc-800 mt-4">
        <div className="min-w-0">
          {last ? (
            <div className="flex items-center gap-2">
              <StatusBadge status={last.status} />
              <span className="text-xs text-zinc-600 tabular-nums">
                {last.steps_taken} steps
              </span>
            </div>
          ) : (
            <span className="text-xs text-zinc-600">never run</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onEdit}
            className="flex items-center gap-1.5 text-xs text-zinc-300 hover:text-zinc-100 bg-zinc-800 hover:bg-zinc-700 px-2.5 py-1.5 transition-colors"
          >
            <Pencil size={12} /> Edit
          </button>
          <button
            onClick={onRun}
            className="flex items-center gap-1.5 text-xs font-medium text-zinc-100 bg-blue-600 hover:bg-blue-500 px-2.5 py-1.5 transition-colors"
          >
            <Play size={12} /> Run
          </button>
        </div>
      </div>
    </div>
  );
}

function RunSkillModal({ name, onClose }: { name: string; onClose: () => void }) {
  const navigate = useNavigate();
  const detail = useQuery({
    queryKey: ["skill", name],
    queryFn: () => fetchSkill(name),
  });
  const [paramValues, setParamValues] = useState<Record<string, unknown>>({});
  const [awaitingApproval, setAwaitingApproval] = useState(false);

  const inputs = detail.data?.frontmatter.inputs ?? [];

  const runMut = useMutation({
    mutationFn: () =>
      runSkill(name, {
        params: paramValues,
        awaiting_approval: awaitingApproval,
      }),
    onSuccess: (run) => {
      onClose();
      navigate(`/runs/${run.id}`);
    },
  });

  function setValue(key: string, value: unknown) {
    setParamValues((prev) => ({ ...prev, [key]: value }));
  }

  return (
    <Modal open onClose={onClose} title={`Run · ${detail.data?.frontmatter.title ?? name}`}>
      {detail.isLoading && (
        <div className="text-sm text-zinc-500">Loading skill…</div>
      )}
      {detail.data && (
        <div className="space-y-4">
          <p className="text-xs text-zinc-500 leading-relaxed">
            {detail.data.frontmatter.description}
          </p>

          {inputs.length === 0 && (
            <div className="text-xs text-zinc-600">
              This skill takes no parameters.
            </div>
          )}

          {inputs.map((input) => (
            <InputField
              key={input.key}
              spec={input}
              value={paramValues[input.key]}
              onChange={(v) => setValue(input.key, v)}
            />
          ))}

          <label className="flex items-center gap-2 text-xs text-zinc-400 select-none">
            <input
              type="checkbox"
              checked={awaitingApproval}
              onChange={(e) => setAwaitingApproval(e.target.checked)}
              className="accent-blue-500"
            />
            Queue behind approval gate (don&apos;t spawn yet)
          </label>

          {runMut.error && (
            <div className="text-xs text-rose-400">
              {(runMut.error as Error).message}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800">
            <button
              onClick={onClose}
              className="text-sm text-zinc-400 hover:text-zinc-200 px-3 py-1.5 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={() => runMut.mutate()}
              disabled={runMut.isPending}
              className="flex items-center gap-1.5 text-sm font-medium text-zinc-100 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-3 py-1.5 transition-colors"
            >
              {runMut.isPending ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Play size={14} />
              )}
              {awaitingApproval ? "Queue" : "Run now"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function InputField({
  spec,
  value,
  onChange,
}: {
  spec: SkillInputSpec;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const label = (
    <label className="text-xs text-zinc-500 block mb-1">
      {spec.label ?? spec.key}
      {spec.required && <span className="text-rose-400 ml-1">*</span>}
    </label>
  );

  const cls =
    "bg-zinc-950 border border-zinc-800 text-sm text-zinc-200 placeholder-zinc-600 px-2 py-1.5 w-full focus:outline-none focus:border-zinc-700";

  if (spec.type === "boolean") {
    return (
      <div>
        {label}
        <label className="flex items-center gap-2 text-sm text-zinc-300">
          <input
            type="checkbox"
            checked={(value ?? spec.default ?? false) === true}
            onChange={(e) => onChange(e.target.checked)}
            className="accent-blue-500"
          />
          enabled
        </label>
      </div>
    );
  }

  if (spec.type === "select") {
    return (
      <div>
        {label}
        <select
          className={cls}
          value={
            typeof value === "string"
              ? value
              : (spec.default as string | undefined) ?? ""
          }
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">— pick one —</option>
          {(spec.options ?? []).map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div>
      {label}
      <input
        type={spec.type === "number" ? "number" : "text"}
        placeholder={spec.placeholder}
        value={
          value == null
            ? (spec.default as string | number | undefined) ?? ""
            : String(value)
        }
        onChange={(e) =>
          onChange(
            spec.type === "number"
              ? e.target.value === ""
                ? undefined
                : Number(e.target.value)
              : e.target.value
          )
        }
        className={cls}
      />
      {spec.description && (
        <p className="text-[10px] text-zinc-600 mt-1">{spec.description}</p>
      )}
    </div>
  );
}

function EditSkillModal({ name, onClose }: { name: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ["skill", name],
    queryFn: () => fetchSkill(name),
  });
  const [body, setBody] = useState("");
  const [fm, setFm] = useState<Partial<SkillFrontmatter>>({});

  useEffect(() => {
    if (detail.data) {
      setBody(detail.data.body);
      setFm({
        title: detail.data.frontmatter.title,
        description: detail.data.frontmatter.description,
      });
    }
  }, [detail.data]);

  const saveMut = useMutation({
    mutationFn: () => updateSkill(name, { body, frontmatter: fm }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["skills"] });
      queryClient.invalidateQueries({ queryKey: ["skill", name] });
      onClose();
    },
  });

  return (
    <Modal open onClose={onClose} title={`Edit · ${name}`}>
      {detail.isLoading && (
        <div className="text-sm text-zinc-500">Loading skill…</div>
      )}
      {detail.data && (
        <div className="space-y-3">
          <div>
            <label className="text-xs text-zinc-500 block mb-1">Title</label>
            <input
              value={fm.title ?? ""}
              onChange={(e) => setFm((p) => ({ ...p, title: e.target.value }))}
              className="bg-zinc-950 border border-zinc-800 text-sm text-zinc-200 px-2 py-1.5 w-full focus:outline-none focus:border-zinc-700"
            />
          </div>
          <div>
            <label className="text-xs text-zinc-500 block mb-1">
              Description
            </label>
            <input
              value={fm.description ?? ""}
              onChange={(e) =>
                setFm((p) => ({ ...p, description: e.target.value }))
              }
              className="bg-zinc-950 border border-zinc-800 text-sm text-zinc-200 px-2 py-1.5 w-full focus:outline-none focus:border-zinc-700"
            />
          </div>
          <div>
            <label className="text-xs text-zinc-500 block mb-1">
              SKILL.md body
            </label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 px-3 py-2 w-full h-72 font-mono leading-relaxed focus:outline-none focus:border-zinc-700 resize-y"
            />
            <p className="text-[10px] text-zinc-600 mt-1">
              Frontmatter (inputs, plugin, safety) lives in the file head and
              is preserved across edits.
            </p>
          </div>

          {saveMut.error && (
            <div className="text-xs text-rose-400">
              {(saveMut.error as Error).message}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800">
            <button
              onClick={onClose}
              className="text-sm text-zinc-400 hover:text-zinc-200 px-3 py-1.5 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={() => saveMut.mutate()}
              disabled={saveMut.isPending}
              className="flex items-center gap-1.5 text-sm font-medium text-zinc-100 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-3 py-1.5 transition-colors"
            >
              {saveMut.isPending ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Save size={14} />
              )}
              Save
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
