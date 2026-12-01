// One-time Gmail OAuth: node scripts/gmail-auth.mjs
// Needs GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env.local (a "Desktop app" OAuth client in
// Google Cloud with the Gmail API enabled). Opens a consent URL, catches the redirect on
// localhost:5301 and writes GMAIL_REFRESH_TOKEN into .env.local. The token is never printed.
import fs from "node:fs";
import http from "node:http";

const ENV = new URL("../.env.local", import.meta.url);
const env = Object.fromEntries(
  fs.readFileSync(ENV, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const { GMAIL_CLIENT_ID: id, GMAIL_CLIENT_SECRET: secret } = env;
if (!id || !secret) {
  console.error("Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env.local first.");
  process.exit(1);
}
const REDIRECT = "http://localhost:5301/callback";
const SCOPES = ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly"];
const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
  client_id: id, redirect_uri: REDIRECT, response_type: "code", access_type: "offline", prompt: "consent", scope: SCOPES.join(" "),
})}`;

const server = http.createServer(async (req, res) => {
  const code = new URL(req.url, REDIRECT).searchParams.get("code");
  if (!code) { res.end("No code in the redirect."); return; }
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: REDIRECT, grant_type: "authorization_code" }),
  });
  const j = await r.json();
  if (!j.refresh_token) {
    res.end("Google did not return a refresh token. Check the terminal.");
    console.error("Token exchange failed:", j.error, j.error_description);
  } else {
    const text = fs.readFileSync(ENV, "utf8");
    const next = /^GMAIL_REFRESH_TOKEN=.*$/m.test(text)
      ? text.replace(/^GMAIL_REFRESH_TOKEN=.*$/m, `GMAIL_REFRESH_TOKEN=${j.refresh_token}`)
      : `${text.trimEnd()}\nGMAIL_REFRESH_TOKEN=${j.refresh_token}\n`;
    fs.writeFileSync(ENV, next);
    res.end("Done. GMAIL_REFRESH_TOKEN was saved to .env.local. You can close this tab.");
    console.log("Saved GMAIL_REFRESH_TOKEN to .env.local.");
  }
  server.close();
});
server.listen(5301, () => console.log(`Open this URL, sign in with the Gmail account that should send outreach, and allow access:\n\n${url}\n`));
