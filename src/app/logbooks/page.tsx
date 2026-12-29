// The private links to the vehicle log books. Admin-only.
import { DASHBOARD_THEME } from "@/components/dashboard/parts";
import { ADMIN_NAV, TopBar } from "@/components/dashboard/TopBar";
import { dashboardFontClass } from "@/components/dashboard/fonts";
import { CopyLink } from "@/components/logbook/CopyLink";
import { Panel } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/requireAdmin";
import { createAdminClient } from "@/lib/supabase/admin";
import { newLinkAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function LogBooksPage() {
  await requireAdmin();
  const { data } = await createAdminClient().from("logbooks").select("key, title, vehicle, token").order("sort");

  return (
    <div
      className={`${dashboardFontClass} flex min-h-screen flex-col bg-[#F5F4F0] [font-family:var(--font-body)]`}
      style={DASHBOARD_THEME}
    >
      <TopBar items={ADMIN_NAV} activeHref="/settings" />
      <main className="mx-auto w-full max-w-3xl px-4 py-6 md:px-8 md:py-8">
        <h1 className="text-3xl font-bold text-ink">Vehicle log books</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Each log book has its own private link and needs no sign-in, so only send a link to the person who uses it.
        </p>
        <p className="mb-6 mt-2 text-sm text-ink-soft">
          On an iPhone: open the link in Safari, tap Share, then Add to Home Screen.
        </p>
        {!data?.length && <p>Not set up yet. Run supabase/logbooks.sql in the Supabase SQL Editor.</p>}
        <div className="flex flex-col gap-4">
          {(data ?? []).map((b) => (
            <Panel key={b.key}>
              <div className="flex flex-col gap-3 p-4">
                <div>
                  <h2 className="text-lg font-bold text-ink">{b.title}</h2>
                  <p className="text-sm text-ink-soft">{b.vehicle || "Vehicle not set up yet"}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a href={`/logbook/${b.token}`} className="flex min-h-11 items-center rounded bg-accent px-4 font-semibold text-white hover:bg-accent-hover">
                    Open
                  </a>
                  <CopyLink path={`/logbook/${b.token}`} />
                </div>
                <details className="text-sm text-ink-soft">
                  <summary className="cursor-pointer py-1">Lost phone, or sent to the wrong person?</summary>
                  <form action={newLinkAction} className="mt-2">
                    <input type="hidden" name="key" value={b.key} />
                    <p className="mb-2">A new link stops the old one working. The trips stay. You&apos;ll need to add it to the phone again.</p>
                    <button className="min-h-11 rounded border border-line bg-paper-raised px-4 font-semibold">Make a new link</button>
                  </form>
                </details>
              </div>
            </Panel>
          ))}
        </div>
      </main>
    </div>
  );
}
