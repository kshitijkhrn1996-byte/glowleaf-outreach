import { db, must } from "./db";
import { classifyReply, Analysis, SpecialRequest } from "./classify";
import { sendEmail, gmailEnabled, fetchReplies } from "./mail";
import type { ParsedRoster } from "./roster";

// Timers (virtual minutes). One reminder after REMIND, then NO_RESPONSE after GIVE_UP more,
// so every invitation is settled well inside the two-hour window.
export const REMIND_AFTER_MIN = Number(process.env.REMIND_AFTER_MIN || 40);
export const GIVE_UP_AFTER_MIN = Number(process.env.GIVE_UP_AFTER_MIN || 40);
const STEP_MIN = 10;

type Run = { id: string; status: string; clock_offset_min: number };
export type Inv = {
  run_id: string; invite_id: string; creator_id: string; campaign: string; deliverables: string;
  post_deadline: string; manager_email: string; status: string; offered_fee: number; final_fee: number | null;
  max_offered: boolean; clarification_asked: boolean; reminder_sent: boolean; awaiting_since: string | null;
  escalation_reason: string | null; outcome_note: string | null; thread_id: string | null; last_message_id?: string | null;
};
type Creator = { creator_id: string; name: string; email: string; standard_fee: number; max_fee: number };

const TERMINAL = ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"];
const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const vnow = (run: Run) => new Date(Date.now() + run.clock_offset_min * 60_000);
const subjectFor = (inv: Inv) => `[${inv.invite_id}] Glowleaf collaboration: ${inv.campaign}`;
const firstName = (c: Creator) => c.name.split(/\s+/)[0] || c.name;
const SIGN = "\n\nWarm regards,\nGlowleaf Partnerships Team";

// ---------- email copy ----------
const copy = {
  offer: (c: Creator, i: Inv) =>
    `Hi ${firstName(c)},\n\nWe'd love to have you on Glowleaf's "${i.campaign}" campaign.\n\n` +
    `What we need: ${i.deliverables}\nPost by: ${i.post_deadline}\nFee: ${inr(i.offered_fee)}\n\n` +
    `Just reply to this email with a yes to lock it in, or tell us what works for you.` + SIGN,
  confirm: (c: Creator, i: Inv, fee: number) =>
    `Hi ${firstName(c)},\n\nWonderful, you're confirmed for "${i.campaign}" at ${inr(fee)}.\n\n` +
    `Deliverables: ${i.deliverables}\nPost by: ${i.post_deadline}\n\nOur brand manager will share the product and brief details shortly.` + SIGN,
  counterMax: (c: Creator, i: Inv, max: number) =>
    `Hi ${firstName(c)},\n\nThanks for coming back to us. The best we can do for this campaign is ${inr(max)} for ${i.deliverables}, posted by ${i.post_deadline}.\n\n` +
    `If that works, just reply yes and you're confirmed.` + SIGN,
  politeNo: (c: Creator, i: Inv) =>
    `Hi ${firstName(c)},\n\nThank you for considering "${i.campaign}". Unfortunately we can't go above our approved budget for this campaign, so we'll have to pass this time. We'd love to work with you on a future campaign.` + SIGN,
  declineAck: (c: Creator) =>
    `Hi ${firstName(c)},\n\nThanks for letting us know. No problem at all, we hope to work together on a future Glowleaf campaign.` + SIGN,
  clarify: (c: Creator, i: Inv) =>
    `Hi ${firstName(c)},\n\nThanks for your reply. Just so we get it right: are you happy to do ${i.deliverables} for "${i.campaign}", posted by ${i.post_deadline}, for ${inr(i.offered_fee)}?\n\n` +
    `A simple "yes", "no", or the fee you'd need is perfect.` + SIGN,
  unclearClose: (c: Creator) =>
    `Hi ${firstName(c)},\n\nThanks for getting back to us. As we couldn't confirm the details, we'll close this invitation for now. We'd be glad to work with you on a future campaign.` + SIGN,
  holding: (c: Creator) =>
    `Hi ${firstName(c)},\n\nThanks for your reply. Your request goes beyond what this campaign brief covers, so we've passed it to our brand manager, who will get back to you directly.` + SIGN,
  reminder: (c: Creator, i: Inv) =>
    `Hi ${firstName(c)},\n\nJust a quick nudge on our invitation for "${i.campaign}": ${i.deliverables}, posted by ${i.post_deadline}, for ${inr(i.offered_fee)}.\n\nCould you let us know if you're in?` + SIGN,
  escalation: (c: Creator, i: Inv, reasons: SpecialRequest[], reply: string, a: Analysis) =>
    `Hi,\n\nInvitation ${i.invite_id} needs your decision. The creator asked for something the campaign brief doesn't cover, so the system has neither agreed nor refused.\n\n` +
    `Creator: ${c.name} (${c.creator_id}, ${c.email})\nCampaign: ${i.campaign}\nDeliverables: ${i.deliverables}\nPost by: ${i.post_deadline}\n` +
    `Fee on the table: ${inr(i.offered_fee)} (standard ${inr(c.standard_fee)}, approved max ${inr(c.max_fee)})` +
    (a.fee ? `\nFee the creator mentioned: ${inr(a.fee)}` : "") +
    `\n\nWhat they asked for:\n${reasons.map((r) => `- ${r.type.replace(/_/g, " ").toLowerCase()}: ${r.detail}`).join("\n")}\n\n` +
    `Their reply:\n"""\n${reply.trim()}\n"""\n\nThis invitation is marked ESCALATED and the system won't contact the creator again about it. Please reply to them directly.\n\nGlowleaf Outreach System`,
};

