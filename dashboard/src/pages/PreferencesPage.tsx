import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Trash2, ShieldAlert, FlaskConical } from "lucide-react";
import {
  fetchPreferences,
  updatePreferences,
  fetchBrowserProfile,
  clearBrowserProfile,
} from "@/api/client";
import type { Preferences } from "@/api/client";

interface FieldDef {
  key: keyof Preferences;
  label: string;
  type: "text" | "number" | "select" | "toggle";
  placeholder?: string;
  options?: string[];
  section: string;
  hint?: string;
}

const FIELDS: FieldDef[] = [
  {
    key: "job_titles",
    label: "Job Titles",
    type: "text",
    placeholder: "e.g. Software Engineer, Full Stack Developer",
    section: "Job Search",
  },
  {
    key: "locations",
    label: "Locations",
    type: "text",
    placeholder: "e.g. London, UK or New York, NY",
    section: "Job Search",
  },
  {
    key: "remote_preference",
    label: "Remote Preference",
    type: "select",
    options: ["any", "remote", "hybrid", "onsite"],
    section: "Job Search",
  },
  {
    key: "salary_min",
    label: "Minimum Salary (CAD)",
    type: "number",
    placeholder: "e.g. 80000",
    section: "Job Search",
  },
  {
    key: "keywords",
    label: "Keywords",
    type: "text",
    placeholder: "e.g. React, TypeScript, Node.js",
    section: "Job Search",
  },
  {
    key: "excluded_companies",
    label: "Excluded Companies",
    type: "text",
    placeholder: "e.g. CompanyA, CompanyB",
    section: "Job Search",
  },
  {
    key: "daily_apply_limit",
    label: "Daily Apply Limit",
    type: "number",
    placeholder: "10",
    section: "Agent Settings",
  },
  {
    key: "follow_up_days",
    label: "Follow-up After (days)",
    type: "number",
    placeholder: "5",
    section: "Agent Settings",
  },
  {
    key: "llm_endpoint",
    label: "LLM Endpoint",
    type: "text",
    placeholder: "http://localhost:11434/v1",
    section: "Agent Settings",
  },
  {
    key: "llm_model",
    label: "LLM Model",
    type: "text",
    placeholder: "qwen2.5:7b",
    section: "Agent Settings",
  },
  {
    key: "dry_run",
    label: "Global dry-run mode",
    type: "toggle",
    section: "Safety",
    hint: "When on, every agent run is forced into simulation — no submissions, no irreversible actions. Turn off only after validating approval gates.",
  },
];

