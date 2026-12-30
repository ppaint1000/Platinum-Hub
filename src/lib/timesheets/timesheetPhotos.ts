// Staff timesheet photos from the office Gmail, for a pay week: every email
// a staff member sent with an attachment (their timesheet photo or PDF),
// zipped as a "Week ending DD-MM-YYYY" folder with each file named
// "<person> - Week ending DD-MM-YYYY.<ext>". Reads Gmail over IMAP with the same
// app password the Hub sends email with (GMAIL_USER / GMAIL_APP_PASSWORD).
// Server-side only.
import "server-only";
import { ImapFlow, type MessageStructureObject } from "imapflow";
import JSZip from "jszip";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, nzTodayDateString } from "@/lib/timesheets/formatNZ";

// "08-11-2026" for 2026-11-08.
export const weekEndingLabel = (sunday: string) => `${sunday.slice(8, 10)}-${sunday.slice(5, 7)}-${sunday.slice(0, 4)}`;

// The Sunday that ended the last full week (Mon-Sun) before today, and the
// ones before it.
export function recentWeekEndings(count = 6, today = nzTodayDateString()): string[] {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const last = addDays(today, -(dow === 0 ? 7 : dow));
  return Array.from({ length: count }, (_, i) => addDays(last, -7 * i));
}

type Attachment = { person: string; filename: string; content: Buffer };
export type PhotosResult = { zip: Buffer; folder: string; files: string[]; people: string[] };

const gmailDate = (day: string) => day.replaceAll("-", "/");
const TIMESHEET_SUBJECT = /time\s*-?\s*sheet/i;
// Phone photos are 2-5 MB. The mail library's own 64 KB pieces mean a trip
// to Gmail for each one, which takes minutes for a week of timesheets.
const CHUNK = 4 * 1024 * 1024;

function attachmentParts(node: MessageStructureObject | undefined, out: MessageStructureObject[] = []) {
  if (!node) return out;
  if (node.childNodes?.length) {
    for (const child of node.childNodes) attachmentParts(child, out);
    return out;
  }
  const filename = node.dispositionParameters?.filename ?? node.parameters?.name;
  const disposition = (node.disposition ?? "").toLowerCase();
  // Real attachments, and phone photos sent inline - not tiny signature logos.
  if (node.part && filename && (disposition === "attachment" || (node.size ?? 0) > 30_000)) out.push(node);
  return out;
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\r\n]+/g, "_").trim();

