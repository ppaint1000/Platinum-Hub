"use server";

import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth/requireAdmin";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendAuthEmail } from "@/lib/timesheets/email/authEmails";
import {
  defaultAppAllowed,
  defaultAppForRole,
  type AccessApp,
  type AppFlags,
  type DefaultApp,
  type Role,
} from "@/lib/users/access";

function generateTempPassword() {
  return randomBytes(9).toString("base64url");
}

export async function createUserAction(input: {
  fullName: string;
  email: string;
  role: Role;
  access: Record<AccessApp, boolean>;
  defaultApp: DefaultApp;
  staffTypeId?: string | null;
  // Email them a link to set their own password, instead of showing a
  // temporary one here.
  invite?: boolean;
  // Doesn't clock in or out: no login, shifts added from their timesheet.
  noClock?: boolean;
}) {
  await requireAdmin();

  const admin = createAdminClient();
  let tempPassword: string | null = null;
  let userId: string;

  if (input.noClock) {
    // A password nobody is told - they never sign in. Their real email (the
    // one they send timesheets from) if given, else a made-up one.
    const slug = input.fullName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "staff";
    if (!input.email.trim()) input = { ...input, email: `${slug}.${randomBytes(3).toString("hex")}@no-login.platinumpainters.co.nz` };
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: input.email.trim(),
      password: randomBytes(24).toString("base64url"),
      email_confirm: true,
    });
    if (createError || !created.user) return { error: createError?.message ?? "Could not add them." };
    userId = created.user.id;
  } else if (input.invite) {
    const { error, userId: invitedId } = await sendAuthEmail(input.email.trim(), "invite", input.fullName.trim());
    if (error || !invitedId) return { error: error ?? "Could not send the invite." };
    userId = invitedId;
  } else {
    tempPassword = generateTempPassword();
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: input.email,
      password: tempPassword,
      email_confirm: true,
    });

    if (createError || !created.user) {
      return { error: createError?.message ?? "Could not create the login." };
    }
    userId = created.user.id;
  }

  // Supabase already has a trigger that creates a bare profiles row when a
  // new Auth user is made — upsert rather than insert so we fill it in
  // instead of colliding with it.
  const { error: profileError } = await admin.from("profiles").upsert({
    id: userId,
    full_name: input.fullName,
    email: input.email,
    role: input.role,
    is_active: true,
    staff_type_id: input.staffTypeId || null,
    ...(input.noClock ? { no_clock: true } : {}),
  });

  if (profileError) {
    await admin.auth.admin.deleteUser(userId);
    return { error: profileError.message };
  }

  const { error: accessError } = await admin.from("user_app_access").insert({
    user_id: userId,
    ...input.access,
    default_app: input.defaultApp,
  });

  if (accessError) {
    await admin.auth.admin.deleteUser(userId);
    await admin.from("profiles").delete().eq("id", userId);
    return { error: accessError.message };
  }

  revalidatePath("/users");
  return { tempPassword };
}

// A user's flags, role and landing page - to keep the landing page one
// they can still open after a change.
async function landingCheck(supabase: Awaited<ReturnType<typeof requireAdmin>>, userId: string) {
  const [{ data: flags }, { data: profile }] = await Promise.all([
    supabase
      .from("user_app_access")
      .select("timesheets, fleet, orders, jobs, sales, measures, costing, production, schedule, safety, invoices, order_log, default_app")
      .eq("user_id", userId)
      .maybeSingle<AppFlags & { default_app: DefaultApp }>(),
    supabase.from("profiles").select("role").eq("id", userId).maybeSingle<{ role: Role }>(),
  ]);
  return { flags, role: profile?.role ?? "painter" };
}

// If the landing page can't be opened any more (an app unticked), fall back
// to the role's usual one, or Timesheets.
function fallbackLanding(role: Role, flags: AppFlags): DefaultApp {
  const usual = defaultAppForRole(role);
  return defaultAppAllowed(usual, role, flags) ? usual : "timesheets";
}

