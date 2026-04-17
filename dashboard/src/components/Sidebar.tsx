import { NavLink } from "react-router-dom";
import {
  LayoutDashboard,
  Briefcase,
  Send,
  FileText,
  Users,
  Settings,
  Workflow,
  BarChart3,
  Building2,
  Activity,
  Boxes,
  UserCircle,
} from "lucide-react";
import { clsx } from "clsx";

const links = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/jobs", label: "Jobs", icon: Briefcase },
  { to: "/applications", label: "Applications", icon: Send },
  { to: "/analytics", label: "Analytics", icon: BarChart3 },
  { to: "/resumes", label: "Resumes", icon: FileText },
  { to: "/contacts", label: "Contacts", icon: Users },
  { to: "/portals", label: "Portals", icon: Building2 },
  { to: "/preferences", label: "Preferences", icon: Settings },
  { to: "/runs", label: "Live Runs", icon: Activity },
  { to: "/workflows", label: "Workflows", icon: Workflow },
  { to: "/skills", label: "Skills", icon: Boxes },
  { to: "/profile", label: "Profile", icon: UserCircle },
];

export default function Sidebar() {
  return (
    <aside className="fixed left-0 top-0 bottom-0 w-60 bg-zinc-900 border-r border-zinc-800 flex flex-col z-40">
      <div className="h-14 flex items-center px-5 border-b border-zinc-800">
        <span className="text-lg font-semibold tracking-tight text-zinc-100">
          JobAgent
        </span>
      </div>

      <nav className="flex-1 py-3 overflow-y-auto">
        {links.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === "/"}
            className={({ isActive }) =>
              clsx(
                "flex items-center gap-3 px-5 py-2 text-sm transition-colors relative",
                isActive
                  ? "text-blue-400 bg-blue-500/10 border-l-2 border-blue-500"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50 border-l-2 border-transparent"
              )
            }
          >
            <Icon size={18} strokeWidth={1.75} />
            {label}
          </NavLink>
        ))}
      </nav>

      <div className="px-5 py-4 border-t border-zinc-800">
        <p className="text-xs text-zinc-500">v1.0.0</p>
      </div>
    </aside>
  );
}
