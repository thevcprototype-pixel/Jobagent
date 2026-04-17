import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import {
  fetchFunnel,
  fetchPatterns,
  fetchRecommendations,
} from "@/api/client";
import type { ArchetypeStats, SourceStats } from "@/api/client";

const RANGES = [
  { label: "30d", value: "30" },
  { label: "60d", value: "60" },
  { label: "90d", value: "90" },
  { label: "All time", value: "all" },
];

function pct(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

function rateColor(rate: number): string {
  if (rate >= 0.3) return "text-emerald-400";
  if (rate >= 0.15) return "text-amber-400";
  if (rate > 0) return "text-orange-400";
  return "text-red-400";
}

function FunnelBar({
  label,
  value,
  max,
  rate,
}: {
  label: string;
  value: number;
  max: number;
  rate?: string;
}) {
  const width = max > 0 ? Math.max(4, (value / max) * 100) : 4;
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <span className="text-xs uppercase tracking-wider text-zinc-500">
          {label}
        </span>
        <span className="text-sm text-zinc-300 tabular-nums">
          {value}
          {rate && (
            <span className="ml-2 text-xs text-zinc-500">({rate})</span>
          )}
        </span>
      </div>
      <div className="h-2 bg-zinc-900 border border-zinc-800">
        <div
          className="h-full bg-blue-600"
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  );
}