// ---------- persistence helpers ----------
async function logMessage(m: {
  run_id: string; invite_id: string | null; direction: "OUT" | "IN"; kind: string; to_addr?: string; from_addr?: string;
  subject?: string; body: string; gmail_id?: string; delivered?: boolean; error?: string; analysis?: Analysis;
}) {
  must(await db().from("gl_messages").insert(m));
}

async function send(run: Run, inv: Inv | null, kind: string, to: string, subject: string, body: string) {
  // Creator emails for one invitation form one conversation: thread_id holds the first Message-ID.
  const inThread = !!inv && kind !== "ESCALATION";
  const refs = inThread ? [...new Set([inv!.thread_id, inv!.last_message_id].filter(Boolean) as string[])] : [];
  const r = await sendEmail({ to, subject, body, inReplyTo: inThread ? inv!.last_message_id : null, references: refs });
  await logMessage({
    run_id: run.id, invite_id: inv?.invite_id ?? null, direction: "OUT", kind, to_addr: to, subject, body,
    gmail_id: r.messageId, delivered: r.delivered, error: r.error,
  });
  if (inThread && r.messageId) {
    const patch = { thread_id: inv!.thread_id || r.messageId, last_message_id: r.messageId };
    Object.assign(inv!, patch);
    must(await db().from("gl_invitations").update(patch).eq("run_id", run.id).eq("invite_id", inv!.invite_id));
  }
}

async function updateInv(inv: Inv, patch: Partial<Inv>) {
  Object.assign(inv, patch);
  must(await db().from("gl_invitations").update({ ...patch, updated_at: new Date().toISOString() }).eq("run_id", inv.run_id).eq("invite_id", inv.invite_id));
}

async function getRun(runId: string): Promise<Run> {
  return must(await db().from("gl_runs").select("id,status,clock_offset_min").eq("id", runId).single()) as Run;
}

// ---------- 1. upload ----------
export async function startRun(fileName: string, parsed: ParsedRoster) {
  if (!parsed.ok) {
    const run = must(await db().from("gl_runs").insert({ file_name: fileName, status: "REJECTED", errors: parsed.errors }).select("id,status,clock_offset_min").single()) as Run;
    const body =
      `Hi,\n\nThe creator file "${fileName}" could not be processed, so no emails were sent to any creator.\n\nPlease fix the following and upload it again:\n` +
      parsed.errors.map((e) => `- ${e}`).join("\n") + `\n\nGlowleaf Outreach System`;
    for (const m of parsed.managerEmails) await send(run, null, "UPLOAD_ERROR", m, "[UPLOAD ERROR] Creator file rejected, nothing was sent", body);
    return { run_id: run.id, status: "REJECTED" as const, errors: parsed.errors };
  }

  const run = must(await db().from("gl_runs").insert({ file_name: fileName, status: "ACTIVE", warnings: parsed.warnings }).select("id,status,clock_offset_min").single()) as Run;
  must(await db().from("gl_creators").insert(parsed.creators.map((c) => ({ ...c, run_id: run.id }))));
  const byId = new Map(parsed.creators.map((c) => [c.creator_id, c]));
  const optouts = new Set(
    (must(await db().from("gl_optouts").select("email").in("email", parsed.creators.map((c) => c.email.toLowerCase()))) as { email: string }[]).map((o) => o.email),
  );

  const now = vnow(run).toISOString();
  const invs: Inv[] = parsed.invitations.map((i) => {
    const c = byId.get(i.creator_id)!;
    const out = optouts.has(c.email.toLowerCase());
    return {
      ...i, run_id: run.id, status: out ? "DECLINED" : "OPEN", offered_fee: c.standard_fee, final_fee: null,
      max_offered: false, clarification_asked: false, reminder_sent: false, awaiting_since: out ? null : now,
      escalation_reason: null, outcome_note: out ? "Creator previously asked not to be emailed; not contacted." : null, thread_id: null,
    };
  });
  must(await db().from("gl_invitations").insert(invs));

  await Promise.all(
    invs.filter((i) => i.status === "OPEN").map((i) => send(run, i, "OFFER", byId.get(i.creator_id)!.email, subjectFor(i), copy.offer(byId.get(i.creator_id)!, i))),
  );
  await finishIfDone(run.id);
  return { run_id: run.id, status: "ACTIVE" as const, warnings: parsed.warnings, invitations: invs.map((i) => ({ invite_id: i.invite_id, status: i.status })) };
}

