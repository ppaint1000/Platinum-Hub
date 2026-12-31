"use client";

// Admins' left-hand menu (as well as the tabs across the top): every page
// grouped by area, opened or closed with the button left of the logo. It
// stays open or closed as you move between pages (remembered on this
// computer), and pushes the page over rather than covering it.
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  LineChart,
  BellRing,
  Briefcase,
  Calculator,
  CalendarDays,
  CalendarX,
  ClipboardCheck,
  Clock,
  Contact,
  Home,
  Inbox,
  Kanban,
  Mail,
  Megaphone,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  PieChart,
  Receipt,
  Ruler,
  Settings,
  ShieldCheck,
  ShoppingCart,
  TrendingUp,
  Truck,
  Users,
  type LucideIcon,
} from "lucide-react";

// adminOnly: hidden for anyone who isn't an admin (this menu also shows on
// pages shared with staff, e.g. Clients).
type Link_ = { href: string; label: string; icon: LucideIcon; adminOnly?: boolean };

const GROUPS: { title: string; links: Link_[] }[] = [
  {
    title: "Home",
    links: [
      { href: "/hub", label: "Hub home", icon: Home },
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    ],
  },
  {
    title: "Sales",
    links: [
      { href: "/clients", label: "Clients", icon: Contact },
      { href: "/requests", label: "Requests", icon: Inbox },
      { href: "/site-measures", label: "Site measures", icon: Ruler },
      { href: "/costing", label: "Costing", icon: Calculator },
      { href: "/sales", label: "Sales", icon: TrendingUp },
      { href: "/reminders", label: "Repaint reminders", icon: BellRing },
      { href: "/drips", label: "Drips & reviews", icon: Mail },
      { href: "/marketing", label: "Marketing", icon: Megaphone, adminOnly: true },
    ],
  },
  {
    title: "Jobs",
    links: [
      { href: "/jobs", label: "Jobs", icon: Briefcase },
      { href: "/jobs/live", label: "Live jobs", icon: Activity },
      { href: "/jobs/forecast", label: "Forecast", icon: LineChart },
      { href: "/jobs/order-numbers", label: "Log an order", icon: ShoppingCart },
      { href: "/jobs/xero-bills", label: "Xero bills", icon: Receipt },
      { href: "/jobs/xero-credits", label: "Xero credits", icon: Receipt },
      { href: "/production", label: "Production", icon: Kanban },
      { href: "/schedule", label: "Schedule", icon: CalendarDays },
      { href: "/safety", label: "Health & safety", icon: ShieldCheck },
      { href: "/orders", label: "Orders", icon: ShoppingCart },
      { href: "/jobs/invoices", label: "Supplier invoices", icon: Receipt },
    ],
  },
  {
    title: "Team",
    links: [
      { href: "/timesheets/admin", label: "Timesheets", icon: Clock },
      { href: "/absences", label: "Absences", icon: CalendarX },
      { href: "/kpi", label: "PM KPIs", icon: ClipboardCheck },
      { href: "/users", label: "Users", icon: Users },
      { href: "/fleet", label: "Fleet", icon: Truck },
    ],
  },
  {
    title: "More",
    links: [
      { href: "/reports", label: "Reports", icon: PieChart },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

const KEY = "pp-side-panel";

// The grouped links. `alerts` puts a red count beside anything that needs
// attention (e.g. Absences with someone still needing a reason).
function MenuGroups({
  isAdmin,
  onPick,
  alerts = {},
}: {
  isAdmin: boolean;
  onPick?: () => void;
  alerts?: Record<string, number>;
}) {
  const pathname = usePathname();
  // The most specific link that matches this page is the one shown as here.
  const current = GROUPS.flatMap((g) => g.links)
    .filter((l) => pathname === l.href || pathname.startsWith(l.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return GROUPS.map((g) => (
    <div key={g.title} className="mt-3 px-3">
      <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[#B9C3DF]">{g.title}</p>
      <ul className="flex flex-col gap-0.5">
        {g.links
          .filter((l) => isAdmin || !l.adminOnly)
          .map((l) => {
            const Icon = l.icon;
            const here = l.href === current;
            const alert = alerts[l.href] ?? 0;
            return (
              <li key={l.href}>
                <Link
                  href={l.href}
                  onClick={onPick}
                  aria-current={here ? "page" : undefined}
                  className={`flex min-h-10 items-center gap-3 rounded-lg px-2 text-sm font-medium transition ${
                    here ? "bg-[#7A45EE] font-semibold text-white" : "text-[#E6EBFA] hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
                  {l.label}
                  {alert > 0 && (
                    <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#D02828] px-1.5 text-xs font-bold text-white">
                      {alert}
                      <span className="sr-only"> need attention</span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
      </ul>
    </div>
  ));
}

const PANEL_BACKGROUND = "linear-gradient(180deg, #212C58 0%, #212C58 55%, #4A2CA6 100%)";

// The Dashboard's menu: always there down the left on a computer (the page
// leaves room for it). Phones and tablets use the menu button instead.
export function FixedSideMenu({
  isAdmin,
  alerts,
  logo,
}: {
  isAdmin: boolean;
  alerts: Record<string, number>;
  logo: React.ReactNode;
}) {
  return (
    <nav
      aria-label="Main"
      className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col overflow-y-auto border-r border-[#3D4A80] pb-6 text-white xl:flex print:hidden"
      style={{ background: PANEL_BACKGROUND }}
    >
      <div className="flex shrink-0 justify-center pb-1 pt-4">{logo}</div>
      <MenuGroups isAdmin={isAdmin} alerts={alerts} />
    </nav>
  );
}

export function SidePanel({ isAdmin = false }: { isAdmin?: boolean }) {
  const [open, setOpen] = useState(false);

  // Remembered on this computer; may be unavailable (private window).
  useEffect(() => {
    let saved = false;
    try {
      saved = localStorage.getItem(KEY) === "open";
    } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpen(saved);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.sidePanel = open ? "open" : "closed";
    return () => {
      delete document.documentElement.dataset.sidePanel;
    };
  }, [open]);

  function toggle() {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(KEY, next ? "open" : "closed");
    } catch {}
  }

  return (
    <>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls="side-panel"
        title={open ? "Close the side menu" : "Open the side menu"}
        className="flex h-10 w-10 items-center justify-center rounded-lg text-[#E6EBFA] hover:bg-white/10 hover:text-white"
      >
        {open ? <PanelLeftClose className="h-5 w-5" /> : <PanelLeftOpen className="h-5 w-5" />}
        <span className="sr-only">{open ? "Close the side menu" : "Open the side menu"}</span>
      </button>

      {open && (
        <nav
          id="side-panel"
          aria-label="Side menu"
          className="fixed inset-y-0 left-0 z-30 flex w-60 flex-col overflow-y-auto border-r border-[#3D4A80] pb-6 text-white print:hidden"
          style={{ background: PANEL_BACKGROUND }}
        >
          <div className="flex h-16 shrink-0 items-center justify-between px-4">
            <span className="text-sm font-semibold text-[#E6EBFA]">Menu</span>
            <button
              type="button"
              onClick={toggle}
              aria-label="Close the side menu"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[#E6EBFA] hover:bg-white/10 hover:text-white"
            >
              <PanelLeftClose className="h-5 w-5" />
            </button>
          </div>
          <MenuGroups
            isAdmin={isAdmin}
            // Smaller screens: it sits over the page, so it closes once you pick one.
            onPick={() => window.innerWidth < 1600 && toggle()}
          />
        </nav>
      )}
    </>
  );
}