export default function AnalyticsPage() {
  const [range, setRange] = useState<string>("all");
  const rangeParam = range === "all" ? undefined : range;

  const funnel = useQuery({
    queryKey: ["funnel", range],
    queryFn: () => fetchFunnel(rangeParam),
  });
  const patterns = useQuery({
    queryKey: ["patterns", range],
    queryFn: () => fetchPatterns(rangeParam),
  });
  const recs = useQuery({
    queryKey: ["recommendations", range],
    queryFn: () => fetchRecommendations(rangeParam),
  });

  const archetypes = patterns.data
    ? Object.entries(patterns.data.by_archetype).sort(
        (a, b) => b[1].applied - a[1].applied
      )
    : [];
  const sources = patterns.data
    ? Object.entries(patterns.data.by_source).sort(
        (a, b) => b[1].applied - a[1].applied
      )
    : [];

  const maxFunnel = funnel.data?.discovered ?? 0;

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-lg font-semibold text-zinc-100">Analytics</h1>
        <div className="flex items-center gap-1 border border-zinc-800 bg-zinc-900">
          {RANGES.map((r) => (
            <button
              key={r.value}
              onClick={() => setRange(r.value)}
              className={`px-3 py-1.5 text-xs transition-colors ${
                range === r.value
                  ? "bg-blue-600 text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        {/* Funnel */}
        <div className="lg:col-span-2 bg-zinc-900 border border-zinc-800 p-5">
          <h2 className="text-sm font-medium text-zinc-300 mb-4">
            Conversion Funnel
          </h2>
          {funnel.isLoading && (
            <p className="text-sm text-zinc-500">Loading...</p>
          )}
          {funnel.data && (
            <div className="space-y-4">
              <FunnelBar
                label="Discovered"
                value={funnel.data.discovered}
                max={maxFunnel}
              />
              <FunnelBar
                label="Applied"
                value={funnel.data.applied}
                max={maxFunnel}
                rate={pct(funnel.data.conversion_rates.apply_rate)}
              />
              <FunnelBar
                label="Interviewing"
                value={funnel.data.interviewing}
                max={maxFunnel}
                rate={pct(funnel.data.conversion_rates.interview_rate)}
              />
              <FunnelBar
                label="Offered"
                value={funnel.data.offered}
                max={maxFunnel}
                rate={pct(funnel.data.conversion_rates.offer_rate)}
              />
            </div>
          )}
        </div>

        {/* Recommendations */}
        <div className="bg-zinc-900 border border-zinc-800 p-5">
          <div className="flex items-center gap-2 mb-4">
            <Sparkles size={14} strokeWidth={1.75} className="text-blue-400" />
            <h2 className="text-sm font-medium text-zinc-300">
              Recommendations
            </h2>
          </div>
          {recs.isLoading && (
            <p className="text-sm text-zinc-500">Loading...</p>
          )}
          {recs.data && (
            <ul className="space-y-3">
              {recs.data.recommendations.map((rec, i) => (
                <li
                  key={i}
                  className="text-sm text-zinc-300 leading-relaxed border-l-2 border-blue-500/40 pl-3"
                >
                  {rec}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        {/* Archetype table */}
        <div className="bg-zinc-900 border border-zinc-800">
          <div className="px-5 py-3 border-b border-zinc-800">
            <h2 className="text-sm font-medium text-zinc-300">
              Performance by Archetype
            </h2>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-800 text-left text-xs uppercase tracking-wider text-zinc-500">
                <th className="px-5 py-2 font-medium">Role</th>
                <th className="px-5 py-2 font-medium tabular-nums">Applied</th>
                <th className="px-5 py-2 font-medium tabular-nums">Interview</th>
                <th className="px-5 py-2 font-medium tabular-nums">Offer</th>
                <th className="px-5 py-2 font-medium tabular-nums">Avg Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800">
              {archetypes.map(([key, s]: [string, ArchetypeStats]) => (
                <tr key={key}>
                  <td className="px-5 py-2 text-zinc-200 capitalize">{key}</td>
                  <td className="px-5 py-2 text-zinc-400 tabular-nums">
                    {s.applied}
                  </td>
                  <td
                    className={`px-5 py-2 tabular-nums ${rateColor(s.interview_rate)}`}
                  >
                    {pct(s.interview_rate)}
                  </td>
                  <td
                    className={`px-5 py-2 tabular-nums ${rateColor(s.offer_rate)}`}
                  >
                    {pct(s.offer_rate)}
                  </td>
                  <td className="px-5 py-2 text-zinc-400 tabular-nums">
                    {s.avg_score != null ? s.avg_score.toFixed(1) : "--"}
                  </td>
                </tr>
              ))}
              {archetypes.length === 0 && !patterns.isLoading && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-5 py-6 text-center text-sm text-zinc-500"
                  >
                    No scored applications yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Source table */}
        <div className="bg-zinc-900 border border-zinc-800">
          <div className="px-5 py-3 border-b border-zinc-800">
            <h2 className="text-sm font-medium text-zinc-300">
              Performance by Source
            </h2>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-800 text-left text-xs uppercase tracking-wider text-zinc-500">
                <th className="px-5 py-2 font-medium">Source</th>
                <th className="px-5 py-2 font-medium tabular-nums">Applied</th>
                <th className="px-5 py-2 font-medium tabular-nums">Interview</th>
                <th className="px-5 py-2 font-medium tabular-nums">Offered</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800">
              {sources.map(([key, s]: [string, SourceStats]) => (
                <tr key={key}>
                  <td className="px-5 py-2 text-zinc-200">{key}</td>
                  <td className="px-5 py-2 text-zinc-400 tabular-nums">
                    {s.applied}
                  </td>
                  <td
                    className={`px-5 py-2 tabular-nums ${rateColor(s.interview_rate)}`}
                  >
                    {pct(s.interview_rate)}
                  </td>
                  <td className="px-5 py-2 text-zinc-400 tabular-nums">
                    {s.offered}
                  </td>
                </tr>
              ))}
              {sources.length === 0 && !patterns.isLoading && (
                <tr>
                  <td
                    colSpan={4}
                    className="px-5 py-6 text-center text-sm text-zinc-500"
                  >
                    No applications yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Top Rejection Reasons */}
      <div className="bg-zinc-900 border border-zinc-800">
        <div className="px-5 py-3 border-b border-zinc-800 flex items-baseline justify-between">
          <h2 className="text-sm font-medium text-zinc-300">
            Top Rejection Reasons
          </h2>
          {patterns.data?.avg_days_to_response != null && (
            <span className="text-xs text-zinc-500">
              Avg response: {patterns.data.avg_days_to_response} days
            </span>
          )}
        </div>
        <div className="p-5">
          {patterns.data && patterns.data.top_rejection_reasons.length > 0 ? (
            <ol className="space-y-2">
              {patterns.data.top_rejection_reasons.map((r, i) => (
                <li
                  key={r.reason}
                  className="flex items-baseline justify-between text-sm"
                >
                  <span className="text-zinc-300">
                    <span className="text-zinc-600 mr-2 tabular-nums">
                      {i + 1}.
                    </span>
                    {r.reason}
                  </span>
                  <span className="text-zinc-500 tabular-nums">
                    {r.count}×
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-zinc-500">
              No rejection reasons tracked yet. Add reasons when marking
              applications as rejected.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
