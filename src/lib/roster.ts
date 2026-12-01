import * as XLSX from "xlsx";

export type Creator = {
  creator_id: string;
  name: string;
  email: string;
  niche: string;
  standard_fee: number;
  max_fee: number;
};

export type Invitation = {
  invite_id: string;
  creator_id: string;
  campaign: string;
  deliverables: string;
  post_deadline: string;
  manager_email: string;
};

export type ParsedRoster =
  | { ok: true; creators: Creator[]; invitations: Invitation[]; warnings: string[] }
  | { ok: false; errors: string[]; managerEmails: string[] };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Accepted header spellings -> canonical field name.
const CREATOR_COLS: Record<string, string[]> = {
  creator_id: ["creator_id", "id", "creator"],
  name: ["name", "creator_name"],
  email: ["email", "creator_email", "email_id"],
  niche: ["niche", "category"],
  standard_fee: ["standard_fee", "fee", "standard"],
  max_fee: ["max_fee", "max_approved_fee", "maximum_fee", "approved_max_fee"],
};
const INVITE_COLS: Record<string, string[]> = {
  invite_id: ["invite_id", "invitation_id", "id"],
  creator_id: ["creator_id", "creator"],
  campaign: ["campaign", "campaign_name", "campaign_and_product", "product"],
  deliverables: ["deliverables", "deliverable"],
  post_deadline: ["post_deadline", "posting_deadline", "deadline"],
  manager_email: ["manager_email", "brand_manager_email", "manager"],
};

const norm = (s: unknown) =>
  String(s ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

function findSheet(wb: XLSX.WorkBook, names: string[]) {
  const hit = wb.SheetNames.find((n) => names.includes(norm(n)));
  return hit ? wb.Sheets[hit] : undefined;
}

/** Reads a sheet into rows keyed by canonical field names. Reports missing columns. */
function readRows(sheet: XLSX.WorkSheet, cols: Record<string, string[]>, label: string, errors: string[]) {
  const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, raw: true });
  const headerIdx = raw.findIndex((r) => Array.isArray(r) && r.some((c) => str(c) !== ""));
  if (headerIdx < 0) {
    errors.push(`Sheet "${label}" is empty.`);
    return [];
  }
  const header = (raw[headerIdx] as unknown[]).map(norm);
  const map: Record<string, number> = {};
  for (const [field, aliases] of Object.entries(cols)) {
    const i = header.findIndex((h) => aliases.includes(h));
    if (i < 0) errors.push(`Sheet "${label}" is missing the column "${field}".`);
    else map[field] = i;
  }
  const rows: { row: number; data: Record<string, unknown> }[] = [];
  raw.slice(headerIdx + 1).forEach((r, k) => {
    if (!Array.isArray(r) || r.every((c) => str(c) === "")) return;
    const data: Record<string, unknown> = {};
    for (const [field, i] of Object.entries(map)) data[field] = r[i];
    rows.push({ row: headerIdx + k + 2, data });
  });
  return rows;
}

function toNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const s = str(v).replace(/[₹,\s]|rs\.?|inr/gi, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function toDate(v: unknown): string | null {
  if (typeof v === "number") {
    const d = XLSX.SSF.parse_date_code(v);
    if (!d) return null;
    return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
  }
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = str(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : s;
}

export function parseRoster(buf: ArrayBuffer | Buffer): ParsedRoster {
  const errors: string[] = [];
  const warnings: string[] = [];
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buf, { type: "buffer", cellDates: false });
  } catch {
    return { ok: false, errors: ["The file is not a readable Excel workbook."], managerEmails: [] };
  }

  const cSheet = findSheet(wb, ["creators", "creator", "roster", "creator_roster"]);
  const iSheet = findSheet(wb, ["invitations", "invitation", "invites", "invite"]);
  if (!cSheet) errors.push('The "Creators" sheet is missing.');
  if (!iSheet) errors.push('The "Invitations" sheet is missing.');

  const cRows = cSheet ? readRows(cSheet, CREATOR_COLS, "Creators", errors) : [];
  const iRows = iSheet ? readRows(iSheet, INVITE_COLS, "Invitations", errors) : [];

  // Manager emails we can still notify even if the file is invalid.
  const managerEmails = [
    ...new Set(iRows.map((r) => str(r.data.manager_email).toLowerCase()).filter((e) => EMAIL_RE.test(e))),
  ];
  if (errors.length) return { ok: false, errors, managerEmails };

  const creators: Creator[] = [];
  const seenCreators = new Set<string>();
  for (const { row, data } of cRows) {
    const id = str(data.creator_id);
    const where = `Creators row ${row}${id ? ` (${id})` : ""}`;
    if (!id) { errors.push(`${where}: creator_id is missing.`); continue; }
    if (seenCreators.has(id)) { errors.push(`${where}: creator_id ${id} appears more than once.`); continue; }
    seenCreators.add(id);
    const email = str(data.email);
    const std = toNumber(data.standard_fee);
    const max = toNumber(data.max_fee);
    if (!email) errors.push(`${where}: creator has no email.`);
    else if (!EMAIL_RE.test(email)) errors.push(`${where}: email "${email}" is not a valid address.`);
    if (!str(data.name)) errors.push(`${where}: name is missing.`);
    if (std === null) errors.push(`${where}: standard_fee is missing or not a number.`);
    else if (std <= 0) errors.push(`${where}: standard_fee must be more than 0.`);
    if (max === null) errors.push(`${where}: max_fee is missing or not a number.`);
    else if (std !== null && max < std) errors.push(`${where}: max_fee (${max}) is lower than standard_fee (${std}).`);
    creators.push({
      creator_id: id, name: str(data.name), email, niche: str(data.niche),
      standard_fee: std ?? 0, max_fee: max ?? 0,
    });
  }

  const invitations: Invitation[] = [];
  const seenInvites = new Set<string>();
  for (const { row, data } of iRows) {
    const id = str(data.invite_id).toUpperCase();
    const where = `Invitations row ${row}${id ? ` (${id})` : ""}`;
    if (!id) { errors.push(`${where}: invite_id is missing.`); continue; }
    if (seenInvites.has(id)) { errors.push(`${where}: invite_id ${id} appears more than once.`); continue; }
    seenInvites.add(id);
    const cid = str(data.creator_id);
    const mgr = str(data.manager_email);
    const deadline = toDate(data.post_deadline);
    if (!cid) errors.push(`${where}: creator_id is missing.`);
    else if (!seenCreators.has(cid)) errors.push(`${where}: creator ${cid} is not on the Creators sheet.`);
    if (!mgr) errors.push(`${where}: manager_email is missing.`);
    else if (!EMAIL_RE.test(mgr)) errors.push(`${where}: manager_email "${mgr}" is not a valid address.`);
    if (!str(data.campaign)) errors.push(`${where}: campaign is missing.`);
    if (!str(data.deliverables)) errors.push(`${where}: deliverables are missing.`);
    if (!str(data.post_deadline)) errors.push(`${where}: post_deadline is missing.`);
    else if (!deadline) errors.push(`${where}: post_deadline "${str(data.post_deadline)}" is not a valid date.`);
    else if (deadline < new Date().toISOString().slice(0, 10)) warnings.push(`${where}: post_deadline ${deadline} is in the past.`);
    invitations.push({
      invite_id: id, creator_id: cid, campaign: str(data.campaign), deliverables: str(data.deliverables),
      post_deadline: deadline ?? str(data.post_deadline), manager_email: mgr,
    });
  }
  if (!cRows.length) errors.push('The "Creators" sheet has no creators.');
  if (!iRows.length) errors.push('The "Invitations" sheet has no invitations.');

  if (errors.length) return { ok: false, errors, managerEmails };
  return { ok: true, creators, invitations, warnings };
}
