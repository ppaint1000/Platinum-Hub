// The admin Dashboard's look: mid navy with purple, and bright tiles across
// the top. Only the Dashboard uses these; the other pages use ./parts.
//
// Gradients are inline styles written in hex, not Tailwind's own, so older
// office browsers draw them (see palette.css).
import Link from "next/link";
import type { Level } from "@/lib/dashboard/data";
import { display } from "./parts";

export const PAGE = "#1B2447";
export const PURPLE = "#7A45EE";
export const WON_LINE = "#B892FF";
export const QUOTED_LINE = "#35D0C8";
export const ALERT_BAR = "#FF7070";

// ── Tag: solid red is always a warning ─────────────────────────────────

const TAG = {
  alert: "bg-[#D02828]",
  soon: "bg-[#2F66E0]",
  ok: "bg-[#5A689F]",
  scheduled: "bg-[#7A45EE]",
};
export type TagColour = keyof typeof TAG;

export function Tag({ colour, children }: { colour: TagColour | Level; children: React.ReactNode }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-md px-2.5 py-1 text-[13px] font-semibold text-white ${TAG[colour]}`}
    >
      {children}
    </span>
  );
}

// ── Panels and headings ────────────────────────────────────────────────

export function Panel({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={label} className={`rounded-xl border border-[#4A5894] bg-[#273260] p-4 md:p-5 ${className}`}>
      {children}
    </section>
  );
}

export function Heading({
  title,
  count,
  href,
  linkLabel,
}: {
  title: string;
  count?: number;
  href?: string;
  linkLabel?: string;
}) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <h2 className={`${display} text-lg font-bold md:text-xl`}>{title}</h2>
        {count ? <span className="rounded-full bg-[#D02828] px-2 py-0.5 text-xs font-semibold">{count}</span> : null}
      </div>
      {href && (
        <Link href={href} className="shrink-0 py-2.5 text-sm font-semibold text-[#D8CBFF] hover:text-white hover:underline">
          {linkLabel} →
        </Link>
      )}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-6 text-sm text-[#D3DBF2]">{children}</p>;
}

// ── Bars and rings ─────────────────────────────────────────────────────

export function Bar({
  value,
  max,
  alert,
  label,
  colour,
}: {
  value: number;
  max: number;
  alert: boolean;
  label: string;
  colour: string;
}) {
  const width = max > 0 ? Math.min(value / max, 1) * 100 : 0;
  return (
    <div role="img" aria-label={label} className="h-2.5 w-full overflow-hidden rounded-full bg-[#46548E]">
      <div className="h-full rounded-full" style={{ width: `${width}%`, background: alert ? ALERT_BAR : colour }} />
    </div>
  );
}

// `value` is a fraction (0.33 = 33%); null shows a dash on an empty ring.
export function Ring({
  value,
  label,
  sub,
  colour,
}: {
  value: number | null;
  label: string;
  sub: string;
  colour: string;
}) {
  const r = 44;
  const around = 2 * Math.PI * r;
  const share = value === null ? 0 : Math.max(0, Math.min(1, value));
  const text = value === null ? "—" : `${Math.round(value * 100)}%`;
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <span className="text-[13px] font-semibold md:text-sm">{label}</span>
      <div className="relative h-[104px] w-[104px]">
        <svg width={104} height={104} viewBox="0 0 104 104" role="img" aria-label={`${label}: ${text}`}>
          <circle cx={52} cy={52} r={r} fill="none" stroke="#46548E" strokeWidth={13} />
          {share > 0 && (
            <circle
              cx={52}
              cy={52}
              r={r}
              fill="none"
              stroke={colour}
              strokeWidth={13}
              strokeDasharray={`${share * around} ${around}`}
              transform="rotate(-90 52 52)"
            />
          )}
        </svg>
        <span aria-hidden className={`${display} absolute inset-0 flex items-center justify-center text-2xl font-bold`}>
          {text}
        </span>
      </div>
      <span className="text-[13px] text-[#D3DBF2]">{sub}</span>
    </div>
  );
}

// ── The coloured tiles across the top ──────────────────────────────────

const TILE = {
  blue: { from: "#2654BE", to: "#1B3B8A", border: "#6E9BFF", dot: "#3B82F6" },
  green: { from: "#1D7046", to: "#135035", border: "#4FC785", dot: "#22A355" },
  purple: { from: "#5E37BE", to: "#40248A", border: "#A585FF", dot: "#9466FA" },
  amber: { from: "#8C5514", to: "#623C10", border: "#E5A044", dot: "#D97706" },
};

export function Tile({
  colour,
  icon,
  label,
  value,
  children,
}: {
  colour: keyof typeof TILE;
  icon: React.ReactNode;
  label: string;
  value: string;
  children: React.ReactNode;
}) {
  const c = TILE[colour];
  return (
    <div
      className="flex flex-col gap-2.5 rounded-xl border p-3.5 md:flex-row md:gap-3.5 md:p-[18px]"
      style={{ borderColor: c.border, background: `linear-gradient(135deg, ${c.from}, ${c.to})` }}
    >
      <span
        aria-hidden
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full md:h-[50px] md:w-[50px]"
        style={{ background: c.dot }}
      >
        {icon}
      </span>
      <div className="flex min-w-0 flex-col items-start gap-0.5">
        <span className="text-[13px] font-semibold md:text-sm">{label}</span>
        <span className={`${display} text-2xl font-bold leading-tight 2xl:text-3xl`}>{value}</span>
        <div className="text-[13px] md:text-sm">{children}</div>
      </div>
    </div>
  );
}
