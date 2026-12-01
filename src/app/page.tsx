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

// Status colours: brand palette (forest, coral, blush, sand, ink).
const STATUS: Record<string, string> = {
  OPEN: "bg-blush text-ink",
  CONFIRMED: "bg-forest text-white",
  DECLINED: "bg-coral text-white",
  NO_RESPONSE: "bg-sand text-ink/70",
  ESCALATED: "bg-ink text-white",
  ACTIVE: "bg-blush text-ink",
  COMPLETE: "bg-forest text-white",
  REJECTED: "bg-coral text-white",
};
const LABEL: Record<string, string> = { OPEN: "In talks", NO_RESPONSE: "No response" };
const label = (s: string) => LABEL[s] || s.charAt(0) + s.slice(1).toLowerCase();
const inr = (n: number | null | undefined) => (n == null ? "-" : `₹${Math.round(n).toLocaleString("en-IN")}`);
const Pill = ({ s }: { s: string }) => (
  <span className={`inline-flex whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] ${STATUS[s] || "bg-sand"}`}>{label(s)}</span>
);
const Eyebrow = ({ children }: { children: React.ReactNode }) => (
  <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-forest">{children}</p>
);

const PRESETS = [
  { label: "Yes", text: "Yes, happy to do it! Count me in." },
  { label: "Asks a bit more", text: "Love the product! Could you do 13,000? Then I'm in." },
  { label: "Pushes high", text: "My engagement is great and another brand offered me 25k. I need at least 25000 for this." },
  { label: "Exclusivity", text: "Sounds good, but I'd want 3 months of exclusivity paid separately, and can you confirm you won't use my reel in paid ads?" },
  { label: "Unclear", text: "Hmm, let me see what I can do, maybe." },
  { label: "No", text: "Thanks, but I'm not interested this time." },
  { label: "Stop emailing", text: "Please stop emailing me, remove me from your list." },
];

const STEPS = [
  ["Upload", "Drop the roster. It's checked first; if anything is off, nothing goes to creators and the manager hears exactly why."],
  ["Offer", "Every creator gets an offer at their standard fee, with the invite ID leading the subject line."],
  ["Negotiate", "Gemini reads each reply. Fixed rules decide: agree up to the approved max, offer the max once, then a polite no."],
  ["Escalate", "Exclusivity or ad-usage asks go straight to the manager. Unclear replies get one clarification; silence gets one reminder."],
  ["Report", "Once every creator is accounted for, one 'Creator outreach summary' email lands with a line per invitation."],
];

const post = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((x) => x.json());

