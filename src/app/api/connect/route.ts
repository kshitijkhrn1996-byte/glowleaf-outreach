import fs from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { handle, json, readBody } from "@/lib/http";

// Local-only helper: checks a Gmail address + app password and saves them to .env.local.
// Disabled in production so the public site can't change the connected inbox.
export const POST = handle(async (req) => {
  if (process.env.NODE_ENV === "production") return json({ ok: false, error: "Connecting Gmail is only available when running locally." }, 403);
  const b = await readBody(req);
  const user = String(b.email || "").trim();
  const pass = String(b.app_password || "").replace(/\s+/g, "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user)) return json({ ok: false, error: "Enter a valid Gmail address." }, 400);
  if (!/^[a-zA-Z]{16}$/.test(pass))
    return json({ ok: false, error: "That isn't an app password. Google app passwords are exactly 16 letters (like abcd efgh ijkl mnop). Your normal Gmail password won't work." }, 400);

  const auth = { user, pass };
  try {
    await nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth }).verify();
  } catch {
    return json({ ok: false, error: "Google rejected this address + app password for sending. Check both and try again." }, 400);
  }
  const imap = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth, logger: false });
  try {
    await imap.connect();
    await imap.logout();
  } catch {
    return json({ ok: false, error: "Sending works, but Google refused inbox access. Make sure IMAP is on in Gmail settings." }, 400);
  }

  const file = path.join(process.cwd(), ".env.local");
  let text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  for (const [k, v] of [["GMAIL_ADDRESS", user], ["GMAIL_APP_PASSWORD", pass]]) {
    const re = new RegExp(`^${k}=.*$`, "m");
    text = re.test(text) ? text.replace(re, `${k}=${v}`) : `${text.trimEnd()}\n${k}=${v}\n`;
  }
  fs.writeFileSync(file, text);
  process.env.GMAIL_ADDRESS = user;
  process.env.GMAIL_APP_PASSWORD = pass;
  return json({ ok: true, email: user });
});