// ---------- 2. a creator reply ----------
function uncoveredRequests(inv: Inv, reqs: SpecialRequest[]) {
  const brief = `${inv.campaign} ${inv.deliverables}`.toLowerCase();
  return reqs.filter((r) => {
    if (r.type === "EXCLUSIVITY") return !brief.includes("exclusiv");
    if (r.type === "AD_USAGE_RIGHTS") return !/usage|in ads|paid ad|whitelist|ad rights/.test(brief);
    return true;
  });
}

export async function handleReply(runId: string, inviteId: string, text: string, opts: { from?: string; gmailId?: string } = {}) {
  const run = await getRun(runId);
  const inv = must(await db().from("gl_invitations").select("*").eq("run_id", runId).eq("invite_id", inviteId).single()) as Inv;
  const c = must(await db().from("gl_creators").select("*").eq("run_id", runId).eq("creator_id", inv.creator_id).single()) as Creator;

  if (TERMINAL.includes(inv.status)) {
    await logMessage({ run_id: runId, invite_id: inviteId, direction: "IN", kind: "REPLY_IGNORED", from_addr: opts.from || c.email, body: text, gmail_id: opts.gmailId });
    return { invite_id: inviteId, status: inv.status, action: "ignored: invitation already closed" };
  }

  // Log (claim) the reply first; the unique index on inbound gmail_id stops a parallel inbox check
  // from processing the same email twice.
  const ins = await db().from("gl_messages")
    .insert({ run_id: runId, invite_id: inviteId, direction: "IN", kind: "REPLY", from_addr: opts.from || c.email, body: text, gmail_id: opts.gmailId })
    .select("id").single();
  if (ins.error) {
    if (ins.error.code === "23505") return { invite_id: inviteId, status: inv.status, action: "ignored: already processed" };
    throw new Error(ins.error.message);
  }
  const a = await classifyReply(text, { offeredFee: inv.offered_fee, deliverables: inv.deliverables, campaign: inv.campaign });
  must(await db().from("gl_messages").update({ analysis: a }).eq("id", ins.data.id));

  const action = await decide(run, inv, c, a, text);
  await finishIfDone(runId);
  return { invite_id: inviteId, status: inv.status, fee: inv.final_fee, action, analysis: a };
}