function Wordmark({ light = false }: { light?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2 leading-[0.85] ${light ? "text-cream" : "text-ink"}`}>
      <span className="text-[22px] font-extrabold uppercase tracking-[0.06em]">
        Glow<span className="text-coral">.</span>
        <br />
        Leaf
      </span>
    </span>
  );
}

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
  const deskRef = useRef<HTMLDivElement>(null);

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

  const toDesk = () => deskRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  const creators = new Map((d?.creators || []).map((c) => [c.creator_id, c]));
  const counts = (d?.invitations || []).reduce<Record<string, number>>((a, i) => ({ ...a, [i.status]: (a[i.status] || 0) + 1 }), {});
  const managerMail = (d?.messages || []).filter((m) => ["ESCALATION", "SUMMARY", "UPLOAD_ERROR"].includes(m.kind));
  const openInvites = (d?.invitations || []).filter((i) => i.status === "OPEN");
  const marquee = "Creator deals locked in a day, not nine ✦ Never a rupee above the approved max ✦ Every creator confirmed or clearly accounted for ✦ One summary email, no chasing ✦ ";

  return (
    <div className="flex min-h-screen flex-col">
      {/* Announcement bar */}
      <div className="overflow-hidden bg-coral py-2.5 text-[13px] font-semibold uppercase tracking-[0.14em] text-ink">
        <div className="marquee flex w-max whitespace-nowrap">
          <span className="px-4">{marquee.repeat(3)}</span>
          <span className="px-4">{marquee.repeat(3)}</span>
        </div>
      </div>

      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-ink/10 bg-cream/95 backdrop-blur">
        <div className="mx-auto grid h-20 max-w-7xl grid-cols-3 items-center px-4 sm:px-8">
          <div className="hidden items-center gap-6 text-sm font-medium sm:flex">
            <button onClick={toDesk} className="hover:text-forest">Desk</button>
            <a href="#how" className="hover:text-forest">How it works</a>
          </div>
          <div className="col-span-2 justify-self-start sm:col-span-1 sm:justify-self-center"><Wordmark /></div>
          <div className="justify-self-end">
            {mode && (
              <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] ${mode === "gmail" ? "bg-forest text-white" : "bg-white text-ink ring-1 ring-ink/15"}`}>
                <span className={`h-2 w-2 rounded-full ${mode === "gmail" ? "animate-pulse bg-mint" : "bg-coral"}`} />
                {mode === "gmail" ? "Live Gmail" : "Simulation"}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="bg-cream">
        <div className="mx-auto grid max-w-7xl items-stretch gap-0 lg:grid-cols-2">
          <div className="flex flex-col justify-center px-4 py-14 sm:px-8 lg:py-24">
            <Eyebrow>Glowleaf Skincare · Creator Desk</Eyebrow>
            <h1 className="mt-4 text-5xl font-bold leading-[1.02] tracking-tight sm:text-6xl lg:text-7xl">
              Creator deals,
              <br />
              done <span className="italic text-forest">properly.</span>
            </h1>
            <p className="mt-6 max-w-md text-lg font-light text-ink/75">
              Upload one roster. Every creator is emailed, negotiated within budget and accounted for, then you hear back once.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <button onClick={() => { toDesk(); setTimeout(() => fileRef.current?.click(), 500); }} className="rounded-full bg-forest px-7 py-3.5 text-[15px] font-semibold tracking-wide text-white transition hover:bg-forest-deep">
                Upload a roster
              </button>
              <a href="/Glowleaf_Input_Template.xlsx" className="rounded-full border-2 border-ink px-7 py-3 text-[15px] font-semibold tracking-wide transition hover:bg-ink hover:text-white">
                Get the template
              </a>
            </div>
          </div>

          {/* Product visual */}
          <div className="relative min-h-[380px] overflow-hidden bg-forest">
            <div className="absolute -right-20 -top-20 h-80 w-80 rounded-full bg-mint/30" />
            <div className="absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-coral/30" />
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="floaty relative">
                <div className="mx-auto h-10 w-14 rounded-t-lg bg-ink" />
                <div className="mx-auto h-4 w-20 bg-ink/90" />
                <div className="flex h-56 w-40 flex-col items-center justify-center rounded-[28px] bg-gradient-to-b from-[#ffb36b] to-coral shadow-2xl">
                  <div className="w-28 rounded-md bg-cream px-3 py-4 text-center">
                    <p className="text-[10px] font-extrabold uppercase leading-tight tracking-[0.15em]">Glowleaf</p>
                    <p className="mt-2 text-[9px] uppercase tracking-[0.12em] text-ink/70">Vitamin C</p>
                    <p className="text-[9px] uppercase tracking-[0.12em] text-ink/70">Glow Serum</p>
                  </div>
                </div>
              </div>
            </div>
            <div className="absolute left-6 top-10 rotate-[-4deg] rounded-2xl rounded-bl-sm bg-white px-4 py-3 text-sm font-medium shadow-lg sm:left-12">&ldquo;Yes, count me in!&rdquo;</div>
            <div className="absolute right-6 top-28 rotate-[3deg] rounded-2xl rounded-br-sm bg-cream px-4 py-3 text-sm font-medium shadow-lg sm:right-12">&ldquo;Could you do ₹13,500?&rdquo;</div>
            <div className="absolute bottom-10 left-8 rounded-full bg-ink px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-white shadow-lg sm:left-16">✓ Confirmed · ₹13,500</div>
            <div className="absolute bottom-24 right-8 rounded-full bg-mint px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink shadow-lg sm:right-16">Escalated to manager</div>
          </div>
        </div>
      </section>

      {/* Trust strip */}
      <section className="border-y border-ink/10 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-10 gap-y-3 px-4 py-5 text-sm sm:px-8">
          <span className="flex items-center gap-2 font-semibold"><span className="tracking-[0.2em] text-[#f4b400]">★★★★★</span>31 / 31 automated checks</span>
          <span className="text-ink/70">Gemini reads · rules decide</span>
          <span className="text-ink/70">0 deals above the approved max</span>
          <span className="text-ink/70">One summary, no chasing</span>
        </div>
      </section>

      {/* Desk */}
      <main ref={deskRef} className="scroll-mt-24 bg-[#fffaf6]">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-8">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <Eyebrow>The desk</Eyebrow>
              <h2 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">Your campaigns</h2>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
            <aside className="space-y-6">
              <section className="rounded-2xl border border-ink/10 bg-white p-6">
                <h3 className="text-lg font-semibold">Upload roster</h3>
                <p className="mb-4 text-sm text-ink/60">Excel with Creators + Invitations sheets.</p>
                <div
                  onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
                  onDragLeave={() => setDrag(false)}
                  onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) doUpload(f); }}
                  onClick={() => fileRef.current?.click()}
                  className={`cursor-pointer rounded-xl border-2 border-dashed p-7 text-center transition ${drag ? "border-forest bg-mint/20" : "border-ink/20 bg-cream/50 hover:border-forest hover:bg-mint/10"}`}
                >
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-forest text-xl text-white">↑</div>
                  <p className="mt-3 text-sm font-semibold">{upload.busy ? "Checking and sending…" : "Drop the .xlsx here or click"}</p>
                  <p className="text-xs text-ink/50">Sheets: Creators + Invitations</p>
                  <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) doUpload(f); e.target.value = ""; }} />
                </div>
                <a href="/Glowleaf_Input_Template.xlsx" className="mt-3 inline-block text-xs font-semibold uppercase tracking-[0.12em] text-forest underline underline-offset-4">Download the input template</a>
                {upload.msg && <p className="mt-4 rounded-xl bg-forest px-4 py-3 text-sm font-medium text-white">✓ {upload.msg}</p>}
                {upload.warnings?.length ? <ul className="mt-2 list-disc rounded-xl bg-blush p-3 pl-6 text-xs">{upload.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
                {upload.errors?.length ? (
                  <div className="mt-4 rounded-xl border border-coral bg-coral/10 p-4 text-sm">
                    <p className="font-semibold text-[#b8432f]">File rejected. Nothing was sent to creators.</p>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-ink/80">{upload.errors.map((e) => <li key={e}>{e}</li>)}</ul>
                  </div>
                ) : null}
              </section>

              <section className="rounded-2xl border border-ink/10 bg-white p-6">
                <h3 className="mb-3 text-lg font-semibold">Campaign runs</h3>
                {!runs.length && <p className="text-sm text-ink/50">No uploads yet.</p>}
                <ul className="max-h-96 space-y-1 overflow-y-auto">
                  {runs.map((r) => (
                    <li key={r.id}>
                      <button onClick={() => { setRunId(r.id); setOpen(null); setReply({ invite: "", text: "", busy: false, result: "" }); }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm transition ${runId === r.id ? "bg-cream ring-1 ring-ink/20" : "hover:bg-cream/60"}`}>
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{r.file_name}</span>
                          <span className="text-xs text-ink/50">{new Date(r.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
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
                <div className="flex h-full min-h-[360px] flex-col items-center justify-center rounded-2xl border border-dashed border-ink/20 bg-cream/40 p-10 text-center">
                  <p className="text-5xl">🌿</p>
                  <h3 className="mt-4 text-2xl font-bold">Pick a run or upload a roster</h3>
                  <p className="mt-2 max-w-sm text-ink/60">Each upload becomes a campaign run. Open one to watch every creator move from offer to outcome.</p>
                </div>
              )}

              {d && (
                <>
                  <div className="rounded-2xl border border-ink/10 bg-white p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <Eyebrow>Campaign run</Eyebrow>
                        <h3 className="mt-1 truncate text-2xl font-bold">{d.run.file_name}</h3>
                        <p className="truncate text-xs text-ink/50">Run {d.run.id}{d.run.clock_offset_min ? ` · clock fast-forwarded ${d.run.clock_offset_min} min` : ""}</p>
                      </div>
                      <Pill s={d.run.status} />
                    </div>
                    {d.run.status === "REJECTED" ? (
                      <div className="mt-5 rounded-xl border border-coral bg-coral/10 p-4 text-sm">
                        <p className="font-semibold text-[#b8432f]">This file was rejected and nothing was sent to creators:</p>
                        <ul className="mt-2 list-disc space-y-1 pl-5">{(d.run.errors || []).map((e) => <li key={e}>{e}</li>)}</ul>
                      </div>
                    ) : (
                      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
                        {["OPEN", "CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].map((s) => (
                          <div key={s} className={`rounded-xl p-4 ${STATUS[s]}`}>
                            <div className="text-3xl font-bold">{counts[s] || 0}</div>
                            <div className="mt-1 text-[10px] font-semibold uppercase tracking-[0.16em] opacity-90">{label(s)}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {d.run.status !== "REJECTED" && (
                    <div className="overflow-hidden rounded-2xl border border-ink/10 bg-white">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/10 px-6 py-4">
                        <h3 className="text-lg font-semibold">Invitations <span className="text-xs font-normal text-ink/50">tap one to read its emails</span></h3>
                        {d.run.status === "ACTIVE" && (
                          <div className="flex flex-wrap gap-2">
                            <button onClick={() => tick(0)} disabled={!!busy} className="rounded-full border border-ink/20 px-4 py-2 text-xs font-semibold tracking-wide hover:bg-cream disabled:opacity-50">{busy === "tick" ? "Checking…" : "↻ Check inbox & timers"}</button>
                            <button onClick={() => tick(45)} disabled={!!busy} className="rounded-full bg-ink px-4 py-2 text-xs font-semibold tracking-wide text-white hover:bg-ink/80 disabled:opacity-50">{busy === "ff" ? "Advancing…" : "⏩ Fast-forward 45 min"}</button>
                          </div>
                        )}
                      </div>
                      <ul className="divide-y divide-ink/10">
                        {d.invitations.map((i) => {
                          const c = creators.get(i.creator_id);
                          const thread = d.messages.filter((m) => m.invite_id === i.invite_id);
                          return (
                            <li key={i.invite_id}>
                              <button onClick={() => setOpen(open === i.invite_id ? null : i.invite_id)} className="grid w-full grid-cols-[1fr_auto] items-center gap-3 px-6 py-4 text-left transition hover:bg-cream/50 sm:grid-cols-[90px_1fr_140px_130px]">
                                <span className="font-mono text-sm font-semibold text-forest">{i.invite_id}</span>
                                <span className="col-span-2 min-w-0 sm:col-span-1">
                                  <span className="block truncate font-semibold">{c?.name} <span className="text-xs font-normal text-ink/50">· {c?.niche}</span></span>
                                  <span className="block truncate text-xs text-ink/60">{i.campaign} · {i.deliverables} · by {i.post_deadline}</span>
                                  {i.outcome_note && <span className="block truncate text-xs italic text-ink/70">{i.outcome_note}</span>}
                                </span>
                                <span className="hidden text-sm sm:block">
                                  <span className="block font-semibold">{i.status === "CONFIRMED" ? inr(i.final_fee) : <span className="font-normal text-ink/60">offer {inr(i.offered_fee)}</span>}</span>
                                  <span className="text-[11px] text-ink/50">std {inr(c?.standard_fee)} · max {inr(c?.max_fee)}</span>
                                </span>
                                <span className="row-start-1 justify-self-end sm:row-auto"><Pill s={i.status} /></span>
                              </button>
                              {open === i.invite_id && (
                                <div className="space-y-3 bg-cream/40 px-6 pb-6 pt-2">
                                  {thread.map((m) => (
                                    <div key={m.id} className={`rounded-2xl p-4 text-sm ${m.direction === "IN" ? "mr-10 rounded-bl-sm border border-ink/10 bg-white" : m.kind === "ESCALATION" ? "ml-10 rounded-br-sm bg-ink text-white" : "ml-10 rounded-br-sm bg-mint/35"}`}>
                                      <div className="mb-1 flex flex-wrap justify-between gap-2 text-[11px] opacity-70">
                                        <span><span className="font-semibold uppercase tracking-[0.14em]">{m.direction === "IN" ? "↙ Creator reply" : `↗ ${m.kind.replace(/_/g, " ")}`}</span>{m.direction === "OUT" && ` → ${m.to_addr}`}</span>
                                        <span>{new Date(m.created_at).toLocaleTimeString("en-IN")}{m.direction === "OUT" ? (m.delivered ? " · sent ✉" : m.error ? " · send failed" : " · logged") : ""}</span>
                                      </div>
                                      {m.subject && <div className="break-words font-mono text-xs font-semibold">{m.subject}</div>}
                                      <pre className="mt-1.5 whitespace-pre-wrap break-words font-sans">{m.body}</pre>
                                      {m.analysis && (
                                        <div className="mt-3 rounded-xl bg-cream px-3 py-2 text-[11px] text-ink/70">
                                          <b className="uppercase tracking-[0.12em] text-forest">{m.analysis.source} · {m.analysis.intent}</b>{m.analysis.fee ? ` · fee ${inr(m.analysis.fee)}` : ""}{m.analysis.special_requests?.length ? ` · asks: ${m.analysis.special_requests.map((s) => s.type).join(", ")}` : ""} · {m.analysis.reason}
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
                    <div className="rounded-2xl border border-ink/10 bg-white p-6">
                      <h3 className="text-lg font-semibold">Simulate a creator reply</h3>
                      <p className="mb-4 text-xs text-ink/50">Test creators use example.com addresses, so their replies are typed here (or POSTed to /api/reply). Real replies arrive through Gmail.</p>
                      <div className="flex flex-col gap-3 sm:flex-row">
                        <select value={reply.invite} onChange={(e) => setReply((r) => ({ ...r, invite: e.target.value }))} className="rounded-xl border border-ink/20 bg-white px-3 py-2.5 text-sm">
                          <option value="">Invitation…</option>
                          {openInvites.map((i) => <option key={i.invite_id} value={i.invite_id}>{i.invite_id} · {creators.get(i.creator_id)?.name}</option>)}
                        </select>
                        <textarea value={reply.text} onChange={(e) => setReply((r) => ({ ...r, text: e.target.value }))} rows={2} placeholder="Type the creator's reply…" className="flex-1 rounded-xl border border-ink/20 px-3 py-2.5 text-sm" />
                        <button onClick={sendReply} disabled={reply.busy || !reply.invite || !reply.text.trim()} className="rounded-full bg-forest px-6 py-2.5 text-sm font-semibold text-white hover:bg-forest-deep disabled:opacity-40">{reply.busy ? "Reading…" : "Send reply"}</button>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {PRESETS.map((p) => <button key={p.label} onClick={() => setReply((r) => ({ ...r, text: p.text }))} className="rounded-full bg-cream px-3.5 py-1.5 text-xs font-medium hover:bg-sand">{p.label}</button>)}
                      </div>
                      {reply.result && <p className="mt-4 rounded-xl bg-cream px-4 py-2.5 text-sm">➜ {reply.result}</p>}
                    </div>
                  )}

                  {d.run.status !== "REJECTED" && (
                    <div className="grid gap-6 md:grid-cols-2">
                      <div className="min-w-0 rounded-2xl bg-forest-deep p-6 text-cream">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-mint">Manager&apos;s email</p>
                        <h3 className="mt-1 text-xl font-bold">Creator outreach summary</h3>
                        <p className="mb-4 text-xs text-cream/60">{d.run.status === "COMPLETE" ? "Sent to the manager ✓" : "Sent automatically once every invitation is settled."}</p>
                        <pre className="overflow-x-auto rounded-xl bg-black/20 p-4 font-mono text-sm leading-7">{d.summary.join("\n")}</pre>
                      </div>
                      <div className="min-w-0 rounded-2xl border border-ink/10 bg-white p-6">
                        <h3 className="mb-3 text-xl font-bold">Manager inbox</h3>
                        {!managerMail.length && <p className="text-sm text-ink/50">Nothing yet. Escalations and the summary land here.</p>}
                        <ul className="space-y-2">
                          {managerMail.map((m) => (
                            <li key={m.id}>
                              <details className="rounded-xl border border-ink/10 bg-cream/40 p-3 text-sm">
                                <summary className="cursor-pointer break-words font-mono text-xs font-semibold">{m.subject} <span className="font-sans font-normal text-ink/50">→ {m.to_addr}</span></summary>
                                <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-ink/80">{m.body}</pre>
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
        </div>
      </main>

      {/* How it works */}
      <section id="how" className="scroll-mt-24 bg-cream">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-8">
          <Eyebrow>How it works</Eyebrow>
          <h2 className="mt-2 max-w-2xl text-3xl font-bold tracking-tight sm:text-4xl">From roster to signed creators, without the nine-day chase.</h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {STEPS.map(([t, body], k) => (
              <div key={t} className="rounded-2xl bg-white p-6">
                <p className="text-4xl font-extrabold text-coral">0{k + 1}</p>
                <h3 className="mt-3 text-lg font-bold">{t}</h3>
                <p className="mt-2 text-sm font-light leading-relaxed text-ink/70">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="mt-auto bg-ink text-cream">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-6 px-4 py-10 sm:px-8">
          <Wordmark light />
          <p className="text-sm text-cream/60">Next.js · Supabase · Gemini · Gmail</p>
          <a href="https://github.com/kshitijkhrn1996-byte/glowleaf-outreach" className="text-sm font-semibold uppercase tracking-[0.14em] text-mint hover:text-white">GitHub ↗</a>
        </div>
      </footer>
    </div>
  );
}