export async function collectTimesheetPhotos(weekEnding: string): Promise<PhotosResult> {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) throw new Error("Email isn't set up on the Hub (GMAIL_USER / GMAIL_APP_PASSWORD).");

  // Staff send their week from the Saturday it ends on through the next
  // Friday or so - search that window.
  const from = addDays(weekEnding, -1);
  const to = addDays(weekEnding, 6);

  // Staff by their Hub login email, so we can name the files after them.
  const { data: staff } = await createAdminClient()
    .from("profiles")
    .select("full_name, email")
    .is("deleted_at", null)
    .returns<{ full_name: string; email: string | null }[]>();
  const staffByEmail = new Map(
    (staff ?? []).filter((p) => p.email).map((p) => [p.email!.trim().toLowerCase(), p.full_name.replace(/\s+/g, " ").trim()]),
  );

  const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass }, logger: false });
  await client.connect();
  const found: Attachment[] = [];
  try {
    const lock = await client.getMailboxLock("[Gmail]/All Mail");
    try {
      const uids = await client.search(
        { gmraw: `has:attachment after:${gmailDate(from)} before:${gmailDate(to)} -from:me -in:spam -in:trash` },
        { uid: true },
      );
      if (uids && uids.length) {
        const messages = await client.fetchAll(uids, { envelope: true, bodyStructure: true, uid: true }, { uid: true });
        for (const msg of messages) {
          const sender = msg.envelope?.from?.[0];
          const address = sender?.address?.trim().toLowerCase() ?? "";
          if (!address || address === user.toLowerCase()) continue;
          const staffName = staffByEmail.get(address);
          if (!staffName && !TIMESHEET_SUBJECT.test(msg.envelope?.subject ?? "")) continue;
          const person = safeName(staffName ?? sender?.name ?? address.split("@")[0]);
          for (const part of attachmentParts(msg.bodyStructure)) {
            const dl = await client.download(String(msg.uid), part.part!, { uid: true, chunkSize: CHUNK });
            if (!("content" in dl) || !dl.content) continue;
            const chunks: Buffer[] = [];
            for await (const chunk of dl.content) chunks.push(Buffer.from(chunk));
            const filename = safeName(part.dispositionParameters?.filename ?? part.parameters?.name ?? "attachment");
            found.push({ person, filename, content: Buffer.concat(chunks) });
          }
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => undefined);
  }

  const folder = `Week ending ${weekEndingLabel(weekEnding)}`;
  const zip = new JSZip();
  const dir = zip.folder(folder)!;
  const used = new Set<string>();
  const files: string[] = [];
  // "Amir Sadeghi - Week ending 08-11-2026.jpg"; a second file from the
  // same person gets " (2)", and so on.
  for (const a of found.sort((x, y) => x.person.localeCompare(y.person))) {
    const dot = a.filename.lastIndexOf(".");
    const ext = dot > 0 ? a.filename.slice(dot).toLowerCase() : "";
    const stem = `${a.person} - ${folder}`;
    let name = `${stem}${ext}`;
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${stem} (${k})${ext}`;
    used.add(name.toLowerCase());
    dir.file(name, a.content);
    files.push(name);
  }
  return {
    zip: await zip.generateAsync({ type: "nodebuffer", compression: "STORE" }),
    folder,
    files,
    people: [...new Set(found.map((a) => a.person))],
  };
}

// ---- Timesheet Check: the same emails, kept file by file ----

const BUCKET = "timesheet-photos";
const MIME: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", heic: "image/heic", heif: "image/heif", pdf: "application/pdf",
};
// Phones send signature logos and calendar invites too - photos and PDFs only.
const extOf = (name: string) => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : "");

// Fetch the week's emailed timesheets that aren't in the Hub yet and store
// each one against the person who sent it. Stops after 35 seconds with
// more = true, well inside the server's limit; run it again to carry on.
const SYNC_MS = 35_000;
export async function syncTimesheetFiles(weekEnding: string): Promise<{ added: number; more: boolean }> {
  const started = Date.now();
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) throw new Error("Email isn't set up on the Hub (GMAIL_USER / GMAIL_APP_PASSWORD).");
  const db = createAdminClient();
  const [{ data: staff }, { data: have, error: haveError }, { data: known }] = await Promise.all([
    db.from("profiles").select("id, email").is("deleted_at", null).returns<{ id: string; email: string | null }[]>(),
    db.from("timesheet_files").select("source_key, sender_email, path").eq("week_ending", weekEnding),
    db.from("timesheet_files").select("sender_email, user_id").not("sender_email", "is", null).not("user_id", "is", null).order("created_at"),
  ]);
  if (haveError) throw new Error(haveError.message);
  const got = new Set((have ?? []).map((h) => h.source_key as string));
  // Who already has a timesheet in for this week (path is blank once a file
  // has been marked "Not a timesheet").
  const sentOne = new Set((have ?? []).filter((h) => h.sender_email && h.path).map((h) => h.sender_email as string));
  // Login emails, plus any other address already matched to someone here.
  const byEmail = new Map<string, string>();
  for (const k of known ?? []) byEmail.set(k.sender_email as string, k.user_id as string);
  for (const p of staff ?? []) if (p.email) byEmail.set(p.email.trim().toLowerCase(), p.id);

  const { error: bucketError } = await db.storage.getBucket(BUCKET);
  if (bucketError) await db.storage.createBucket(BUCKET, { public: false });

  const from = gmailDate(addDays(weekEnding, -1));
  const to = gmailDate(addDays(weekEnding, 6));
  const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass }, logger: false });
  await client.connect();
  let added = 0;
  let more = false;
  try {
    const lock = await client.getMailboxLock("[Gmail]/All Mail");
    try {
      const window = `has:attachment after:${from} before:${to} -in:spam -in:trash`;
      const uids = new Set<number>();
      // From staff, and timesheets the office emailed to itself.
      for (const q of [`${window} -from:me`, `${window} from:me to:me subject:(timesheet OR "time sheet")`]) {
        for (const u of (await client.search({ gmraw: q }, { uid: true })) || []) uids.add(u);
      }
      const messages = uids.size ? await client.fetchAll([...uids], { envelope: true, bodyStructure: true, uid: true }, { uid: true }) : [];
      // Oldest first, so the original email is taken before any reply to it.
      for (const msg of messages.sort((a, b) => a.uid - b.uid)) {
        const sender = msg.envelope?.from?.[0];
        const address = sender?.address?.trim().toLowerCase() ?? "";
        const own = address === user.toLowerCase() || !address;
        const userId = own ? null : byEmail.get(address) ?? null;
        const subject = msg.envelope?.subject ?? "";
        if (!userId && !TIMESHEET_SUBJECT.test(subject)) continue;
        // The Hub's own emails, with their PDFs.
        // The weekly report goes in the folder; the others don't.
        const report = own && /^weekly timesheet report/i.test(subject) && subject.includes(weekEnding);
        if (own && !report && /^(re: |fwd: )*(timesheet confirmed|weekly timesheet report|timesheet check)/i.test(subject)) continue;
        // Staff send petrol receipts and invoices from the same address.
        if (/receipt|invoice|petrol|fuel/i.test(subject) && !TIMESHEET_SUBJECT.test(subject)) continue;
        // Replying carries their earlier photo along again: one timesheet per
        // person, so a reply only counts if nothing has come in from them yet.
        // (Checked per email, so a two-page sheet still comes in whole.)
        if (!own && /^\s*re\s*:/i.test(subject) && sentOne.has(address)) continue;
        for (const part of attachmentParts(msg.bodyStructure)) {
          const name = safeName(part.dispositionParameters?.filename ?? part.parameters?.name ?? "attachment");
          const ext = extOf(name);
          if (!MIME[ext]) continue;
          const key = `${msg.uid}-${part.part}`;
          if (got.has(key)) continue;
          if (Date.now() - started > SYNC_MS) {
            more = true;
            continue;
          }
          const dl = await client.download(String(msg.uid), part.part!, { uid: true, chunkSize: CHUNK });
          if (!("content" in dl) || !dl.content) continue;
          const chunks: Buffer[] = [];
          for await (const chunk of dl.content) chunks.push(Buffer.from(chunk));
          const path = `${weekEnding}/${report ? "other" : "sheets"}/${key}.${ext}`;
          const up = await db.storage.from(BUCKET).upload(path, Buffer.concat(chunks), { contentType: MIME[ext], upsert: true });
          if (up.error) throw new Error(`Couldn't store ${name}: ${up.error.message}`);
          const { error } = await db.from("timesheet_files").upsert(
            {
              week_ending: weekEnding,
              user_id: userId,
              sender_email: own ? null : address,
              sender_name: own ? subject || null : sender?.name ?? address,
              source_key: key,
              original_name: name,
              mime_type: MIME[ext],
              path,
            },
            { onConflict: "week_ending,source_key", ignoreDuplicates: true },
          );
          if (error) throw new Error(error.message);
          got.add(key);
          if (!own) sentOne.add(address);
          added++;
        }
      }
      // Contractors' invoices from Invoice Simple: the email only has a link.
      const invoices = (await client.search({ gmraw: `from:getinvoicesimple.com subject:"New invoice" after:${from} before:${to} -in:spam -in:trash` }, { uid: true })) || [];
      for (const msg of invoices.length ? await client.fetchAll(invoices, { envelope: true, bodyStructure: true, uid: true }, { uid: true }) : []) {
        const [, number, business] = /^New invoice (\S+) from (.+)$/i.exec(msg.envelope?.subject ?? "") ?? [];
        // Sent again under the same number: once is enough.
        const key = `invoice-${safeName(number ?? "")}-${safeName(business ?? "").slice(0, 40)}`;
        if (!number || got.has(key)) continue;
        if (Date.now() - started > SYNC_MS) {
          more = true;
          continue;
        }
        const pdf = await invoicePdf(client, msg.uid, msg.bodyStructure);
        if (!pdf) continue;
        const path = `${weekEnding}/other/${key.replace(/[^\w-]+/g, "_")}.pdf`;
        const up = await db.storage.from(BUCKET).upload(path, pdf, { contentType: MIME.pdf, upsert: true });
        if (up.error) throw new Error(`Couldn't store invoice ${number}: ${up.error.message}`);
        const first = safeName(business.split(" ")[0]);
        const { error } = await db.from("timesheet_files").upsert(
          {
            week_ending: weekEnding,
            sender_name: business,
            source_key: key,
            original_name: `${first} invoice week ending ${weekEndingLabel(weekEnding)} ${safeName(number)}.pdf`,
            mime_type: MIME.pdf,
            path,
          },
          { onConflict: "week_ending,source_key", ignoreDuplicates: true },
        );
        if (error) throw new Error(error.message);
        got.add(key);
        added++;
      }
      // Subcontractors who invoice from their own Xero: the PDF is attached.
      // Xero sends every supplier's invoices from one address, so only
      // subcontractors are filed (see subcontractorNames).
      const viaXero = (await client.search({ gmraw: `from:post.xero.com subject:invoice has:attachment after:${from} before:${to} -in:spam -in:trash` }, { uid: true })) || [];
      const subs = viaXero.length ? await subcontractorNames(db) : [];
      for (const msg of subs.length ? await client.fetchAll(viaXero, { envelope: true, bodyStructure: true, uid: true }, { uid: true }) : []) {
        const business = subs.find((n) => plainName(n) === plainName(msg.envelope?.from?.[0]?.name ?? ""));
        const number = /invoice\s+#?\s*([\w-]*\d[\w-]*)/i.exec(msg.envelope?.subject ?? "")?.[1];
        const part = attachmentParts(msg.bodyStructure).find((x) => extOf(x.dispositionParameters?.filename ?? x.parameters?.name ?? "") === "pdf");
        if (!business || !number || !part) continue;
        // Sent again under the same number: once is enough.
        const key = `invoice-${safeName(number)}-${safeName(business).slice(0, 40)}`;
        if (got.has(key)) continue;
        if (Date.now() - started > SYNC_MS) {
          more = true;
          continue;
        }
        const dl = await client.download(String(msg.uid), part.part!, { uid: true, chunkSize: CHUNK });
        if (!("content" in dl) || !dl.content) continue;
        const chunks: Buffer[] = [];
        for await (const chunk of dl.content) chunks.push(Buffer.from(chunk));
        const pdf = Buffer.concat(chunks);
        if (pdf.subarray(0, 4).toString() !== "%PDF") continue;
        const path = `${weekEnding}/other/${key.replace(/[^\w-]+/g, "_")}.pdf`;
        const up = await db.storage.from(BUCKET).upload(path, pdf, { contentType: MIME.pdf, upsert: true });
        if (up.error) throw new Error(`Couldn't store invoice ${number}: ${up.error.message}`);
        const { error } = await db.from("timesheet_files").upsert(
          {
            week_ending: weekEnding,
            sender_name: business,
            source_key: key,
            original_name: `${safeName(business)} invoice week ending ${weekEndingLabel(weekEnding)} ${safeName(number)}.pdf`,
            mime_type: MIME.pdf,
            path,
          },
          { onConflict: "week_ending,source_key", ignoreDuplicates: true },
        );
        if (error) throw new Error(error.message);
        got.add(key);
        added++;
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => undefined);
  }
  return { added, more };
}

