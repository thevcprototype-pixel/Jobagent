import { clsx } from "clsx";

const colorMap: Record<string, string> = {
  new: "bg-blue-500/15 text-blue-400 border-blue-500/20",
  saved: "bg-yellow-500/15 text-yellow-400 border-yellow-500/20",
  applied: "bg-emerald-500/15 text-emerald-400 border-emerald-500/20",
  interviewing: "bg-purple-500/15 text-purple-400 border-purple-500/20",
  offered: "bg-emerald-500/15 text-emerald-400 border-emerald-500/20",
  rejected: "bg-red-500/15 text-red-400 border-red-500/20",
  skipped: "bg-zinc-500/15 text-zinc-400 border-zinc-500/20",
  pending: "bg-yellow-500/15 text-yellow-400 border-yellow-500/20",
  running: "bg-blue-500/15 text-blue-400 border-blue-500/20",
  completed: "bg-emerald-500/15 text-emerald-400 border-emerald-500/20",
  failed: "bg-red-500/15 text-red-400 border-red-500/20",
  due: "bg-yellow-500/15 text-yellow-400 border-yellow-500/20",
  sent: "bg-emerald-500/15 text-emerald-400 border-emerald-500/20",
  "not needed": "bg-zinc-500/15 text-zinc-400 border-zinc-500/20",
};

interface Props {
  status: string;
  className?: string;
}

export default function StatusBadge({ status, className }: Props) {
  const colors =
    colorMap[status.toLowerCase()] ||
    "bg-zinc-500/15 text-zinc-400 border-zinc-500/20";

  return (
    <span
      className={clsx(
        "inline-flex items-center px-2 py-0.5 text-xs font-medium border",
        colors,
        className
      )}
    >
      {status}
    </span>
  );
}