export default function PreferencesPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Preferences>({});
  const [saved, setSaved] = useState(false);

  const prefs = useQuery({
    queryKey: ["preferences"],
    queryFn: fetchPreferences,
  });

  useEffect(() => {
    if (prefs.data) setForm(prefs.data);
  }, [prefs.data]);

  const saveMut = useMutation({
    mutationFn: () => updatePreferences(form),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["preferences"] });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    },
  });

  function updateField(key: keyof Preferences, value: string | number) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  const sections = [...new Set(FIELDS.map((f) => f.section))];

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-lg font-semibold text-zinc-100">Preferences</h1>
        <button
          onClick={() => saveMut.mutate()}
          disabled={saveMut.isPending}
          className="flex items-center gap-2 text-sm font-medium text-zinc-100 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-4 py-2 transition-colors"
        >
          {saved ? (
            <>
              <Check size={14} />
              Saved
            </>
          ) : (
            "Save"
          )}
        </button>
      </div>

      <div className="space-y-8 max-w-2xl">
        {sections.map((section) => (
          <div key={section}>
            <h2 className="text-sm font-medium text-zinc-400 mb-4 uppercase tracking-wider">
              {section}
            </h2>
            <div className="space-y-4">
              {FIELDS.filter((f) => f.section === section).map((field) => (
                <div key={field.key}>
                  <label className="text-sm text-zinc-300 block mb-1.5">
                    {field.label}
                  </label>
                  {field.type === "select" ? (
                    <select
                      value={(form[field.key] as string) ?? ""}
                      onChange={(e) =>
                        updateField(field.key, e.target.value)
                      }
                      className="bg-zinc-900 border border-zinc-800 text-sm text-zinc-200 px-3 py-2 w-full focus:outline-none focus:border-zinc-700"
                    >
                      {field.options!.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : field.type === "toggle" ? (
                    <label className="flex items-center gap-2 text-sm text-zinc-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={
                          String(form[field.key] ?? "").toLowerCase() === "true"
                        }
                        onChange={(e) =>
                          updateField(field.key, e.target.checked ? "true" : "false")
                        }
                        className="accent-blue-500 h-4 w-4"
                      />
                      <span>
                        {String(form[field.key] ?? "").toLowerCase() === "true"
                          ? "enabled"
                          : "disabled"}
                      </span>
                    </label>
                  ) : (
                    <input
                      type={field.type}
                      value={(form[field.key] as string | number) ?? ""}
                      onChange={(e) =>
                        updateField(
                          field.key,
                          field.type === "number"
                            ? Number(e.target.value)
                            : e.target.value
                        )
                      }
                      placeholder={field.placeholder}
                      className="bg-zinc-900 border border-zinc-800 text-sm text-zinc-200 placeholder-zinc-600 px-3 py-2 w-full focus:outline-none focus:border-zinc-700"
                    />
                  )}
                  {field.hint && (
                    <p className="text-xs text-zinc-500 mt-1.5 leading-relaxed">
                      {field.hint}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}

        <BrowserProfileSection />
      </div>
    </div>
  );
}

function BrowserProfileSection() {
  const queryClient = useQueryClient();
  const profile = useQuery({
    queryKey: ["browser-profile"],
    queryFn: fetchBrowserProfile,
  });

  const clearMut = useMutation({
    mutationFn: clearBrowserProfile,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["browser-profile"] });
    },
  });

  const [confirmOpen, setConfirmOpen] = useState(false);
  const sizeMb =
    profile.data != null ? (profile.data.size_bytes / (1024 * 1024)).toFixed(1) : "—";

  return (
    <div>
      <h2 className="text-sm font-medium text-zinc-400 mb-4 uppercase tracking-wider">
        Browser Profile
      </h2>
      <div className="bg-zinc-900 border border-zinc-800 p-4">
        <div className="flex items-start gap-3 mb-3">
          <FlaskConical size={16} className="text-zinc-500 mt-0.5 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm text-zinc-200">
              OpenClaw profile
              {profile.data && (
                <span className="text-zinc-500 ml-2">· {profile.data.profile}</span>
              )}
            </p>
            <p className="text-xs text-zinc-500 mt-1 break-all">
              {profile.isLoading
                ? "loading…"
                : profile.data?.exists
                  ? `${profile.data.file_count} files · ${sizeMb} MB — ${profile.data.path}`
                  : `no profile yet — ${profile.data?.path ?? ""}`}
            </p>
          </div>
        </div>

        {clearMut.data && (
          <div className="text-xs text-emerald-400 mb-3">
            {clearMut.data.cleared
              ? "Profile cleared. You will need to log in again on next run."
              : `Nothing to clear — ${clearMut.data.reason ?? "no profile found"}.`}
          </div>
        )}
        {clearMut.error && (
          <div className="text-xs text-rose-400 mb-3">
            {(clearMut.error as Error).message}
          </div>
        )}

        {!confirmOpen ? (
          <button
            onClick={() => setConfirmOpen(true)}
            disabled={!profile.data?.exists}
            className="flex items-center gap-1.5 text-xs text-zinc-300 hover:text-zinc-100 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed px-3 py-1.5 transition-colors"
          >
            <Trash2 size={12} /> Clear browser profile
          </button>
        ) : (
          <div className="flex items-center gap-2 bg-rose-500/10 border border-rose-500/30 p-3">
            <ShieldAlert size={14} className="text-rose-400 flex-shrink-0" />
            <span className="text-xs text-rose-200 flex-1">
              Wipes cookies and logins for this profile. Irreversible.
            </span>
            <button
              onClick={() => setConfirmOpen(false)}
              className="text-xs text-zinc-400 hover:text-zinc-200 px-2 py-1"
            >
              Cancel
            </button>
            <button
              onClick={() => {
                clearMut.mutate();
                setConfirmOpen(false);
              }}
              className="text-xs font-medium text-zinc-100 bg-rose-600 hover:bg-rose-500 px-2 py-1 transition-colors"
            >
              Confirm clear
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
