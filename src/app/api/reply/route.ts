import { handleReply } from "@/lib/engine";
import { handle, json, readBody, resolveRun } from "@/lib/http";
import { db, must } from "@/lib/db";

export const maxDuration = 60;

// Simulates a creator's email reply.
// POST { "invite_id": "INV-001", "message": "Yes, happy to do it", "run_id": "<optional>" }
export const POST = handle(async (req) => {
  const b = await readBody(req);
  const inviteId = String(b.invite_id ?? b.inviteId ?? "").trim().toUpperCase();
  const text = String(b.message ?? b.body ?? b.reply ?? b.text ?? "").trim();
  if (!inviteId) return json({ ok: false, error: "invite_id is required." }, 400);
  if (!text) return json({ ok: false, error: "message (the creator's reply text) is required." }, 400);

  const runId = await resolveRun(b.run_id ?? b.runId, inviteId);
  if (!runId) return json({ ok: false, error: `No run found for ${inviteId}.` }, 404);
  const exists = must(await db().from("gl_invitations").select("invite_id").eq("run_id", runId).eq("invite_id", inviteId).maybeSingle());
  if (!exists) return json({ ok: false, error: `Invitation ${inviteId} is not part of run ${runId}.` }, 404);

  const r = await handleReply(runId, inviteId, text.slice(0, 10000), { from: typeof b.from === "string" ? b.from : undefined });
  return json({ ok: true, run_id: runId, ...r });
});