export async function updateAccessAction(userId: string, app: AccessApp, granted: boolean) {
  const supabase = await requireAdmin();
  const { flags, role } = await landingCheck(supabase, userId);
  const nextFlags: AppFlags = { ...(flags ?? {}), [app]: granted };
  const current = flags?.default_app ?? "timesheets";

  const update: Record<string, unknown> = { [app]: granted, updated_at: new Date().toISOString() };
  if (!defaultAppAllowed(current, role, nextFlags)) update.default_app = fallbackLanding(role, nextFlags);

  const { error } = await supabase.from("user_app_access").update(update).eq("user_id", userId);
  if (error) return { error: error.message };

  revalidatePath("/users");
  return {};
}

// Measures and Costing (people ticked see only their own costings and
// measures; admins see everything regardless).
export async function updateMcAccessAction(userId: string, app: "measures" | "costing", granted: boolean) {
  const supabase = await requireAdmin();
  const { flags, role } = await landingCheck(supabase, userId);
  const nextFlags: AppFlags = { ...(flags ?? {}), [app]: granted };
  const current = flags?.default_app ?? "timesheets";

  const update: Record<string, unknown> = { [app]: granted, updated_at: new Date().toISOString() };
  if (!defaultAppAllowed(current, role, nextFlags)) update.default_app = fallbackLanding(role, nextFlags);

  const { error } = await supabase.from("user_app_access").update(update).eq("user_id", userId);

  if (error) return { error: error.message };

  revalidatePath("/users");
  return {};
}

export async function updateSalesAuthorityAction(userId: string, granted: boolean) {
  const supabase = await requireAdmin();

  const { error } = await supabase
    .from("user_app_access")
    .update({ sales_authority: granted, updated_at: new Date().toISOString() })
    .eq("user_id", userId);

  if (error) return { error: error.message };

  revalidatePath("/users");
  return {};
}

// Doesn't clock in or out - shifts are added from their timesheet, so no
// clock reminders and never flagged absent.
export async function updateNoClockAction(userId: string, noClock: boolean) {
  const supabase = await requireAdmin();
  const { error } = await supabase.from("profiles").update({ no_clock: noClock }).eq("id", userId);
  if (error) return { error: error.message };
  revalidatePath("/users");
  return {};
}

// One device at a time is the default; this lets someone stay signed in on
// several (e.g. a phone and an office computer).
export async function updateMultiDeviceAction(userId: string, allowed: boolean) {
  const supabase = await requireAdmin();

  const { error } = await supabase.from("profiles").update({ allow_multiple_devices: allowed }).eq("id", userId);

  if (error) return { error: error.message };

  revalidatePath("/users");
  return {};
}

export async function updateDefaultAppAction(userId: string, app: DefaultApp) {
  const supabase = await requireAdmin();
  const { flags, role } = await landingCheck(supabase, userId);

  if (!defaultAppAllowed(app, role, flags)) {
    return { error: "That app isn't enabled for this user." };
  }

  const { error } = await supabase
    .from("user_app_access")
    .update({ default_app: app, updated_at: new Date().toISOString() })
    .eq("user_id", userId);

  if (error) return { error: error.message };

  revalidatePath("/users");
  return {};
}

// The person's name and staff type (Painter, Apprentice, Contractor...) -
// the staff type is only a job classification, not a permission.
export async function updateUserDetailsAction(userId: string, details: { fullName: string; staffTypeId: string | null }) {
  const supabase = await requireAdmin();
  if (!details.fullName.trim()) return { error: "Enter their name." };

  const { error } = await supabase
    .from("profiles")
    .update({ full_name: details.fullName.trim(), staff_type_id: details.staffTypeId || null })
    .eq("id", userId);
  if (error) return { error: error.message };

  revalidatePath("/users");
  return {};
}

export async function updateRoleAction(userId: string, role: Role) {
  const supabase = await requireAdmin();

  const { error } = await supabase.from("profiles").update({ role }).eq("id", userId);
  if (error) return { error: error.message };

  revalidatePath("/users");
  return {};
}

