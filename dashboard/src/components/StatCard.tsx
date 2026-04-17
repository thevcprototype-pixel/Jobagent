import type { LucideIcon } from "lucide-react";
import { clsx } from "clsx";

interface Props {
  label: string;
  value: string | number;
  icon: LucideIcon;
  trend?: { value: string; positive: boolean };
  tone?: "default" | "alert";
}

export default function StatCard({ label, value, icon: Icon, trend, tone = "default" }: Props) {
  const alert = tone === "alert";
  return (
    <div
      className={clsx(
        "border p-5",
        alert
          ? "bg-red-950/30 border-red-900/50"
          : "bg-zinc-900 border-zinc-800"
      )}
    >
      <div className="flex items-center justify-between mb-3">
        <span
          className={clsx(
            "text-xs font-medium uppercase tracking-wider",
            alert ? "text-red-400" : "text-zinc-500"
          )}
        >
          {label}
        </span>
        <Icon
          size={16}
          className={alert ? "text-red-400" : "text-zinc-600"}
          strokeWidth={1.75}
        />
      </div>
      <div className="flex items-end gap-2">
        <span
          className={clsx(
            "text-2xl font-semibold tabular-nums",
            alert ? "text-red-300" : "text-zinc-100"
          )}
        >
          {value}
        </span>
        {trend && (
          <span
            className={clsx(
              "text-xs font-medium mb-0.5",
              trend.positive ? "text-emerald-400" : "text-red-400"
            )}
          >
            {trend.value}
          </span>
        )}
      </div>
    </div>
  );
}
