import { db, must } from "./db";

export const json = (data: unknown, status = 200) => Response.json(data, { status });

export function handle(fn: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    try {
      return await fn(req);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(msg);
      return json({ ok: false, error: msg }, 500);
    }
  };
}

/** Reads JSON or form fields without throwing on a bad body. */
export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const type = req.headers.get("content-type") || "";
  try {
    if (type.includes("application/json")) return (await req.json()) ?? {};
    if (type.includes("form")) return Object.fromEntries((await req.formData()).entries());
    const text = await req.text();
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

/** The run to act on: the given id, else the newest active run (or newest run) containing the invite. */
export async function resolveRun(runId: unknown, inviteId?: string): Promise<string | null> {
  if (typeof runId === "string" && runId) {
    const r = must(await db().from("gl_runs").select("id").eq("id", runId).maybeSingle());
    return r ? runId : null;
  }
  if (inviteId) {
    const rows = must(
      await db().from("gl_invitations").select("run_id, gl_runs!inner(status, created_at)").eq("invite_id", inviteId),
    ) as unknown as { run_id: string; gl_runs: { status: string; created_at: string } }[];
    rows.sort((a, b) => b.gl_runs.created_at.localeCompare(a.gl_runs.created_at));
    return (rows.find((r) => r.gl_runs.status === "ACTIVE") || rows[0])?.run_id ?? null;
  }
  const latest = must(await db().from("gl_runs").select("id").neq("status", "REJECTED").order("created_at", { ascending: false }).limit(1)) as { id: string }[];
  return latest[0]?.id ?? null;
}
