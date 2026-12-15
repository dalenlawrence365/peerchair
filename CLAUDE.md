# PeerChair

Dalen Lawrence's operating tool for running CFO Circle Los Angeles: people/CRM, pipeline, events, outreach, LinkedIn automation, and CFO prospect research.

- **Stack:** Next.js 14 (App Router, plain JavaScript) on Vercel. Data in Supabase (project `adpswryhivecvtdgouwn`). Pages in `src/app/*`, API routes in `src/app/api/*`, shared logic in `src/lib/*`.
- **Run locally:** `npm install`, then `npm run dev`. `npm run build` is the only check; there is no test suite.
- **Deploys:** every push to a branch gets a Vercel preview; merging to `main` deploys production.

## Rules

- Never send email, LinkedIn messages, or any other outreach without Dalen's explicit approval for that send.
- Ask Dalen before pushing to `main`, deploying to production, or changing the database schema or data. Work on a branch and open a pull request.
- Never commit API keys or secrets. They live in Vercel environment variables.
- Check the live schema and current code before relying on a field or table name; don't trust older notes.
- Dalen's latest explicit decision wins over older behavior. Flag conflicts before carrying old behavior into new code.
- Keep AI costs in mind: the automatic deep research on new LinkedIn connections is off for cost and stays off unless Dalen says otherwise.

## Before you work on these areas

- **CFO research, scoring, segmentation, event invitations, or outreach:** read `docs/CFO_Circle_LA_Coding_Agent_Handoff.md` first. It holds Dalen's policy for who belongs in the room, how prospects are scored, and how outreach data must be handled.
- **LinkedHelper / LinkedIn automation:** see `LinkedHelper_For_Another_AI.md`.
- **Legacy `contacts` table:** see `MIGRATION.md`. `people` is the source of truth.
