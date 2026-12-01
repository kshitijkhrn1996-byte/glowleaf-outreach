"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Run = { id: string; created_at: string; file_name: string; status: string; errors: string[]; warnings?: string[]; clock_offset_min?: number; summary_text?: string };
type Inv = {
  invite_id: string; creator_id: string; campaign: string; deliverables: string; post_deadline: string; manager_email: string;
  status: string; offered_fee: number; final_fee: number | null; max_offered: boolean; clarification_asked: boolean;
  reminder_sent: boolean; escalation_reason: string | null; outcome_note: string | null;
};
type Creator = { creator_id: string; name: string; email: string; niche: string; standard_fee: number; max_fee: number };
type Msg = {
  id: number; invite_id: string | null; direction: "OUT" | "IN"; kind: string; to_addr: string | null; from_addr: string | null;
  subject: string | null; body: string; delivered: boolean | null; error: string | null; created_at: string;
  analysis: { intent: string; fee: number | null; reason: string; source: string; special_requests: { type: string }[] } | null;
};
type Detail = { run: Run; invitations: Inv[]; creators: Creator[]; messages: Msg[]; summary: string[]; email_mode: string };

const STATUS: Record<string, string> = {
  OPEN: "bg-amber-100 text-amber-800 ring-amber-300",
  CONFIRMED: "bg-emerald-100 text-emerald-800 ring-emerald-300",
  DECLINED: "bg-rose-100 text-rose-800 ring-rose-300",
  NO_RESPONSE: "bg-slate-200 text-slate-700 ring-slate-300",
  ESCALATED: "bg-violet-100 text-violet-800 ring-violet-300",
  ACTIVE: "bg-amber-100 text-amber-800 ring-amber-300",
  COMPLETE: "bg-emerald-100 text-emerald-800 ring-emerald-300",
  REJECTED: "bg-rose-100 text-rose-800 ring-rose-300",
};
const inr = (n: number | null | undefined) => (n == null ? "-" : `₹${Math.round(n).toLocaleString("en-IN")}`);
const Pill = ({ s }: { s: string }) => (
  <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${STATUS[s] || "bg-slate-100 ring-slate-300"}`}>{s === "OPEN" ? "IN TALKS" : s.replace("_", " ")}</span>
);

const PRESETS = [
  { label: "Yes 👍", text: "Yes, happy to do it! Count me in." },
  { label: "Asks a bit more", text: "Love the product! Could you do 13,000? Then I'm in." },
  { label: "Pushes high", text: "My engagement is great and another brand offered me 25k. I need at least 25000 for this." },
  { label: "Exclusivity", text: "Sounds good, but I'd want 3 months of exclusivity paid separately, and can you confirm you won't use my reel in paid ads?" },
  { label: "Unclear", text: "Hmm, let me see what I can do, maybe." },
  { label: "No", text: "Thanks, but I'm not interested this time." },
  { label: "Stop emailing", text: "Please stop emailing me, remove me from your list." },
];

const post = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((x) => x.json());

export default function Home() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [mode, setMode] = useState("");
  const [runId, setRunId] = useState<string | null>(null);
  const [d, setD] = useState<Detail | null>(null);
  const [upload, setUpload] = useState<{ busy: boolean; errors?: string[]; warnings?: string[]; msg?: string }>({ busy: false });
  const [open, setOpen] = useState<string | null>(null);
  const [reply, setReply] = useState({ invite: "", text: "", busy: false, result: "" });
  const [busy, setBusy] = useState("");
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const loadRuns = useCallback(async () => {
    const r = await fetch("/api/runs").then((x) => x.json()).catch(() => null);
    if (r?.ok) { setRuns(r.runs); setMode(r.email_mode); }
  }, []);
  const loadRun = useCallback(async (id: string) => {
    const r = await fetch(`/api/runs?id=${id}`).then((x) => x.json()).catch(() => null);
    if (r?.ok) setD(r);
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch, state is set after it resolves
  useEffect(() => { loadRuns(); }, [loadRuns]);
  useEffect(() => {
    if (!runId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch, state is set after it resolves
    loadRun(runId);
    const t = setInterval(() => loadRun(runId), 5000);
    return () => clearInterval(t);
  }, [runId, loadRun]);
  // While the page is open, check the inbox and timers every minute.
  useEffect(() => {
    if (!runId || d?.run.status !== "ACTIVE") return;
    const t = setInterval(() => post("/api/tick", { run_id: runId }).catch(() => null), 60000);
    return () => clearInterval(t);
  }, [runId, d?.run.status]);

  async function doUpload(file: File) {
    setUpload({ busy: true });
    const fd = new FormData();
    fd.append("file", file);
    const r = await fetch("/api/upload", { method: "POST", body: fd }).then((x) => x.json()).catch(() => ({ ok: false, errors: ["Upload failed. Please try again."] }));
    await loadRuns();
    if (r.run_id) { setRunId(r.run_id); setOpen(null); }
    if (!r.ok) setUpload({ busy: false, errors: r.errors || [r.error || "Upload failed."] });
    else setUpload({ busy: false, warnings: r.warnings, msg: `${r.invitations.length} invitation(s) processed from ${file.name}.` });
  }

  async function sendReply() {
    if (!runId || !reply.invite || !reply.text.trim()) return;
    setReply((r) => ({ ...r, busy: true, result: "" }));
    const r = await post("/api/reply", { run_id: runId, invite_id: reply.invite, message: reply.text }).catch(() => ({ ok: false, error: "Request failed." }));
    setReply((s) => ({ ...s, busy: false, text: r.ok ? "" : s.text, result: r.ok ? `${r.invite_id}: ${r.action} → ${r.status}` : r.error }));
    setOpen(reply.invite);
     
    loadRun(runId);
    loadRuns();
  }

  async function tick(advance: number) {
    if (!runId) return;
    setBusy(advance ? "ff" : "tick");
    await post("/api/tick", { run_id: runId, advance_minutes: advance }).catch(() => null);
    setBusy("");
     
    loadRun(runId);
    loadRuns();
  }

  const creators = new Map((d?.creators || []).map((c) => [c.creator_id, c]));
  const counts = (d?.invitations || []).reduce<Record<string, number>>((a, i) => ({ ...a, [i.status]: (a[i.status] || 0) + 1 }), {});
  const managerMail = (d?.messages || []).filter((m) => ["ESCALATION", "SUMMARY", "UPLOAD_ERROR"].includes(m.kind));
  const openInvites = (d?.invitations || []).filter((i) => i.status === "OPEN");

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-widest text-emerald-700">Glowleaf Skincare</p>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Creator Desk 🌿</h1>
          <p className="mt-1 max-w-xl text-slate-600">Upload a campaign roster. The system emails every creator, negotiates within the approved fee, and reports back once with every creator accounted for.</p>
        </div>
        {mode && (
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${mode === "gmail" ? "bg-emerald-50 text-emerald-800 ring-emerald-300" : "bg-sky-50 text-sky-800 ring-sky-300"}`}>
            {mode === "gmail" ? "📬 Live Gmail" : "🧪 Simulation mode: emails are logged here"}
          </span>
        )}
      </header>

      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        <aside className="space-y-6">
          <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5">
            <h2 className="mb-3 font-semibold">1 · Upload roster</h2>
            <div
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) doUpload(f); }}
              onClick={() => fileRef.current?.click()}
              className={`cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition ${drag ? "border-emerald-500 bg-emerald-50" : "border-slate-300 hover:border-emerald-400 hover:bg-emerald-50/40"}`}
            >
              <div className="text-3xl">📄</div>
              <p className="mt-1 text-sm font-medium">{upload.busy ? "Checking and sending…" : "Drop the .xlsx here or click"}</p>
              <p className="text-xs text-slate-500">Sheets: Creators + Invitations</p>
              <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) doUpload(f); e.target.value = ""; }} />
            </div>
            <a href="/Glowleaf_Input_Template.xlsx" className="mt-3 inline-block text-xs font-medium text-emerald-700 underline">Download the input template</a>
            {upload.msg && <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">✅ {upload.msg}</p>}
            {upload.warnings?.length ? <ul className="mt-2 list-disc rounded-lg bg-amber-50 p-3 pl-6 text-xs text-amber-800">{upload.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
            {upload.errors?.length ? (
              <div className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 ring-1 ring-rose-200">
                <p className="font-semibold">File rejected. Nothing was sent to creators.</p>
                <ul className="mt-1 list-disc pl-5">{upload.errors.map((e) => <li key={e}>{e}</li>)}</ul>
              </div>
            ) : null}
          </section>

          <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5">
            <h2 className="mb-3 font-semibold">Campaign runs</h2>
            {!runs.length && <p className="text-sm text-slate-500">No uploads yet.</p>}
            <ul className="max-h-80 space-y-1.5 overflow-y-auto">
              {runs.map((r) => (
                <li key={r.id}>
                  <button onClick={() => { setRunId(r.id); setOpen(null); setReply({ invite: "", text: "", busy: false, result: "" }); }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition ${runId === r.id ? "bg-emerald-50 ring-1 ring-emerald-300" : "hover:bg-slate-50"}`}>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{r.file_name}</span>
                      <span className="text-xs text-slate-500">{new Date(r.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
                    </span>
                    <Pill s={r.status} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </aside>

        <section className="min-w-0 space-y-6">
          {!d && (
            <div className="rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-700 p-8 text-white shadow">
              <h2 className="text-2xl font-bold">How it works</h2>
              <ol className="mt-4 space-y-2 text-emerald-50">
                <li>1. Upload the roster. It is checked first; if anything is wrong, nothing goes out to creators.</li>
                <li>2. Each creator gets an offer at their standard fee, with the invite ID at the start of the subject.</li>
                <li>3. Gemini reads each reply; fixed rules decide: agree up to the approved max, offer the max once, then a polite no.</li>
                <li>4. Exclusivity or ad-usage asks go to the manager. Unclear replies get one clarification. Silence gets one reminder.</li>
                <li>5. When every invitation is settled, the manager gets one &quot;Creator outreach summary&quot; email.</li>
              </ol>
            </div>
          )}

          {d && (
            <>
              <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-xl font-bold">{d.run.file_name}</h2>
                    <p className="truncate text-xs text-slate-500">Run {d.run.id}{d.run.clock_offset_min ? ` · clock fast-forwarded ${d.run.clock_offset_min} min` : ""}</p>
                  </div>
                  <Pill s={d.run.status} />
                </div>
                {d.run.status === "REJECTED" ? (
                  <div className="mt-4 rounded-lg bg-rose-50 p-4 text-sm text-rose-800">
                    <p className="font-semibold">This file was rejected and nothing was sent to creators:</p>
                    <ul className="mt-1 list-disc pl-5">{(d.run.errors || []).map((e) => <li key={e}>{e}</li>)}</ul>
                  </div>
                ) : (
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
                    {["OPEN", "CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].map((s) => (
                      <div key={s} className={`rounded-xl p-3 ring-1 ${STATUS[s]}`}>
                        <div className="text-2xl font-bold">{counts[s] || 0}</div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide">{s === "OPEN" ? "In talks" : s.replace("_", " ")}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {d.run.status !== "REJECTED" && (
                <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-4">
                    <h3 className="font-semibold">Invitations <span className="text-xs font-normal text-slate-500">(click one to see its emails)</span></h3>
                    {d.run.status === "ACTIVE" && (
                      <div className="flex gap-2">
                        <button onClick={() => tick(0)} disabled={!!busy} className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold hover:bg-slate-200 disabled:opacity-50">{busy === "tick" ? "Checking…" : "🔄 Check inbox & timers"}</button>
                        <button onClick={() => tick(45)} disabled={!!busy} className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-50">{busy === "ff" ? "Advancing…" : "⏩ Fast-forward 45 min"}</button>
                      </div>
                    )}
                  </div>
                  <ul className="divide-y divide-slate-100">
                    {d.invitations.map((i) => {
                      const c = creators.get(i.creator_id);
                      const thread = d.messages.filter((m) => m.invite_id === i.invite_id);
                      return (
                        <li key={i.invite_id}>
                          <button onClick={() => setOpen(open === i.invite_id ? null : i.invite_id)} className="grid w-full grid-cols-[1fr_auto] items-center gap-3 p-4 text-left hover:bg-slate-50 sm:grid-cols-[90px_1fr_130px_120px]">
                            <span className="font-mono text-sm font-semibold">{i.invite_id}</span>
                            <span className="col-span-2 min-w-0 sm:col-span-1">
                              <span className="block truncate font-medium">{c?.name} <span className="text-xs font-normal text-slate-500">· {c?.niche}</span></span>
                              <span className="block truncate text-xs text-slate-500">{i.campaign} · {i.deliverables} · by {i.post_deadline}</span>
                              {i.outcome_note && <span className="block truncate text-xs text-slate-600">{i.outcome_note}</span>}
                            </span>
                            <span className="hidden text-sm sm:block">
                              <span className="block font-semibold">{i.status === "CONFIRMED" ? inr(i.final_fee) : <span className="font-normal text-slate-600">offer {inr(i.offered_fee)}</span>}</span>
                              <span className="text-[11px] text-slate-500">std {inr(c?.standard_fee)} · max {inr(c?.max_fee)}</span>
                            </span>
                            <span className="row-start-1 justify-self-end sm:row-auto"><Pill s={i.status} /></span>
                          </button>
                          {open === i.invite_id && (
                            <div className="space-y-2 bg-slate-50 px-4 pb-4 pt-1">
                              {thread.map((m) => (
                                <div key={m.id} className={`rounded-xl p-3 text-sm ${m.direction === "IN" ? "mr-8 bg-white ring-1 ring-slate-200" : m.kind === "ESCALATION" ? "ml-8 bg-violet-50 ring-1 ring-violet-200" : "ml-8 bg-emerald-50 ring-1 ring-emerald-200"}`}>
                                  <div className="mb-1 flex flex-wrap justify-between gap-2 text-[11px] text-slate-500">
                                    <span><span className="font-semibold uppercase tracking-wide">{m.direction === "IN" ? "↙ creator reply" : `↗ ${m.kind.replace(/_/g, " ")}`}</span>{m.direction === "OUT" && ` → ${m.to_addr}`}</span>
                                    <span>{new Date(m.created_at).toLocaleTimeString("en-IN")}{m.direction === "OUT" ? (m.delivered ? " · sent ✉️" : m.error ? " · send failed" : " · logged") : ""}</span>
                                  </div>
                                  {m.subject && <div className="break-words font-mono text-xs font-semibold">{m.subject}</div>}
                                  <pre className="mt-1 whitespace-pre-wrap break-words font-sans text-slate-700">{m.body}</pre>
                                  {m.analysis && (
                                    <div className="mt-2 rounded-lg bg-slate-100 px-2 py-1 text-[11px] text-slate-600">
                                      🤖 {m.analysis.source}: <b>{m.analysis.intent}</b>{m.analysis.fee ? ` · fee ${inr(m.analysis.fee)}` : ""}{m.analysis.special_requests?.length ? ` · asks: ${m.analysis.special_requests.map((s) => s.type).join(", ")}` : ""} · {m.analysis.reason}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {d.run.status === "ACTIVE" && (
                <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5">
                  <h3 className="font-semibold">2 · Simulate a creator reply</h3>
                  <p className="mb-3 text-xs text-slate-500">Test creators use example.com addresses, so their replies are typed here (or POSTed to /api/reply).</p>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <select value={reply.invite} onChange={(e) => setReply((r) => ({ ...r, invite: e.target.value }))} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                      <option value="">Invitation…</option>
                      {openInvites.map((i) => <option key={i.invite_id} value={i.invite_id}>{i.invite_id} · {creators.get(i.creator_id)?.name}</option>)}
                    </select>
                    <textarea value={reply.text} onChange={(e) => setReply((r) => ({ ...r, text: e.target.value }))} rows={2} placeholder="Type the creator's reply…" className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                    <button onClick={sendReply} disabled={reply.busy || !reply.invite || !reply.text.trim()} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">{reply.busy ? "Reading…" : "Send reply"}</button>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {PRESETS.map((p) => <button key={p.label} onClick={() => setReply((r) => ({ ...r, text: p.text }))} className="rounded-full bg-slate-100 px-3 py-1 text-xs hover:bg-slate-200">{p.label}</button>)}
                  </div>
                  {reply.result && <p className="mt-3 text-sm text-slate-700">➜ {reply.result}</p>}
                </div>
              )}

              {d.run.status !== "REJECTED" && (
                <div className="grid gap-6 md:grid-cols-2">
                  <div className="min-w-0 rounded-2xl bg-slate-900 p-5 text-slate-100 shadow-sm">
                    <h3 className="mb-2 font-semibold">Creator outreach summary</h3>
                    <p className="mb-3 text-xs text-slate-400">{d.run.status === "COMPLETE" ? "Sent to the manager ✅" : "Sent automatically once every invitation is settled."}</p>
                    <pre className="overflow-x-auto font-mono text-sm leading-6">{d.summary.join("\n")}</pre>
                  </div>
                  <div className="min-w-0 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5">
                    <h3 className="mb-3 font-semibold">Manager inbox</h3>
                    {!managerMail.length && <p className="text-sm text-slate-500">Nothing yet. Escalations and the summary land here.</p>}
                    <ul className="space-y-2">
                      {managerMail.map((m) => (
                        <li key={m.id}>
                          <details className="rounded-lg bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
                            <summary className="cursor-pointer break-words font-mono text-xs font-semibold">{m.subject} <span className="font-sans font-normal text-slate-500">→ {m.to_addr}</span></summary>
                            <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-slate-700">{m.body}</pre>
                          </details>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