// "Smith & Co" and "Smith and Co Ltd" are the same.
const plainName = (s: string) =>
  s.toLowerCase().replace(/&/g, " and ").replace(/\b(limited|ltd)\b/g, "").replace(/[^a-z0-9]+/g, "");

// Suppliers with an invoice under Subcontractors on a job (Supplier invoices).
async function subcontractorNames(db: ReturnType<typeof createAdminClient>): Promise<string[]> {
  const { data: cats } = await db.from("job_categories").select("id").ilike("label", "subcontractor%");
  if (!cats?.length) return [];
  const { data: lines } = await db.from("supplier_invoice_lines").select("invoice_id").in("category_id", cats.map((c) => c.id as string));
  if (!lines?.length) return [];
  const { data: invoices } = await db.from("supplier_invoices").select("supplier_id").in("id", [...new Set(lines.map((l) => l.invoice_id as string))]);
  if (!invoices?.length) return [];
  const { data: suppliers } = await db.from("suppliers").select("name").in("id", [...new Set(invoices.map((i) => i.supplier_id as string))]);
  return (suppliers ?? []).map((s) => s.name as string);
}

// The PDF behind an Invoice Simple email's link, or null if it can't be had.
async function invoicePdf(client: ImapFlow, uid: number, body: MessageStructureObject | undefined): Promise<Buffer | null> {
  try {
    const textPart = (n: MessageStructureObject | undefined): MessageStructureObject | null =>
      !n ? null : n.type === "text/plain" ? n : (n.childNodes ?? []).map(textPart).find(Boolean) ?? null;
    const part = textPart(body);
    if (!part) return null;
    const dl = await client.download(String(uid), part.part ?? "1", { uid: true });
    if (!("content" in dl) || !dl.content) return null;
    const chunks: Buffer[] = [];
    for await (const chunk of dl.content) chunks.push(Buffer.from(chunk));
    const link = /https:\/\/doc\.getinvoicesimple\.com\/v\/[\w-]+\/[\w-]+/.exec(Buffer.concat(chunks).toString("utf8"))?.[0];
    if (!link) return null;
    const page = await fetch(link, { signal: AbortSignal.timeout(8000) });
    const code = /app\.invoicesimple\.com\/v\/([A-Za-z0-9]+)/.exec(`${page.url} ${await page.text()}`)?.[1];
    if (!code) return null;
    const res = await fetch(`https://pdf2.invoicesimple.com/${code}.pdf?timeZone=Pacific%2FAuckland`, { signal: AbortSignal.timeout(15000) });
    const pdf = Buffer.from(await res.arrayBuffer());
    return res.ok && pdf.subarray(0, 4).toString() === "%PDF" ? pdf : null;
  } catch (e) {
    console.error("invoicePdf", e);
    return null;
  }
}

