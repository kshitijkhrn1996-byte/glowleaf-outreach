// Email transport over Gmail with an app password: SMTP to send, IMAP to read creator replies.
// Without GMAIL_ADDRESS + GMAIL_APP_PASSWORD, emails are only logged in the app (simulation mode)
// and replies come in through /api/reply.
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

export const gmailEnabled = () => !!(process.env.GMAIL_ADDRESS && process.env.GMAIL_APP_PASSWORD);

const auth = () => ({ user: process.env.GMAIL_ADDRESS!, pass: process.env.GMAIL_APP_PASSWORD!.replace(/\s+/g, "") });

export type SendResult = { delivered: boolean; messageId?: string; error?: string };

// One pooled SMTP connection set per server instance, instead of a new login for every email.
let pool: { key: string; t: ReturnType<typeof nodemailer.createTransport> } | null = null;
function transporter() {
  const key = `${process.env.GMAIL_ADDRESS}:${process.env.GMAIL_APP_PASSWORD}`;
  if (!pool || pool.key !== key) {
    pool?.t.close();
    pool = { key, t: nodemailer.createTransport({ pool: true, maxConnections: 3, host: "smtp.gmail.com", port: 465, secure: true, auth: auth() }) };
  }
  return pool.t;
}

/**
 * Sends one email. `inReplyTo` / `references` keep follow-ups in the same conversation.
 * EMAIL_REDIRECT_TO (optional) delivers every message to one inbox instead of the real recipient.
 */
export async function sendEmail(msg: { to: string; subject: string; body: string; inReplyTo?: string | null; references?: string[] }): Promise<SendResult> {
  if (!gmailEnabled()) return { delivered: false };
  const redirect = process.env.EMAIL_REDIRECT_TO;
  // Reserved test domains (RFC 2606) can't receive mail: log only, don't bounce or burn the daily quota.
  if (!redirect && /@(example\.(com|org|net)|[^@]+\.(example|test|invalid|localhost))$/i.test(msg.to.trim()))
    return { delivered: false };
  try {
    const info = await transporter().sendMail({
      from: { name: process.env.GMAIL_FROM_NAME || "Glowleaf Partnerships", address: process.env.GMAIL_ADDRESS! },
      to: redirect || msg.to,
      subject: msg.subject,
      text: redirect ? `[Demo redirect: originally to ${msg.to}]\n\n${msg.body}` : msg.body,
      ...(msg.inReplyTo ? { inReplyTo: msg.inReplyTo, references: msg.references?.length ? msg.references : [msg.inReplyTo] } : {}),
    });
    return { delivered: true, messageId: info.messageId };
  } catch (e) {
    return { delivered: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Drops quoted history so only the creator's new words are analysed. */
export function stripQuoted(text: string): string {
  let t = text.replace(/\r/g, "");
  // Gmail's "On <date> <name> <email> wrote:" header is often wrapped over two or three lines.
  const cut = t.search(/^\s*On [^\n]*(?:\n[^\n]*){0,3}?wrote:\s*$/m);
  if (cut >= 0) t = t.slice(0, cut);
  const out: string[] = [];
  for (const l of t.split("\n")) {
    if (/^-{2,}\s*Original Message/i.test(l.trim()) || /^From: /.test(l)) break;
    if (l.trim().startsWith(">")) continue;
    out.push(l);
  }
  return out.join("\n").trim();
}

export type ReplyWatch = { invite_id: string; creatorEmail: string; ourIds: string[]; since: Date };
export type FoundReply = { invite_id: string; messageId: string; from: string; body: string; date: Date };

/**
 * Finds new creator replies in the Gmail inbox. A message counts as a reply to an invitation when its
 * subject carries the invite ID and it either answers one of our emails (In-Reply-To / References)
 * or comes from that creator's address. Messages whose Message-ID is in `known` are skipped.
 */
export async function fetchReplies(watches: ReplyWatch[], known: Set<string>): Promise<FoundReply[]> {
  if (!gmailEnabled() || !watches.length) return [];
  const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: auth(), logger: false });
  const found: FoundReply[] = [];
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      for (const w of watches) {
        const days = Math.max(1, Math.ceil((Date.now() - w.since.getTime()) / 86_400_000) + 1);
        const uids = await client.search({ gmraw: `subject:"${w.invite_id}" newer_than:${days}d` }, { uid: true });
        if (!uids || !uids.length) continue;
        const ours = new Set(w.ourIds);
        for (const m of await client.fetchAll(uids, { source: true, internalDate: true }, { uid: true })) {
          if (!m.source) continue;
          const p = await simpleParser(m.source);
          const id = p.messageId || `uid-${m.uid}`;
          if (known.has(id) || ours.has(id)) continue;
          const date = p.date || (m.internalDate instanceof Date ? m.internalDate : new Date());
          if (date < w.since) continue;
          const refs = [p.inReplyTo, ...(Array.isArray(p.references) ? p.references : p.references ? [p.references] : [])].filter(Boolean) as string[];
          const from = p.from?.value?.[0]?.address?.toLowerCase() || "";
          const answersUs = refs.some((r) => ours.has(r));
          if (!answersUs) {
            // A reply to one of our other emails (another invitation or upload) is not for this one.
            if (refs.some((r) => known.has(r))) continue;
            // Otherwise accept only mail from the creator's own address, never our own outgoing copies.
            if (from !== w.creatorEmail.toLowerCase() || from === process.env.GMAIL_ADDRESS?.toLowerCase()) continue;
          }
          const body = stripQuoted(p.text || "");
          if (body) found.push({ invite_id: w.invite_id, messageId: id, from, body, date });
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => undefined);
  }
  return found.sort((a, b) => a.date.getTime() - b.date.getTime());
}
