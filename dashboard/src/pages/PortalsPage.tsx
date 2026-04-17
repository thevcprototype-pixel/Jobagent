import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  ExternalLink,
  RefreshCw,
  Plus,
  Play,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { clsx } from "clsx";
import {
  fetchPortals,
  createPortal,
  updatePortal,
  deletePortal,
  scanPortal,
  scanAllPortals,
  detectPortalAts,
  type Portal,
  type AtsType,
} from "@/api/client";
import Modal from "@/components/Modal";
import EmptyState from "@/components/EmptyState";
import { parseServerDate } from "@/utils/datetime";

const ATS_LABELS: Record<AtsType, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  bamboohr: "BambooHR",
  workday: "Workday",
  custom: "Custom",
};

const ATS_COLORS: Record<AtsType, string> = {
  greenhouse: "bg-green-500/10 text-green-400 border-green-500/20",
  lever: "bg-purple-500/10 text-purple-400 border-purple-500/20",
  ashby: "bg-blue-500/10 text-blue-400 border-blue-500/20",
  bamboohr: "bg-yellow-500/10 text-yellow-400 border-yellow-500/20",
  workday: "bg-orange-500/10 text-orange-400 border-orange-500/20",
  custom: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
};

function formatDate(iso: string | null): string {
  if (!iso) return "Never";
  const d = parseServerDate(iso);
  if (!d) return "Never";
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffH = Math.floor(diffMs / 1000 / 60 / 60);
  if (diffH < 1) return "Just now";
  if (diffH < 24) return `${diffH}h ago`;
  const diffD = Math.floor(diffH / 24);
  if (diffD < 7) return `${diffD}d ago`;
  return d.toLocaleDateString();
}

