// Email transport. With Gmail OAuth env vars set, mail really goes out through the Gmail API
// and creator replies are read back from the same threads. Without them, every email is only
// logged in the app (simulation mode), and replies come in through /api/reply.

export const gmailEnabled = () =>
  !!(process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET && process.env.GMAIL_REFRESH_TOKEN);

let token: { value: string; exp: number } | null = null;

async function accessToken(): Promise<string> {
  if (token && token.exp > Date.now() + 60_000) return token.value;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID!,
      client_secret: process.env.GMAIL_CLIENT_SECRET!,
      refresh_token: process.env.GMAIL_REFRESH_TOKEN!,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) throw new Error(`Gmail token refresh failed: ${res.status}`);
  const j = await res.json();
  token = { value: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return token.value;
}

async function gmail(path: string, init?: RequestInit) {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (!res.ok) throw new Error(`Gmail ${path} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const b64url = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const encodeSubject = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`);

export type SendResult = { delivered: boolean; gmailId?: string; threadId?: string; error?: string; deliveredTo?: string };

/**
 * Sends one email. EMAIL_REDIRECT_TO (optional) sends every message to one safe inbox instead of
 * the real recipient, which is useful for demos with example.com addresses.
 */
export async function sendEmail(msg: { to: string; subject: string; body: string; threadId?: string | null }): Promise<SendResult> {
  if (!gmailEnabled()) return { delivered: false };
  const redirect = process.env.EMAIL_REDIRECT_TO;
  const to = redirect || msg.to;
  const body = redirect ? `[Demo redirect: originally to ${msg.to}]\n\n${msg.body}` : msg.body;
  const from = process.env.GMAIL_FROM_NAME ? `${process.env.GMAIL_FROM_NAME} <${process.env.GMAIL_ADDRESS || "me"}>` : undefined;
  const raw = [
    ...(from && process.env.GMAIL_ADDRESS ? [`From: ${from}`] : []),
    `To: ${to}`,
    `Subject: ${encodeSubject(msg.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
    "",
    body,
  ].join("\r\n");
  try {
    const j = await gmail("messages/send", {
      method: "POST",
      body: JSON.stringify({ raw: b64url(raw), ...(msg.threadId ? { threadId: msg.threadId } : {}) }),
    });
    return { delivered: true, gmailId: j.id, threadId: j.threadId, deliveredTo: to };
  } catch (e) {
    return { delivered: false, error: e instanceof Error ? e.message : String(e) };
  }
}

type GmailPart = { mimeType?: string; body?: { data?: string }; parts?: GmailPart[] };

function plainText(part: GmailPart): string {
  if (part.mimeType === "text/plain" && part.body?.data) return Buffer.from(part.body.data, "base64").toString("utf8");
  for (const p of part.parts || []) {
    const t = plainText(p);
    if (t) return t;
  }
  if (part.mimeType === "text/html" && part.body?.data)
    return Buffer.from(part.body.data, "base64").toString("utf8").replace(/<[^>]+>/g, " ");
  return "";
}

/** Drops quoted history so only the creator's new words are analysed. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  for (const l of lines) {
    if (/^On .+wrote:\s*$/.test(l.trim()) || /^-{2,}\s*Original Message/i.test(l.trim()) || /^From: /.test(l)) break;
    if (l.trim().startsWith(">")) continue;
    out.push(l);
  }
  return out.join("\n").trim();
}

/** New messages in a Gmail thread whose ids are not in `known` (ids we sent or already processed). */
export async function newThreadMessages(threadId: string, known: Set<string>) {
  const j = await gmail(`threads/${threadId}?format=full`);
  const msgs: { id: string; from: string; body: string }[] = [];
  for (const m of j.messages || []) {
    if (known.has(m.id)) continue;
    if ((m.labelIds || []).includes("SENT") && !(m.labelIds || []).includes("INBOX")) continue;
    const from = (m.payload?.headers || []).find((h: { name: string }) => h.name.toLowerCase() === "from")?.value || "";
    msgs.push({ id: m.id, from, body: stripQuoted(plainText(m.payload || {})) });
  }
  return msgs;
}
