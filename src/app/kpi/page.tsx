import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/pageAccess";
import { getCurrentProfile } from "@/lib/supabase/profile";
import { loadKpi } from "@/lib/kpi/data";
import { KpiDashboard } from "@/components/kpi/KpiDashboard";
import { DashboardShell } from "@/components/dashboard/parts";
import { TopBar } from "@/components/dashboard/TopBar";
import { navForViewer } from "@/lib/nav";
import { dashboardFontClass } from "@/components/dashboard/fonts";

export const metadata: Metadata = { title: "PM KPIs · Platinum Hub" };

// Project Manager KPIs: a site visit with progress notes for every job In
// progress, every working day (filled in when the PM clocks off a job's
// site, or here), and the weekly KPI checklist. Anyone with Production board
// ticked on the Users page, and admins.
export default async function KpiPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string; practice?: string }> }) {
  const { error, saved, practice: practiceParam } = await searchParams;
  const supabase = await requirePage("production");
  const [data, nav, profile] = await Promise.all([loadKpi(supabase), navForViewer(), getCurrentProfile()]);
  // Practice mode (admins only): try the forms with nothing saved.
  const isAdmin = profile.role === "admin";
  const practice = isAdmin && practiceParam === "1";

  return (
    <DashboardShell
      fontClass={dashboardFontClass}
      topBar={<TopBar items={nav} activeHref="/kpi" />}
      todayKey={data.todayKey}
      title="PM KPIs"
    >
      <KpiDashboard data={data} error={error} saved={saved === "1"} practice={practice} practiceSaved={saved === "practice"} isAdmin={isAdmin} />
    </DashboardShell>
  );
}