/** All fee decisions live here, in plain code. Gemini only labels the reply. */
async function decide(run: Run, inv: Inv, c: Creator, a: Analysis, text: string): Promise<string> {
  const to = c.email;
  const subj = subjectFor(inv);
  const now = vnow(run).toISOString();

  if (a.intent === "OPT_OUT") {
    must(await db().from("gl_optouts").upsert({ email: c.email.toLowerCase(), source_run: run.id }));
    await updateInv(inv, { status: "DECLINED", outcome_note: "Creator asked not to be emailed again; no further emails sent." });
    return "opted out: marked DECLINED, no email sent";
  }

  const special = uncoveredRequests(inv, a.special_requests);
  if (special.length) {
    const reason = special.map((s) => `${s.type}: ${s.detail}`).join("; ");
    await updateInv(inv, { status: "ESCALATED", escalation_reason: reason, outcome_note: "Waiting for the brand manager's decision." });
    await send(run, inv, "ESCALATION", inv.manager_email, `ESCALATION [${inv.invite_id}]`, copy.escalation(c, inv, special, text, a));
    await send(run, inv, "HOLDING", to, subj, copy.holding(c));
    return "escalated to manager";
  }

  if (a.intent === "DECLINE") {
    await updateInv(inv, { status: "DECLINED", outcome_note: "Creator declined." });
    await send(run, inv, "DECLINE_ACK", to, subj, copy.declineAck(c));
    return "creator declined";
  }

  if (a.intent === "ACCEPT" || a.intent === "COUNTER") {
    // ACCEPT without a number = yes to the fee on the table.
    const asked = a.fee ?? (a.intent === "ACCEPT" ? inv.offered_fee : null);
    if (asked !== null && asked <= c.max_fee) {
      await updateInv(inv, { status: "CONFIRMED", final_fee: asked, awaiting_since: null, outcome_note: `Agreed at ${inr(asked)}.` });
      await send(run, inv, "CONFIRMATION", to, subj, copy.confirm(c, inv, asked));
      return `confirmed at ${asked}`;
    }
    // Wants more than the approved max (or "more" with no number).
    if (!inv.max_offered && c.max_fee > inv.offered_fee) {
      await updateInv(inv, { offered_fee: c.max_fee, max_offered: true, awaiting_since: now });
      await send(run, inv, "COUNTER_MAX", to, subj, copy.counterMax(c, inv, c.max_fee));
      return `countered once at max ${c.max_fee}`;
    }
    await updateInv(inv, { status: "DECLINED", awaiting_since: null, outcome_note: `Creator wanted ${asked ? inr(asked) : "more"}, above the approved max of ${inr(c.max_fee)}.` });
    await send(run, inv, "POLITE_NO", to, subj, copy.politeNo(c, inv));
    return "above max after final offer: politely declined";
  }

  // UNCLEAR
  if (!inv.clarification_asked) {
    await updateInv(inv, { clarification_asked: true, awaiting_since: now });
    await send(run, inv, "CLARIFICATION", to, subj, copy.clarify(c, inv));
    return "asked for clarification";
  }
  await updateInv(inv, { status: "DECLINED", awaiting_since: null, outcome_note: "Reply still unclear after one clarification; treated as no." });
  await send(run, inv, "UNCLEAR_CLOSE", to, subj, copy.unclearClose(c));
  return "still unclear: treated as no";
}

// ---------- 3. timers + Gmail polling ----------
const REPLY_BUDGET_MS = 35_000; // keeps a tick well inside Vercel's 60 s limit

async function pollGmail(runId: string) {
  if (!gmailEnabled()) return 0;
  const started = Date.now();
  const run = must(await db().from("gl_runs").select("created_at").eq("id", runId).single()) as { created_at: string };
  const invs = must(await db().from("gl_invitations").select("invite_id,creator_id").eq("run_id", runId).eq("status", "OPEN").not("thread_id", "is", null)) as Inv[];
  if (!invs.length) return 0;
  const creators = new Map((must(await db().from("gl_creators").select("creator_id,email").eq("run_id", runId)) as Creator[]).map((c) => [c.creator_id, c.email]));
  const sent = must(await db().from("gl_messages").select("invite_id,gmail_id").eq("run_id", runId).eq("direction", "OUT").not("gmail_id", "is", null)) as { invite_id: string; gmail_id: string }[];
  // Every Message-ID we sent or already processed, across all runs: never handled twice, and our own
  // outgoing copies (e.g. when a creator address is the connected inbox) are never read as replies.
  const known = new Set(
    (must(await db().from("gl_messages").select("gmail_id").not("gmail_id", "is", null).gte("created_at", new Date(Date.now() - 14 * 86_400_000).toISOString())) as { gmail_id: string }[]).map((m) => m.gmail_id),
  );
  let found: Awaited<ReturnType<typeof fetchReplies>> = [];
  try {
    found = await fetchReplies(
      invs.map((i) => ({ invite_id: i.invite_id, creatorEmail: creators.get(i.creator_id) || "", ourIds: sent.filter((m) => m.invite_id === i.invite_id).map((m) => m.gmail_id), since: new Date(run.created_at) })),
      known,
    );
  } catch (e) {
    console.error("Inbox check failed:", e instanceof Error ? e.message : e);
    return 0;
  }
  // Different invitations are independent, so handle them in parallel; replies to the same
  // invitation stay in order. Stop starting new replies after the time budget: anything left
  // is untouched in the inbox and gets picked up by the next check.
  const deadline = started + REPLY_BUDGET_MS;
  const byInvite = new Map<string, typeof found>();
  for (const m of found) byInvite.set(m.invite_id, [...(byInvite.get(m.invite_id) || []), m]);
  let n = 0;
  await Promise.all(
    [...byInvite.values()].map(async (list) => {
      for (const m of list) {
        if (Date.now() > deadline) return;
        try {
          await handleReply(runId, m.invite_id, m.body, { from: m.from, gmailId: m.messageId });
          n++;
        } catch (e) {
          console.error(`Reply ${m.invite_id}:`, e instanceof Error ? e.message : e);
        }
      }
    }),
  );
  return n;
}