// other = not someone's timesheet: an invoice or the Hub's weekly report.
export type WeekFile = { id: string; userId: string | null; from: string; mime: string; name: string; url: string; other: boolean };

// The week's stored files, each with a link that lasts an hour, named the
// way they're filed: "Amir Sadeghi - Week ending 08-11-2026.jpg".
export async function weekFiles(weekEnding: string, nameOf: Map<string, string>): Promise<{ files: WeekFile[]; error: string | null }> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("timesheet_files")
    .select("id, user_id, sender_name, original_name, mime_type, path")
    .eq("week_ending", weekEnding)
    // Marked "Not a timesheet" (see dismissFileAction).
    .neq("path", "")
    .order("created_at")
    .order("source_key");
  if (error) return { files: [], error: error.message };
  if (!data.length) return { files: [], error: null };
  const { data: links } = await db.storage.from(BUCKET).createSignedUrls(data.map((f) => f.path as string), 3600);
  const urlOf = new Map((links ?? []).map((l) => [l.path, l.signedUrl]));
  const count = new Map<string, number>();
  return {
    error: null,
    files: data.map((f) => {
      const other = (f.path as string).includes("/other/");
      if (other) {
        return { id: f.id as string, userId: null, from: "", mime: MIME.pdf, name: f.original_name as string, url: urlOf.get(f.path as string) ?? "", other };
      }
      const person = safeName((f.user_id && nameOf.get(f.user_id as string)?.replace(/\s+/g, " ")) || `Unknown (${f.sender_name ?? "no name"})`);
      const k = (count.get(person) ?? 0) + 1;
      count.set(person, k);
      return {
        id: f.id as string,
        userId: f.user_id as string | null,
        from: (f.sender_name as string | null) ?? "",
        mime: (f.mime_type as string | null) ?? "",
        name: `${person} - Week ending ${weekEndingLabel(weekEnding)}${k > 1 ? ` (${k})` : ""}.${extOf(f.path as string)}`,
        url: urlOf.get(f.path as string) ?? "",
        other,
      };
    }),
  };
}
