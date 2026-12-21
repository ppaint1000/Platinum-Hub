// The Project Manager's weekly KPI checklist (pm_weekly_checks.ticks keys).
// Changing a label is safe; changing a key loses old ticks for that item.
export type WeeklyItem = { key: string; label: string };
export type WeeklyGroup = { title: string; items: WeeklyItem[] };

export const WEEKLY_GROUPS: WeeklyGroup[] = [
  {
    title: "KPI 1 - Next week's jobs organised by Thursday 3pm",
    items: [
      { key: "plan_crew", label: "Crew allocated for every day of each job" },
      { key: "plan_access", label: "Site access, keys/codes and site contact confirmed" },
      { key: "plan_materials", label: "Paint and materials ordered and booked for delivery or pick-up" },
      { key: "plan_equipment", label: "Ladders, scaffold and hire gear booked" },
      { key: "plan_jobpack", label: "Job pack (scope, colours, start time, SSSP) sent to each crew" },
      { key: "plan_client", label: "Start date and time confirmed in writing with each client" },
      { key: "plan_sent", label: "Weekly plan emailed to the owner by Thursday 3pm" },
    ],
  },
  {
    title: "KPI 2 - Painters working, not waiting",
    items: [
      { key: "crew_start", label: "Crews started on time without waiting for the PM" },
      { key: "crew_next_day", label: "Next-day instructions sent to each crew by 4pm" },
      { key: "crew_calls", label: "Crew calls and texts answered within 15 minutes" },
      { key: "crew_no_wait", label: "No painter hours lost waiting for materials, access or instructions" },
    ],
  },
  {
    title: "Weekly",
    items: [
      { key: "orders_entered", label: "All orders entered in the Hub against the right job" },
      { key: "gear_back", label: "All gear accounted for; nothing left on finished sites" },
      { key: "clients_updated", label: "Clients updated on progress, delays or variations within 1 working day" },
      { key: "variations", label: "Variations recorded in writing and sent to the owner before work starts" },
      { key: "absences", label: "Staff absences and reasons recorded the same day" },
      { key: "handovers", label: "Completion checklist and handover done on finished jobs" },
    ],
  },
];

export const WEEKLY_KEYS = WEEKLY_GROUPS.flatMap((g) => g.items.map((i) => i.key));