async function runTimers(run: Run) {
  const invs = must(await db().from("gl_invitations").select("*").eq("run_id", run.id).eq("status", "OPEN")) as Inv[];
  if (!invs.length) return;
  const creators = new Map(
    (must(await db().from("gl_creators").select("*").eq("run_id", run.id)) as Creator[]).map((c) => [c.creator_id, c]),
  );
  const now = vnow(run);
  for (const inv of invs) {
    if (!inv.awaiting_since) continue;
    const waited = (now.getTime() - new Date(inv.awaiting_since).getTime()) / 60_000;
    if (!inv.reminder_sent && waited >= REMIND_AFTER_MIN) {
      await updateInv(inv, { reminder_sent: true, awaiting_since: now.toISOString() });
      const c = creators.get(inv.creator_id)!;
      await send(run, inv, "REMINDER", c.email, subjectFor(inv), copy.reminder(c, inv));
    } else if (inv.reminder_sent && waited >= GIVE_UP_AFTER_MIN) {
      await updateInv(inv, { status: "NO_RESPONSE", awaiting_since: null, outcome_note: "No reply after one reminder; not contacted again." });
    }
  }
}

/** Polls Gmail, then moves the run's clock forward `advanceMin` minutes in small steps, firing timers. */
export async function tick(runId: string, advanceMin = 0) {
  let run = await getRun(runId);
  if (run.status !== "ACTIVE") return { run_id: runId, status: run.status, replies: 0 };
  const replies = await pollGmail(runId);
  let left = Math.max(0, Math.min(advanceMin, 24 * 60));
  await runTimers(run);
  while (left > 0) {
    const step = Math.min(STEP_MIN, left);
    left -= step;
    run = { ...run, clock_offset_min: run.clock_offset_min + step };
    must(await db().from("gl_runs").update({ clock_offset_min: run.clock_offset_min }).eq("id", runId));
    await runTimers(run);
  }
  const status = await finishIfDone(runId);
  return { run_id: runId, status, replies, clock_offset_min: run.clock_offset_min };
}

// ---------- 4. summary ----------
export function summaryLines(invs: Pick<Inv, "invite_id" | "status" | "final_fee">[]) {
  return [...invs]
    .sort((a, b) => a.invite_id.localeCompare(b.invite_id, undefined, { numeric: true }))
    .map((i) => `${i.invite_id} | ${i.status === "OPEN" ? "PENDING" : i.status} | ${i.status === "CONFIRMED" && i.final_fee != null ? Math.round(i.final_fee) : "-"}`);
}

async function finishIfDone(runId: string): Promise<string> {
  const invs = must(await db().from("gl_invitations").select("*").eq("run_id", runId)) as Inv[];
  if (invs.some((i) => i.status === "OPEN")) return "ACTIVE";
  // Claim completion atomically so the summary is sent exactly once.
  const claimed = must(
    await db().from("gl_runs").update({ status: "COMPLETE", completed_at: new Date().toISOString(), summary_text: summaryLines(invs).join("\n") })
      .eq("id", runId).eq("status", "ACTIVE").select("id,status,clock_offset_min"),
  ) as Run[];
  if (!claimed.length) return (await getRun(runId)).status;
  const run = claimed[0];
  const byManager = new Map<string, Inv[]>();
  for (const i of invs) byManager.set(i.manager_email, [...(byManager.get(i.manager_email) || []), i]);
  for (const [mgr, list] of byManager) await send(run, null, "SUMMARY", mgr, "Creator outreach summary", summaryLines(list).join("\n"));
  return "COMPLETE";
}