export default function PortalsPage() {
  const queryClient = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [company, setCompany] = useState("");
  const [careerUrl, setCareerUrl] = useState("");
  const [atsType, setAtsType] = useState<AtsType | "">("");
  const [atsSlug, setAtsSlug] = useState("");
  const [scanLog, setScanLog] = useState<string | null>(null);

  const portals = useQuery({
    queryKey: ["portals"],
    queryFn: fetchPortals,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["portals"] });
    queryClient.invalidateQueries({ queryKey: ["jobs"] });
  };

  const createMut = useMutation({
    mutationFn: createPortal,
    onSuccess: () => {
      setAddOpen(false);
      setCompany("");
      setCareerUrl("");
      setAtsType("");
      setAtsSlug("");
      invalidate();
    },
  });

  const toggleMut = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: number }) =>
      updatePortal(id, { is_active }),
    onSuccess: invalidate,
  });

  const deleteMut = useMutation({
    mutationFn: deletePortal,
    onSuccess: invalidate,
  });

  const scanMut = useMutation({
    mutationFn: scanPortal,
    onSuccess: (res, id) => {
      const p = portals.data?.find((x) => x.id === id);
      setScanLog(
        `${p?.company ?? "Portal"}: ${res.new_jobs} new, ${res.updated_jobs} updated (${res.scanned} total)` +
          (res.errors.length ? ` — ${res.errors.join("; ")}` : "")
      );
      invalidate();
    },
    onError: (err: Error) => setScanLog(`Scan failed: ${err.message}`),
  });

  const scanAllMut = useMutation({
    mutationFn: scanAllPortals,
    onSuccess: (res) => {
      setScanLog(
        `Scanned ${res.portals_scanned} portals: ${res.total_new_jobs} new, ${res.total_updated_jobs} updated`
      );
      invalidate();
    },
    onError: (err: Error) => setScanLog(`Scan failed: ${err.message}`),
  });

  const detectMut = useMutation({
    mutationFn: detectPortalAts,
    onSuccess: (det) => {
      setAtsType(det.ats_type);
      setAtsSlug(det.ats_slug ?? "");
    },
  });

  const onUrlBlur = () => {
    if (careerUrl && !atsType) {
      detectMut.mutate(careerUrl);
    }
  };

  const onSubmit = () => {
    if (!company.trim()) return;
    createMut.mutate({
      company: company.trim(),
      career_url: careerUrl.trim() || null,
      ats_type: (atsType || null) as AtsType | null,
      ats_slug: atsSlug.trim() || null,
    });
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-lg font-semibold text-zinc-100">Portals</h1>
        <div className="flex items-center gap-2">
          <button
            onClick={() => scanAllMut.mutate()}
            disabled={scanAllMut.isPending || !portals.data?.length}
            className="flex items-center gap-2 text-sm text-zinc-300 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed px-3 py-2 transition-colors"
          >
            <RefreshCw
              size={14}
              className={scanAllMut.isPending ? "animate-spin" : ""}
            />
            Scan All
          </button>
          <button
            onClick={() => setAddOpen(true)}
            className="flex items-center gap-2 text-sm font-medium text-zinc-100 bg-blue-600 hover:bg-blue-500 px-3 py-2 transition-colors"
          >
            <Plus size={14} />
            Add Portal
          </button>
        </div>
      </div>

      {scanLog && (
        <div className="mb-4 px-4 py-3 bg-zinc-900 border border-zinc-800 text-sm text-zinc-300 flex items-start justify-between gap-3">
          <span>{scanLog}</span>
          <button
            onClick={() => setScanLog(null)}
            className="text-zinc-500 hover:text-zinc-300 text-xs"
          >
            dismiss
          </button>
        </div>
      )}

      <div className="bg-zinc-900 border border-zinc-800">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-800 text-left">
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider">
                Company
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider">
                ATS
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider hidden md:table-cell">
                Last Scan
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider hidden md:table-cell">
                Jobs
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
            {portals.data?.map((p: Portal) => {
              const ats = (p.ats_type ?? "custom") as AtsType;
              return (
                <tr key={p.id} className="hover:bg-zinc-800/50 transition-colors">
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2">
                      <span className="text-zinc-200 font-medium">
                        {p.company}
                      </span>
                      {p.career_url && (
                        <a
                          href={p.career_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-400/70 hover:text-blue-400"
                        >
                          <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                    {p.ats_slug && (
                      <div className="text-xs text-zinc-500 mt-0.5">
                        {p.ats_slug}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <span
                      className={clsx(
                        "inline-block px-2 py-0.5 text-xs border",
                        ATS_COLORS[ats]
                      )}
                    >
                      {ATS_LABELS[ats]}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-zinc-400 hidden md:table-cell">
                    {formatDate(p.last_scanned_at)}
                  </td>
                  <td className="px-5 py-3 text-zinc-400 hidden md:table-cell">
                    {p.job_count}
                  </td>
                  <td className="px-5 py-3">
                    {p.last_scan_status === "error" ? (
                      <span
                        className="inline-flex items-center gap-1 text-xs text-red-400"
                        title={p.last_scan_error ?? ""}
                      >
                        <AlertCircle size={12} />
                        Error
                      </span>
                    ) : p.last_scan_status === "ok" ? (
                      <span className="inline-flex items-center gap-1 text-xs text-green-400">
                        <CheckCircle2 size={12} />
                        OK
                      </span>
                    ) : (
                      <span className="text-xs text-zinc-500">Pending</span>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => scanMut.mutate(p.id)}
                        disabled={scanMut.isPending}
                        className="text-xs text-blue-400 hover:text-blue-300 disabled:opacity-40 flex items-center gap-1"
                      >
                        <Play size={12} />
                        Scan
                      </button>
                      <button
                        onClick={() =>
                          toggleMut.mutate({
                            id: p.id,
                            is_active: p.is_active ? 0 : 1,
                          })
                        }
                        className="text-xs text-zinc-400 hover:text-zinc-200"
                      >
                        {p.is_active ? "Disable" : "Enable"}
                      </button>
                      <button
                        onClick={() => deleteMut.mutate(p.id)}
                        className="text-xs text-red-400/60 hover:text-red-400"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {portals.isLoading && (
          <p className="px-5 py-8 text-sm text-zinc-500 text-center">
            Loading portals...
          </p>
        )}

        {!portals.isLoading && portals.data?.length === 0 && (
          <EmptyState
            icon={Building2}
            title="No portals configured"
            description="Add a company career page to scan directly. Greenhouse, Lever, Ashby, and BambooHR use fast API scans; others fall back to browser automation."
          />
        )}
      </div>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Company Portal"
      >
        <div className="space-y-3">
          <div>
            <label className="text-xs text-zinc-500 block mb-1">Company</label>
            <input
              type="text"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Shopify"
              className="w-full bg-zinc-950 border border-zinc-800 text-sm text-zinc-200 px-3 py-2 focus:outline-none focus:border-zinc-700"
            />
          </div>
          <div>
            <label className="text-xs text-zinc-500 block mb-1">
              Career URL
            </label>
            <input
              type="text"
              value={careerUrl}
              onChange={(e) => setCareerUrl(e.target.value)}
              onBlur={onUrlBlur}
              placeholder="https://boards.greenhouse.io/shopify"
              className="w-full bg-zinc-950 border border-zinc-800 text-sm text-zinc-200 px-3 py-2 focus:outline-none focus:border-zinc-700"
            />
            <p className="text-xs text-zinc-600 mt-1">
              Paste the company's careers page URL. ATS type is auto-detected on
              blur.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-zinc-500 block mb-1">
                ATS Type
              </label>
              <select
                value={atsType}
                onChange={(e) => setAtsType(e.target.value as AtsType | "")}
                className="w-full bg-zinc-950 border border-zinc-800 text-sm text-zinc-200 px-3 py-2 focus:outline-none focus:border-zinc-700"
              >
                <option value="">— select —</option>
                <option value="greenhouse">Greenhouse</option>
                <option value="lever">Lever</option>
                <option value="ashby">Ashby</option>
                <option value="bamboohr">BambooHR</option>
                <option value="workday">Workday</option>
                <option value="custom">Custom</option>
              </select>
            </div>
            <div>
              <label className="text-xs text-zinc-500 block mb-1">
                ATS Slug
              </label>
              <input
                type="text"
                value={atsSlug}
                onChange={(e) => setAtsSlug(e.target.value)}
                placeholder="shopify"
                className="w-full bg-zinc-950 border border-zinc-800 text-sm text-zinc-200 px-3 py-2 focus:outline-none focus:border-zinc-700"
              />
            </div>
          </div>
          <button
            onClick={onSubmit}
            disabled={!company.trim() || createMut.isPending}
            className="text-sm font-medium text-zinc-100 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed px-4 py-2 transition-colors"
          >
            {createMut.isPending ? "Adding..." : "Add Portal"}
          </button>
        </div>
      </Modal>
    </div>
  );
}
