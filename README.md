# Glowleaf Creator Desk

Locks creator collaborations for Glowleaf Skincare. The brand manager uploads the campaign roster (Excel). The system emails every creator, negotiates within the approved fee, escalates out-of-brief requests to the manager, and sends one **Creator outreach summary** once every invitation is settled.

**Stack:** Next.js 16 (App Router) + Tailwind · Supabase (Postgres) · Gemini (reply classification) · Gmail over SMTP/IMAP with an app password (optional; without it, emails are logged in the app).

## How it decides

Gemini only **reads** each creator reply and labels it (`ACCEPT`, `COUNTER`, `DECLINE`, `UNCLEAR`, `OPT_OUT`, plus the fee they named and any special requests). Plain code in `src/lib/engine.ts` makes every decision:

| Situation | What happens |
|---|---|
| Upload | File is validated first. Any problem → manager is told exactly what's wrong, **nothing goes to creators**. |
| Offer | Every creator is offered their `standard_fee`. Subject starts with `[INV-xxx]`. |
| Yes (to the offer, or to a stated fee ≤ max) | `CONFIRMED` at that fee. |
| Asks for more, up to `max_fee` | Agreed → `CONFIRMED`. |
| Asks above `max_fee` | One counter at exactly `max_fee`. Still above → polite no, `DECLINED`. Never goes above max, whatever the creator says. |
| Exclusivity / ad-usage rights / other terms not in the brief | Neither agreed nor refused. `ESCALATED`, separate email to the manager: `ESCALATION [INV-xxx]`. |
| Unclear reply | One clarification. Still unclear → `DECLINED`. |
| No reply | One reminder after 40 min, then `NO_RESPONSE` 40 min later (inside the 2-hour window). |
| "Stop emailing me" | `DECLINED`, never emailed again (remembered across uploads). |
| All settled | One email, subject `Creator outreach summary`, one line per invitation: `INV-001 \| CONFIRMED \| 12000`. |

Gemini's fee is cross-checked against the numbers actually in the reply. If Gemini is down, a rule-based classifier takes over, so the app keeps running.

## Input

The Excel template (`public/Glowleaf_Input_Template.xlsx`) has two sheets:

- **Creators**: `creator_id, name, email, niche, standard_fee, max_fee`
- **Invitations**: `invite_id, creator_id, campaign, deliverables, post_deadline, manager_email`

The file is rejected (nothing sent) for: a missing sheet or column, an invitation for a creator who isn't on the list, a creator with no or invalid email, an invitation with no manager email, duplicate IDs, non-numeric fees, `max_fee < standard_fee`, bad dates, empty sheets, or a file that isn't Excel.

## API (for automated testing)

| Call | Body | Returns |
|---|---|---|
| `POST /api/upload` | multipart form, field `file` = the .xlsx | `200 {ok, run_id, invitations}` or `400 {ok:false, status:"REJECTED", errors[]}` |
| `POST /api/reply` | JSON `{"invite_id":"INV-001","message":"Yes, 12k works","run_id":"<optional>"}` | `{status, fee, action, analysis}` |
| `POST /api/tick` | JSON `{"run_id":"<optional>","advance_minutes":90}` | Checks Gmail and fires timers. `advance_minutes` fast-forwards the run's clock so reminders / no-response can be tested without waiting. |
| `GET /api/runs?id=<run_id or latest>` | | Run, invitations, every email logged, and `summary` lines |

Without `run_id`, `/api/reply` uses the newest active upload that contains that invite ID.

## Run locally

```bash
npm install
cp .env.example .env.local   # fill GEMINI_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
# create the tables: run supabase/schema.sql in the Supabase SQL editor
npm run dev
node scripts/e2e.mjs http://localhost:3000   # 31 end-to-end checks
```

### Gmail (optional)

1. Turn on 2-Step Verification for the Google account, then create an app password at https://myaccount.google.com/apppasswords.
2. Put `GMAIL_ADDRESS` and `GMAIL_APP_PASSWORD` in `.env.local` (and in Vercel's environment variables).
3. Optional: `EMAIL_REDIRECT_TO=you@yourmail.com` delivers every email to one safe inbox (useful because test creators are `@example.com`).

Emails go out over Gmail SMTP from that account. Creator replies are read from its inbox over IMAP on every tick (every minute while the dashboard is open, plus a scheduled check) and matched to an invitation by the `[INV-xxx]` subject and the reply headers.
