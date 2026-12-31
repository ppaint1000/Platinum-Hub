import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth/requireAdmin";
import { nzTodayDateString } from "@/lib/timesheets/formatNZ";
import { ADMIN_NAV, TopBar } from "@/components/dashboard/TopBar";
import { dashboardFontClass } from "@/components/dashboard/fonts";
import { Card, DashboardShell, Empty, SectionHeading } from "@/components/dashboard/parts";

export const metadata: Metadata = { title: "Search · Platinum Hub" };

const LIMIT = 25;

type Hit = { id: string; href: string; title: string; sub: string };

function Results({ title, hits }: { title: string; hits: Hit[] }) {
  if (hits.length === 0) return null;
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <SectionHeading title={title} />
      <Card>
        <ul className="divide-y divide-[#EFEDE7]">
          {hits.map((h) => (
            <li key={h.id}>
              <Link href={h.href} className="block px-4 py-3 hover:bg-[#F8FAFD]">
                <span className="font-semibold">{h.title}</span>
                {h.sub && <span className="block text-sm text-[#5B6472]">{h.sub}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </Card>
      {hits.length === LIMIT && <p className="text-sm text-[#5B6472]">Showing the first {LIMIT}. Type a bit more to narrow it down.</p>}
    </section>
  );
}

const words = (status: string) => status.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

// The Dashboard's search box: jobs by number, name or client; clients by
// name; costings by address or client. Admins only.
export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const supabase = await requireAdmin();
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw ?? "").trim().slice(0, 80);
  // Characters that mean something to the search itself are treated as gaps.
  const like = `%${q.replace(/[%_\\*,()"']+/g, "%")}%`;

  let jobs: Hit[] = [];
  let clients: Hit[] = [];
  let quotes: Hit[] = [];
  let failed = false;

  if (q) {
    const clientsRes = await supabase.from("clients").select("id, name").ilike("name", like).order("name").limit(LIMIT);
    const clientIds = (clientsRes.data ?? []).map((c) => c.id as string);
    const byClient = (column: string) => (clientIds.length ? `,${column}.in.(${clientIds.join(",")})` : "");
    const [jobsRes, quotesRes] = await Promise.all([
      supabase
        .from("jobs")
        .select("id, job_number, name, status, client:clients(name)")
        .or(`name.ilike."${like}",job_number.ilike."${like}"${byClient("client_id")}`)
        .order("created_at", { ascending: false })
        .limit(LIMIT)
        .returns<{ id: string; job_number: string | null; name: string; status: string; client: { name: string } | null }[]>(),
      supabase
        .from("quotes")
        .select("id, status, location, customers:clients(name)")
        .or(`location.ilike."${like}"${byClient("customer_id")}`)
        .order("created_at", { ascending: false })
        .limit(LIMIT)
        .returns<{ id: string; status: string; location: string | null; customers: { name: string } | null }[]>(),
    ]);
    failed = !!(clientsRes.error || jobsRes.error || quotesRes.error);
    clients = (clientsRes.data ?? []).map((c) => ({ id: c.id, href: `/clients/${c.id}`, title: c.name, sub: "" }));
    jobs = (jobsRes.data ?? []).map((j) => ({
      id: j.id,
      href: `/jobs/${j.id}`,
      title: j.job_number ? `${j.job_number} · ${j.name}` : j.name,
      sub: [j.client?.name, words(j.status)].filter(Boolean).join(" · "),
    }));
    quotes = (quotesRes.data ?? []).map((x) => ({
      id: x.id,
      href: `/costing/${x.id}`,
      title: x.location || x.customers?.name || "Costing",
      sub: [x.location ? x.customers?.name : null, words(x.status)].filter(Boolean).join(" · "),
    }));
  }

  return (
    <DashboardShell
      fontClass={dashboardFontClass}
      topBar={<TopBar items={ADMIN_NAV} activeHref="/search" />}
      todayKey={nzTodayDateString()}
      title="Search"
    >
      <form action="/search" role="search" className="flex gap-2">
        <input
          key={q}
          type="search"
          name="q"
          defaultValue={q}
          aria-label="Search jobs, clients and quotes"
          placeholder="Job number, address or client"
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-[#8A919C] bg-white px-3"
        />
        <button type="submit" className="min-h-11 rounded-lg bg-[#1F4E8C] px-4 font-semibold text-white hover:bg-[#183E70]">
          Search
        </button>
      </form>
      {failed && <p className="font-semibold text-[#B91C1C]">Some of the search didn&apos;t load. Try again in a minute.</p>}
      {q && !failed && jobs.length + clients.length + quotes.length === 0 && (
        <Card>
          <Empty>Nothing found for “{q}”.</Empty>
        </Card>
      )}
      <Results title="Jobs" hits={jobs} />
      <Results title="Clients" hits={clients} />
      <Results title="Costings and quotes" hits={quotes} />
    </DashboardShell>
  );
}
