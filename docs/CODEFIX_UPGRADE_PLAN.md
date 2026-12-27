# CodeFix upgrade plan

We work through this list one step at a time, from top to bottom. Each step is tested, and goes live only when you say "commit and push". Tick a step when it's live.

**Where CodeFix stands today (27 Dec 2026)**
- Free accounts get 5 repairs a day. Hosting customers get more. Student gets 40 a day and Pro gets 150. "Unlimited" accounts (like yours) get 1000.
- Limits count **repairs** (messages), not **tokens**.
- In Admin you can turn CodeFix sales on or off and set the free and hosting daily numbers. Student and Pro prices are under Pricing.
- VS Code 0.4.6 is live on the Marketplace; 0.4.7 waits on your Desktop. Chrome 0.4.0 waits for Google's review.

---

## Step 1: CodeFix phone app on its own address (live)
- [x] Backend: one-time sign-in link to codefix.royalmancloud.com, and the API accepts the new address.
- [x] Front end: a "Get the CodeFix app" button on phones; the new address opens only CodeFix.
- [x] Tutorial updated.
- [x] Server: tunnel line added and restarted; codefix.royalmancloud.com opens CodeFix.
- [ ] Your phone: press Get the CodeFix app, then Install. I check it from the laptop.

## Step 2: "/" commands in VS Code, like Claude Code (VS Code 0.4.7, ready to upload)
Front end (VS Code extension, then the website and Chrome):
- [x] Typing **/** opens a small menu above the box. Arrow keys or a tap picks; Esc closes.
- [x] Commands:
  - `/fix`, `/teach`, `/design`: switch mode.
  - `/auto`, `/ask`: Edit automatically or Ask before edits.
  - `/new` or `/clear`: start a fresh chat.
  - `/continue`: carry on with the NEXT step.
  - `/stop`.
  - `/terminal`: read the terminal.
  - `/run <command>`.
  - `/preview`.
  - `/files`: add files.
  - `/problems`: fix every error in VS Code's Problems panel.
  - `/signout`.
  - `/memory`: what CodeFix remembers about the project.
  - `/usage`: today's use and what's left.
  - `/plan`: your plan and upgrade.
  - `/help`: what each command does.
  - `/update`: check for a new version.
- [x] Each command shows a one-line explanation in the menu, the way Claude Code does.
- [x] The "⚠ Fix it" line shows the failed command cleanly, without joined-up text like "npm run devcd …".

## Step 3: Plans and token allowances, like Claude Code (live; VS Code part is in 0.4.7)
Backend:
- [x] Count **tokens** used by every answer (in and out), stored per customer per day.
- [x] Each plan gets a token allowance as well as a repair count:
  - Free: 5 repairs and 50,000 tokens a day.
  - Free with hosting: 15 repairs and 150,000 tokens a day.
  - Student: 40 repairs and 500,000 tokens a day.
  - Pro: 150 repairs and 2,000,000 tokens a day, with the strongest AI.
  - Unlimited: no token limit.
  - Sign-up gift: 100,000 tokens once. Free, hosting and gift numbers can be changed in Admin → API services → CodeFix.
- [x] "Usage resets at …" time, like Claude Code's 5-hour or daily limit message.
- [x] When the allowance runs out: a friendly message with the reset time and an Upgrade button, never a raw error.
- [x] Bigger, stronger AI only on paid plans (when switched on); free uses the fast AI.
- [x] Sign-up gift: new accounts get a starting token bonus once (amount set in Admin).

Front end (website, VS Code, Chrome, phone app):
- [x] A usage bar: "62% of today's tokens used · resets 11:00 pm".
- [x] A warning at 80% and 100%.
- [x] `/usage` and the Plans tab show tokens, repairs and the reset time.
- [x] Upgrade to Student or Pro from inside VS Code (`/plan` and the links open the Plans page).

## Step 4: Admin control centre for CodeFix (built, tested — Admin → CodeFix)
- [x] One CodeFix page in Admin. It shows:
  - whether CodeFix is on sale;
  - the free and hosting allowances and the sign-up gift;
  - links to change allowances (API services), prices (Pricing) and the AI spending cap (AI services).
- [x] Usage dashboard:
  - repairs, tokens and people, today and this month;
  - the last 30 days;
  - which door is used (website, VS Code, Chrome, GitHub);
  - plans sold and active subscribers;
  - AI cost in dollars and naira, and income after AI cost.
- [x] Top users this month; clicking one opens their controls.
- [x] Per account:
  - see their plan and use;
  - give or take extra tokens;
  - make them Unlimited (CodeFix and Website Doctor);
  - switch CodeFix off for abuse (refused on every door).
  - Admins only, and every change is in the audit log.
- [x] Alerts when AI cost passes a limit: already there in AI services (monthly cap for CodeFix, a Telegram alert at 80% and at the cap).
- [x] Choose which AI each plan uses in Admin → CodeFix: Best (Claude first) or Free AIs only, for Free, Free with hosting, Student, Pro and Unlimited (default: Pro and Unlimited get Best).

## Step 5: Think and talk like a person (built, tested — VS Code 0.4.9)
- [x] Progress lines like Claude Code: "Read cart.php", "📋 Plan: 3 files", "✍ Writing Shop.tsx (2 of 3)".
- [x] One short question with answer buttons when the request is unclear (website and Chrome show it in the words).
- [x] Memory per project (by folder name) next to notes about you; "General:" notes apply to every project. Memory tab shows the project.
- [x] Honest wrap-up from the files themselves: "This step: 2 new files, 1 changed"; planned files not written are named and CodeFix carries on with them.

## Step 5b: Checks its own work (VS Code 0.5.0)
- [x] After each change, VS Code's errors in that file before and after: "Checked auth.ts — no new errors", or "My change added 2 errors" with Fix them / Undo my change. In Edit automatically it repairs them by itself (twice at most); the confidence line changes to "Not confirmed yet".
- [x] Undo returns the file to how it was before CodeFix's first change.
- [x] Open preview checks the port first; the AI takes ports from the project (no more localhost:3000 for an app on 8080).
- [x] Code that mentions passwords or tokens is no longer hidden as a secret (that lost brackets in auth.ts).

## Step 5c: Terminal, weekly report, search page (VS Code 0.5.1)
- [x] Errors in a command that keeps running (npm run dev on a TransformError, a port in use) show "⚠ Fix it" at once; after CodeFix's own ▶ Run in Edit automatically it reads and fixes them itself (once per run); a "listening"/"ready" line clears it.
- [x] Weekly CodeFix report to the team every Monday from 8 am Lagos (email and Telegram): repairs, tokens, people and new people, doors, plans sold, AI cost against income, top users (emails shortened).
- [x] /codefix page for search: new title and description, VS Code features, 8 questions people ask, FAQ and SoftwareApplication data for Google and AI assistants; added to the sitemap.

## Step 5d: Pictures, Figma/XD files, tests with real people (VS Code 0.5.2)
- [x] Pictures: up to 3 a message (paste, drop, or + → Add a picture), made smaller first (1568 px JPEG); Claude and Gemini see them, Groq is skipped; sent once, not again with every later message.
- [x] Figma / Adobe XD: Design can write the design as an SVG with named layers that Figma, XD, Illustrator and Canva open editable (button after a design, /figma in VS Code, "Download for Figma / XD" on the website).
- [x] Test with people (website, Account → CodeFix): tasks and an optional 5-second test on a screenshot, a share link (WhatsApp), a no-account tester page at /codefix/test/<code> (timed tasks, did it / couldn't, ease 1–5, comments), results per task, and an AI summary (what worked, problems by severity, fix first).
- [ ] Chrome: pictures in the Chrome extension after Google approves the current review.

## Step 6: Releases
- [ ] VS Code: package each new version; you upload it, and Update now reaches everyone.
- [ ] Chrome: upload 0.4.0 (or newer) after Google approves the current review.
- [ ] Optional later: Play Store app.

## Waiting on you
- Upload `royalman-codefix-0.5.2.vsix` from the Desktop to the VS Code Marketplace.
- Install CodeFix on the phone after Step 1 is live.
