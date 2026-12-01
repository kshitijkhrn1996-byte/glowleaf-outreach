import { tick } from "@/lib/engine";
import { handle, json, readBody, resolveRun } from "@/lib/http";
import { db, must } from "@/lib/db";

export const maxDuration = 60;

// Checks Gmail for replies and fires reminder / no-response timers.
// POST { "run_id": "<optional>", "advance_minutes": 120 } fast-forwards that run's clock (for testing).
// GET (cron) ticks every active run without fast-forwarding.
export const POST = handle(async (req) => {
  const b = await readBody(req);
  const advance = Number(b.advance_minutes ?? b.advanceMinutes ?? 0);
  if (!Number.isFinite(advance) || advance < 0) return json({ ok: false, error: "advance_minutes must be a number ≥ 0." }, 400);
  const runId = await resolveRun(b.run_id ?? b.runId);
  if (!runId) return json({ ok: false, error: "No run found." }, 404);
  return json({ ok: true, ...(await tick(runId, advance)) });
});

export const GET = handle(async () => {
  const runs = must(await db().from("gl_runs").select("id").eq("status", "ACTIVE")) as { id: string }[];
  const results = await Promise.all(runs.map((r) => tick(r.id, 0).catch((e) => ({ run_id: r.id, error: String(e) }))));
  return json({ ok: true, results });
});
