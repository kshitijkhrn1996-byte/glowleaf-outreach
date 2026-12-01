"use client";

import Link from "next/link";
import { useState } from "react";

export default function Connect() {
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [state, setState] = useState<{ busy?: boolean; ok?: boolean; msg?: string }>({});

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState({ busy: true });
    const r = await fetch("/api/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, app_password: pw }) })
      .then((x) => x.json()).catch(() => ({ ok: false, error: "Request failed." }));
    setPw("");
    setState(r.ok ? { ok: true, msg: `Connected ${r.email}. Outreach will now be sent from this inbox.` } : { ok: false, msg: r.error });
  }

  return (
    <main className="mx-auto w-full max-w-lg px-4 py-12">
      <Link href="/" className="text-sm text-emerald-700 underline">← Back to Creator Desk</Link>
      <h1 className="mt-4 text-3xl font-bold">Connect Gmail ✉️</h1>
      <p className="mt-2 text-slate-600">Outreach is sent from this Gmail account, and creator replies are read from its inbox.</p>

      <ol className="mt-6 space-y-2 rounded-2xl bg-white p-5 text-sm shadow-sm ring-1 ring-black/5">
        <li>1. Open <a className="font-medium text-emerald-700 underline" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">myaccount.google.com/apppasswords</a> and sign in.</li>
        <li>2. If asked, turn on 2-Step Verification first.</li>
        <li>3. Name it <b>Glowleaf</b>, click <b>Create</b>, and copy the 16-letter code.</li>
        <li className="text-slate-500">Your normal Gmail password will not work; Google only allows app passwords here.</li>
      </ol>

      <form onSubmit={submit} className="mt-6 space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5">
        <label className="block text-sm font-medium">Gmail address
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" placeholder="you@gmail.com" />
        </label>
        <label className="block text-sm font-medium">App password (16 letters)
          <input type="password" required value={pw} onChange={(e) => setPw(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono" placeholder="abcd efgh ijkl mnop" autoComplete="off" />
        </label>
        <button disabled={state.busy} className="w-full rounded-lg bg-emerald-600 py-2.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">{state.busy ? "Checking with Google…" : "Connect"}</button>
        {state.msg && <p className={`rounded-lg p-3 text-sm ${state.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"}`}>{state.ok ? "✅ " : "⚠️ "}{state.msg}</p>}
      </form>
    </main>
  );
}
