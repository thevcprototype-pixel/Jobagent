import { Routes, Route } from "react-router-dom";
import Sidebar from "@/components/Sidebar";
import DashboardPage from "@/pages/DashboardPage";
import JobsPage from "@/pages/JobsPage";
import ApplicationsPage from "@/pages/ApplicationsPage";
import AnalyticsPage from "@/pages/AnalyticsPage";
import ResumesPage from "@/pages/ResumesPage";
import ContactsPage from "@/pages/ContactsPage";
import PortalsPage from "@/pages/PortalsPage";
import PreferencesPage from "@/pages/PreferencesPage";
import WorkflowsPage from "@/pages/WorkflowsPage";
import SkillsPage from "@/pages/SkillsPage";
import ProfilePage from "@/pages/ProfilePage";
import RunsPage from "@/pages/RunsPage";
import RunDetailPage from "@/pages/RunDetailPage";

export default function App() {
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <main className="flex-1 min-w-0 ml-60 p-8">
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/jobs" element={<JobsPage />} />
          <Route path="/applications" element={<ApplicationsPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/resumes" element={<ResumesPage />} />
          <Route path="/contacts" element={<ContactsPage />} />
          <Route path="/portals" element={<PortalsPage />} />
          <Route path="/preferences" element={<PreferencesPage />} />
          <Route path="/workflows" element={<WorkflowsPage />} />
          <Route path="/skills" element={<SkillsPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/runs" element={<RunsPage />} />
          <Route path="/runs/:id" element={<RunDetailPage />} />
        </Routes>
      </main>
    </div>
  );
}
