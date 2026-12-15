// Who a job's quoted/won $ is credited to on the Sales page. Besides a
// sales person, a job can be marked "no sales person" on purpose (e.g. a
// maintenance contract renewal) so it counts for no one and isn't flagged
// as needing one. Kept free of server imports so forms can use it too.
export const NO_SALES_PERSON = "none";
export const NO_SALES_PERSON_LABEL = "No sales person - don't count in sales";

// The form value for a job: a user id, NO_SALES_PERSON, or "" (not set).
export function salesChoiceFor(job: { lead_by_user_id: string | null; no_sales_credit?: boolean | null }): string {
  if (job.lead_by_user_id) return job.lead_by_user_id;
  return job.no_sales_credit ? NO_SALES_PERSON : "";
}

// The columns to save for a form value.
export function salesCreditFields(choice: string | null): { lead_by_user_id: string | null; no_sales_credit: boolean } {
  if (choice === NO_SALES_PERSON) return { lead_by_user_id: null, no_sales_credit: true };
  return { lead_by_user_id: choice || null, no_sales_credit: false };
}
