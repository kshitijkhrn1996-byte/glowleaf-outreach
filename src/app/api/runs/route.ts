import { db, must } from "@/lib/db";
import { summaryLines } from "@/lib/engine";
import { gmailEnabled } from "@/lib/mail";
import { handle, json, resolveRun } from "@/lib/http";

// GET /api/runs            -> recent runs
// GET /api/runs?id=<run>   -> one run with invitations, messages and summary (id=latest for the newest)
export const GET = handle(async (req) => {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) {
    const runs = must(await db().from("gl_runs").select("id,created_at,file_name,status,errors").order("created_at", { ascending: false }).limit(30));
    return json({ ok: true, email_mode: gmailEnabled() ? "gmail" : "simulation", runs });
  }
  const runId = id === "latest" ? await resolveRun(null) : id;
  const run = runId ? must(await db().from("gl_runs").select("*").eq("id", runId).maybeSingle()) : null;
  if (!run) return json({ ok: false, error: "Run not found." }, 404);
  const [creators, invitations, messages] = await Promise.all([
    db().from("gl_creators").select("*").eq("run_id", runId).then(must),
    db().from("gl_invitations").select("*").eq("run_id", runId).order("invite_id").then(must),
    db().from("gl_messages").select("*").eq("run_id", runId).order("created_at").order("id").then(must),
  ]);
  return json({
    ok: true,
    email_mode: gmailEnabled() ? "gmail" : "simulation",
    run,
    creators,
    invitations,
    messages,
    summary: summaryLines(invitations as never[]),
  });
});