export async function updateActiveAction(userId: string, isActive: boolean) {
  await requireAdmin();

  const admin = createAdminClient();

  const { error: banError } = await admin.auth.admin.updateUserById(userId, {
    ban_duration: isActive ? "none" : "876000h",
  });
  if (banError) return { error: banError.message };

  const { error: profileError } = await admin
    .from("profiles")
    .update({ is_active: isActive })
    .eq("id", userId);
  if (profileError) return { error: profileError.message };

  revalidatePath("/users");
  return {};
}

export async function resetPasswordAction(userId: string) {
  await requireAdmin();

  const admin = createAdminClient();
  const tempPassword = generateTempPassword();

  const { error } = await admin.auth.admin.updateUserById(userId, { password: tempPassword });
  if (error) return { error: error.message };

  return { tempPassword };
}

// staff_hourly_rates is admin-only end to end: RLS on the table itself
// restricts it to admins, this page is already requireAdmin()-gated, and
// no other query in the app ever selects from it — only the
// job_labour_actual() SQL function reads it, and that only ever returns
// an aggregate $ total, never a rate. See
// supabase/staff_hourly_rates_labour_cost.sql and
// supabase/staff_hourly_rates_history.sql.
//
// Every save inserts a new dated row rather than overwriting the
// existing one, so a rate change never rewrites the cost of work already
// logged under the old rate (see job_labour_actual — it matches each
// shift to whichever rate was in effect on that shift's date). The UI
// pre-fills effectiveFrom with a sensible default (today for a change,
// far enough back to cover existing history for someone's first-ever
// rate) but it's an admin-editable override, e.g. to backdate a rise to
// when it was actually agreed, or correct an earlier entry.
export async function updateHourlyRateAction(
  userId: string,
  input: {
    employmentType: "contractor" | "employee";
    hourlyRate: number;
    hoursPerWeek: number;
    annualLeaveWeeks: number;
    sickLeaveDays: number;
    publicHolidays: number;
    effectiveFrom: string;
  }
) {
  const supabase = await requireAdmin();

  if (!Number.isFinite(input.hourlyRate) || input.hourlyRate < 0) {
    return { error: "Enter a valid hourly rate." };
  }
  if (!Number.isFinite(input.hoursPerWeek) || input.hoursPerWeek <= 0) {
    return { error: "Enter valid hours per week." };
  }
  for (const [label, value] of [
    ["annual leave weeks", input.annualLeaveWeeks],
    ["sick leave days", input.sickLeaveDays],
    ["public holidays", input.publicHolidays],
  ] as const) {
    if (!Number.isFinite(value) || value < 0) {
      return { error: `Enter a valid number for ${label}.` };
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom)) {
    return { error: "Enter a valid effective-from date." };
  }

  const { error } = await supabase.from("staff_hourly_rates").insert({
    user_id: userId,
    effective_from: input.effectiveFrom,
    employment_type: input.employmentType,
    hourly_rate: input.hourlyRate,
    hours_per_week: input.hoursPerWeek,
    annual_leave_weeks: input.annualLeaveWeeks,
    sick_leave_days: input.sickLeaveDays,
    public_holidays: input.publicHolidays,
  });

  if (error) return { error: error.message };

  revalidatePath("/users");
  return {};
}

export async function deleteUserAction(userId: string) {
  await requireAdmin();

  const admin = createAdminClient();

  const { error: deleteAuthError } = await admin.auth.admin.deleteUser(userId);
  if (deleteAuthError) return { error: deleteAuthError.message };

  const { error: deleteProfileError } = await admin.from("profiles").delete().eq("id", userId);

  if (deleteProfileError) {
    // A restrict FK (e.g. fleet fuel/service history referencing this
    // driver) blocked the hard delete — keep the profile for that history,
    // but mark it gone so the Users list hides it and it can never be
    // reactivated the way a plain deactivation could be.
    await admin
      .from("profiles")
      .update({ is_active: false, deleted_at: new Date().toISOString() })
      .eq("id", userId);
  }

  revalidatePath("/users");
  return {};
}
