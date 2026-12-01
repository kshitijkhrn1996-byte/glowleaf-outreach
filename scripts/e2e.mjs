// End-to-end test against a running app: node scripts/e2e.mjs [baseUrl]
// Builds test workbooks in memory, uploads them, simulates creator replies, fast-forwards timers
// and checks the final summary lines.
import * as XLSX from "xlsx";

const BASE = process.argv[2] || "http://localhost:5200";
let failures = 0;
const check = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`);
  if (!cond) failures++;
};

const CREATOR_HEAD = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
const INVITE_HEAD = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];

function workbook(creators, invites, { dropSheet } = {}) {
  const wb = XLSX.utils.book_new();
  if (dropSheet !== "Creators") XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([CREATOR_HEAD, ...creators]), "Creators");
  if (dropSheet !== "Invitations") XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([INVITE_HEAD, ...invites]), "Invitations");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

async function upload(buf, name = "test.xlsx") {
  const fd = new FormData();
  fd.append("file", new Blob([buf]), name);
  const r = await fetch(`${BASE}/api/upload`, { method: "POST", body: fd });
  return { http: r.status, ...(await r.json()) };
}
const post = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { http: r.status, ...(await r.json()) };
};
const getRun = async (id) => (await fetch(`${BASE}/api/runs?id=${id}`)).json();

const N = 8;
const creators = Array.from({ length: N }, (_, k) => [`C00${k + 1}`, `Creator ${k + 1}`, `creator${k + 1}.${Date.now()}@example.com`, "Skincare", 10000, 14000]);
const invites = Array.from({ length: N }, (_, k) => [`INV-00${k + 1}`, `C00${k + 1}`, "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", "manager@example.com"]);

// ---------- invalid files: nothing goes out ----------
console.log("\n== Invalid files");
let r = await upload(workbook(creators, invites, { dropSheet: "Invitations" }));
check("missing Invitations sheet rejected", r.http === 400 && r.status === "REJECTED" && r.errors.some((e) => /Invitations/.test(e)), r.errors?.[0]);
r = await upload(workbook(creators, [...invites, ["INV-099", "C999", "Glow Serum Launch", "1 Reel", "2026-12-15", "manager@example.com"]]));
check("unknown creator rejected", r.status === "REJECTED" && r.errors.some((e) => /C999/.test(e)), r.errors?.[0]);
r = await upload(workbook([...creators.slice(1), ["C001", "No Mail", "", "Skincare", 10000, 14000]], invites));
check("creator with no email rejected", r.status === "REJECTED" && r.errors.some((e) => /no email/.test(e)), r.errors?.[0]);
r = await upload(workbook(creators, [...invites.slice(1), ["INV-001", "C001", "Glow Serum Launch", "1 Reel", "2026-12-15", ""]]));
check("invitation with no manager email rejected", r.status === "REJECTED" && r.errors.some((e) => /manager_email is missing/.test(e)), r.errors?.[0]);
if (r.run_id) {
  const d = await getRun(r.run_id);
  check("rejected run sent nothing to creators", !d.messages.some((m) => m.to_addr?.includes("creator")), `${d.messages.length} msgs, kinds ${d.messages.map((m) => m.kind)}`);
}
r = await upload(Buffer.from("this is not excel"), "junk.xlsx");
check("non-Excel file rejected", r.status === "REJECTED", r.errors?.[0]);
r = await (async () => { const x = await fetch(`${BASE}/api/upload`, { method: "POST", body: new FormData() }); return { http: x.status, ...(await x.json()) }; })();
check("empty upload rejected", r.http === 400, r.errors?.[0]);

// ---------- happy path + every negotiation rule ----------
console.log("\n== Negotiation run");
r = await upload(workbook(creators, invites), "e2e_campaign.xlsx");
check("valid file accepted", r.ok && r.invitations.length === N, JSON.stringify(r.errors || ""));
const run = r.run_id;
const say = async (inv, message) => {
  const x = await post("/api/reply", { run_id: run, invite_id: inv, message });
  console.log(`   ${inv} <- "${message.slice(0, 50)}" => ${x.action} [${x.status}] (${x.analysis?.source}:${x.analysis?.intent})`);
  return x;
};

let x = await say("INV-001", "Yes, happy to do it! Count me in.");
check("INV-001 plain yes confirmed at standard", x.status === "CONFIRMED" && x.fee === 10000);
x = await say("INV-002", "Love Glowleaf. Could you do 13,000? Then I'm in.");
check("INV-002 ask within max confirmed", x.status === "CONFIRMED" && x.fee === 13000);
x = await say("INV-003", "My audience is 400k and another brand offered me 25k. I need at least 20000.");
check("INV-003 above max gets one max counter", x.status === "OPEN" && /max/.test(x.action));
x = await say("INV-003", "Sorry, still need 20,000 minimum, my reach justifies it.");
check("INV-003 still above max -> polite no", x.status === "DECLINED");
x = await say("INV-004", "Sounds fun! But I'd need 3 months exclusivity paid extra, and you can't use my reel in paid ads without a fee.");
check("INV-004 exclusivity/ad-usage escalated", x.status === "ESCALATED");
x = await say("INV-005", "hmm let me see");
check("INV-005 unclear -> clarification", x.status === "OPEN" && /clarification/.test(x.action));
x = await say("INV-005", "not sure yet, maybe later idk");
check("INV-005 still unclear -> treated as no", x.status === "DECLINED");
x = await say("INV-007", "Please stop emailing me. Remove me from your list.");
check("INV-007 opt-out declined, no reply sent", x.status === "DECLINED" && /no email/.test(x.action));
x = await say("INV-008", "I usually charge 18k for this.");
check("INV-008 counter at max", x.status === "OPEN");
x = await say("INV-008", "Okay, 14,000 works for me. Deal!");
check("INV-008 accepts max", x.status === "CONFIRMED" && x.fee === 14000);
x = await say("INV-001", "Actually can I get 15000?");
check("reply to a closed invitation is ignored", x.status === "CONFIRMED" && /ignored/.test(x.action));

r = await post("/api/reply", { run_id: run, message: "hi" });
check("reply without invite_id -> 400", r.http === 400);
r = await post("/api/reply", { run_id: run, invite_id: "INV-404", message: "hi" });
check("reply for unknown invite -> 404", r.http === 404);

// INV-006 never replies: reminder then NO_RESPONSE.
let d = await getRun(run);
check("summary not sent while INV-006 still open", d.run.status === "ACTIVE");
r = await post("/api/tick", { run_id: run, advance_minutes: 45 });
d = await getRun(run);
check("INV-006 got exactly one reminder", d.messages.filter((m) => m.invite_id === "INV-006" && m.kind === "REMINDER").length === 1);
r = await post("/api/tick", { run_id: run, advance_minutes: 60 });
d = await getRun(run);
check("run complete after no-response window", d.run.status === "COMPLETE", d.run.status);

const expected = [
  "INV-001 | CONFIRMED | 10000", "INV-002 | CONFIRMED | 13000", "INV-003 | DECLINED | -", "INV-004 | ESCALATED | -",
  "INV-005 | DECLINED | -", "INV-006 | NO_RESPONSE | -", "INV-007 | DECLINED | -", "INV-008 | CONFIRMED | 14000",
];
const summaryMail = d.messages.filter((m) => m.kind === "SUMMARY");
check("exactly one summary email", summaryMail.length === 1);
check("summary subject", summaryMail[0]?.subject === "Creator outreach summary");
check("summary lines exact", summaryMail[0]?.body === expected.join("\n"), `\n${summaryMail[0]?.body}`);
const esc = d.messages.filter((m) => m.kind === "ESCALATION");
check("one escalation email, subject ESCALATION [INV-004]", esc.length === 1 && esc[0].subject === "ESCALATION [INV-004]" && esc[0].to_addr === "manager@example.com");
const creatorMail = d.messages.filter((m) => m.direction === "OUT" && !["SUMMARY", "ESCALATION"].includes(m.kind));
check("every creator email subject starts with [INV-xxx]", creatorMail.every((m) => /^\[INV-\d+\]/.test(m.subject)));
check("no creator email ever offers above max", creatorMail.every((m) => !/₹(1[5-9]|[2-9]\d),\d{3}/.test(m.body)));
check("opted-out creator got no email after opting out", !d.messages.some((m) => m.invite_id === "INV-007" && m.direction === "OUT" && m.kind !== "OFFER"));

// Opt-out persists to the next upload.
r = await upload(workbook([creators[6]], [["INV-101", "C007", "Winter Balm", "1 Reel", "2026-12-20", "manager@example.com"]]), "optout_check.xlsx");
d = await getRun(r.run_id);
check("opted-out creator not emailed in a later run", d.invitations[0].status === "DECLINED" && !d.messages.some((m) => m.kind === "OFFER"), d.run.status);

console.log(`\n${failures ? `${failures} FAILED` : "ALL PASSED"}`);
process.exit(failures ? 1 : 0);
