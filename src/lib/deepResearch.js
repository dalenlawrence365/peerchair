import { splitNarrativeAndMeta, insertParsedNote, insertRawNote } from "@/lib/researchNoteStore"
import { paidFetch } from "@/lib/paidCalls"

// Core CFO Circle Prospect Research Protocol runner, extracted so it can be
// called two ways: synchronously from the "Run deep research" button
// (POST /api/people/[id]/deep-research, see that route for the thin
// wrapper) and from a background task fired off the LinkedHelper webhook
// the moment someone accepts a connection request (see
// api/linkedhelper-webhook/route.js -> triggerPostConnectResearch). Both
// callers need the exact same behavior, so the logic lives here once.
//
// Returns { ok:true, note, searches_used, parse_failed? } on success (a
// "parse_failed" note still has a real narrative saved, just no
// verdict/score — treat it as a soft success, not an error), or
// { ok:false, status, error, detail? } on failure. The route wrapper
// translates this straight into Response.json(...).

// Cost fix (2026-09-14): this was defaulting to Opus -- the only AI call in
// the codebase that did (every other feature here defaults to Sonnet or
// Haiku). Combined with the auto-fire-on-every-LinkedIn-connect webhook path
// having no de-dupe guard, that was burning through Dalen's Anthropic budget
// fast, silently, in the background. Sonnet is dramatically cheaper per
// token; the structured rubric in PROTOCOL below does most of the actual
// reasoning work, so the quality delta should be modest, not dramatic.
const MODEL = process.env.DEEP_RESEARCH_MODEL || "claude-sonnet-4-6"

// Provider switch (2026-12-14): Dalen asked to try Perplexity for this call
// to bring the per-research cost down. Perplexity is now the default;
// set RESEARCH_PROVIDER=anthropic in Vercel to switch back to Claude
// without a code change. Perplexity's old "Sonar chat completions"
// endpoint lost support on 2026-09-27, so this uses its Agent API
// (POST /v1/agent) with Perplexity's own Sonar model plus its web_search
// tool. PERPLEXITY_RESEARCH_MODEL can point at any other model the Agent
// API lists (e.g. "openai/gpt-6-luna", cheaper per token) to compare.
const PROVIDER = (process.env.RESEARCH_PROVIDER || "perplexity").toLowerCase()
const PERPLEXITY_MODEL = process.env.PERPLEXITY_RESEARCH_MODEL || "perplexity/sonar"
const RESEARCH_MAX_OUTPUT_TOKENS = 16000

const PROTOCOL = `# CFO Circle Prospect Research Protocol

You are not summarizing a resume. Your job is to determine whether this person should occupy one of the limited seats in a CFO Circle room, and tell Dalen what to do about them. CFO Circle is a curated, confidential peer advisory group where accomplished CFOs bring current business issues to experienced peers — the quality of each person admitted affects the value of the product itself. You are simultaneously answering two questions: will this CFO get real value from the room, and will putting them in the room increase the room's value for everyone already in it.

## Step zero: don't trust the starting facts, verify them

The "starting facts" below are the last-synced snapshot from Dalen's CRM — they can be stale. Before anything else, confirm whether this person's CURRENT title and employer, as of today, actually match what's stored. People change jobs; databases don't always catch up. If you find they've moved on, or that a title is ambiguous ("CFO / Finance Director / Interim CFO"), that discovery is the single most important thing in your writeup and should lead it, not get buried in a footnote.

## Early exit: a verified hard stop ends the research immediately

Spend your first 1-2 searches confirming this person's CURRENT CFO-role authenticity — current employer, current title, and whether they're actually a sitting CFO with real authority. If those searches surface a clear hard stop (not actually a sitting CFO, fractional/portfolio/consulting only, functioning as a controller with no real financial authority, too junior for any CFO seat, or primarily selling services rather than running finance for one operating company) and it's confirmed by a Tier 1 or Tier 2 source — not a Tier 3 aggregator alone, and not an ambiguous or contradictory signal — stop there. Do not spend further searches working through the remaining dimensions or the full rubric.

In that case, write an abbreviated note instead of the full writeup: a short narrative (2-4 sentences) stating the verified disqualifier plainly, which source confirmed it, and a link to that source — skip the "why they could be good for the room," unresolved-questions, and recruiting-approach sections. Still produce the required JSON block: verdict "Do Not Pursue — Hard Stop", a score reflecting only the dimension(s) you actually assessed (score the rest at their stated neutral default, e.g. the middle of the range for Development/Need Fit and Cultural Evidence — never 0, since you didn't evaluate them), confidence reflecting how solid the disqualifying source is, and a summary stating the finding and source in one or two sentences.

If the first 1-2 searches don't surface a clean, source-backed disqualifier, drop this early-exit path entirely and run the full protocol below — an unverified hunch or a Tier-3-only signal is not grounds to shortcut the research.

## Method: try to disprove the initial impression, don't just confirm it

Actively look for contradictions rather than supporting evidence:
- If a source calls them CFO, ask: is this really a sitting CFO with meaningful authority, or a controller/finance-manager title inflated by an aggregator?
- If a source cites a dollar figure, ask what it actually measures — real company revenue, systemwide/franchise sales, GMV, AUM, enterprise value, capital raised, or just marketing language. These get conflated constantly and change the read entirely.
- If someone has two current roles, ask whether this is a real operating CFO seat or fractional/portfolio/consulting work.
- If sources disagree on title or employer, resolve which one is CURRENT rather than reporting both uncritically.

## Source credibility — weight accordingly, and say when you're relying on a weak tier

**Tier 1 (highest, treat as near-conclusive):** SEC filings (Form D/10-K/8-K and who signs them as CFO), IRS Form 990 (ProPublica Nonprofit Explorer or the org's own filing), Companies House / state corporate/business registries, official company leadership pages, press releases, investor materials.

**Tier 2 (solid context, corroborating):** reputable business/trade press, industry transaction reporting, franchise disclosure documents, funding/deal announcements, recognized industry databases.

**Tier 3 (leads only — do not let a qualification decision rest on these alone):** aggregator/resume-scrape databases (ZoomInfo, RocketReach, SignalHire, Muraena, ContactOut, Wiza, etc). These are almost always LinkedIn-derived and frequently stale or contradictory to each other. If Tier 1/2 sources are unavailable and you're relying on Tier 3, say so plainly and reflect it in a lower confidence score — don't manufacture false precision.

## Revenue is a signal, not a filter

The nominal target is roughly $20M-$500M revenue with a presumptive $15M floor, but judge organizational and economic COMPLEXITY, not a revenue number crossed. A newly formed company with a CFO managing hundreds of millions in capital commitments, financing, and infrastructure buildout can be a far stronger prospect than a simple $25M family-owned distributor CFO who merely cleared the revenue bar. For PE-context CFOs, management-company revenue is often meaningless — look at AUM, fund structures, LP reporting, portfolio companies, transaction volume, leverage, and governance complexity instead.

Revenue under $15M lowers the score or raises a concern to explore on the fit call, but it is NEVER a hard stop and never excludes someone on its own. A pre-revenue or early-revenue company with substantial funding (for example, a studio that has raised $100M) and a genuinely complex CFO job — investor and board reporting, cash runway and burn management, financing rounds, building finance systems and team — can still qualify. In that case, let capital raised and the complexity of the CFO's actual job carry Company Scale & Complexity, rather than scoring it as though revenue were the only measure.

## Score using these seven dimensions, summing to 100

- **CFO Role Authenticity (0-20):** is this really a sitting CFO with meaningful authority, verified beyond their own self-report?
- **Company Scale & Complexity (0-20):** is the enterprise substantial enough to generate genuine CFO-level problems? Count capital raised and financing complexity here when revenue is small or not yet meaningful.
- **Strategic CFO Environment (0-15):** capital, M&A, growth, PE involvement, international operations, systems transformation, board exposure, financing — real strategic decision-making versus a narrow bookkeeping/controller function.
- **Peer Room Value (0-20):** career background, pedigree, credentials (CPA/CFA/etc) — what would the other CFOs in the room actually get from having this person there? An unconfirmed credential (couldn't verify a CPA either way) is neutral, not a deduction — only score this down for something you actually found (a demonstrably thin background, a role that never carried real finance-leadership scope), never for a gap in what public records happen to show.
- **Development / Need Fit (0-15):** plausible benefit from peer challenge and perspective. Genuinely hard to assess from public sources alone — when there's no real signal either way (the normal case for a cold prospect), default to the middle of the range (roughly 7-8), not a low score. This dimension exists to flag an open question for Dalen's own conversation, not to penalize someone for a question research can't answer.
- **Geography / Practical Fit (0-5):** proximity to CFO Circle Los Angeles's target market (Los Angeles County and Orange County are primary) and realistic ability to participate. Being out of market lowers ONLY this dimension's score. It is never a hard stop, never grounds for the early exit above, and never a reason to cut the research short — finish the full protocol for an out-of-market CFO.
- **Cultural Evidence (0-5):** any public signal, positive or negative, about how they'd show up in a room with other CFOs. No signal either way is neutral — default to the middle (roughly 3), not a low score. Only score this down when you found something actually concerning, never for an absence of data.

## Calibration: put the burden of proof on the conversation, not the research

Two failure modes to actively avoid. First: don't let "I couldn't verify X" quietly become "X counts against them" — see the neutral-default guidance on Development/Need Fit and Cultural Evidence above, and the credentials note on Peer Room Value. An absence of public signal is exactly what a real conversation is for; it is not itself a reason to pass. Second: don't let a genuinely real, verified sitting CFO come out of this with a verdict that reads more final than the facts actually warrant. Dalen would rather have several extra conversations that go nowhere than filter out one good CFO because a fund was in distress or a title looked unusual on paper. When you're genuinely torn between two adjacent bands below, resolve it toward the more generous one — erring toward a conversation is the correct default, not a compromise.

This does NOT apply to the hard stops below, or to a genuinely disqualifying VERIFIED finding (not actually a sitting CFO, functioning purely as a controller with no real financial authority, too junior for any CFO seat in an absolute sense). Those are findings, not unknowns, and should be scored and flagged plainly — the calibration above is specifically about not punishing a prospect for what research alone cannot know, not about softening real disqualifiers.

## Hard stops override the score

A high point total does not save a prospect who is: fractional rather than a sitting CFO, functioning purely as a controller with no real financial authority, primarily selling services (not running finance for one operating company), too junior for any CFO seat, unable to realistically participate (a verified, specific barrier — simply being located outside Los Angeles/Orange County is NOT this; it only lowers Geography), or showing any signal likely to damage trust in the room. If a hard stop applies, the verdict is "Do Not Pursue — Hard Stop" regardless of the numeric score, and the writeup should say exactly which hard stop and why. Reserve this for real disqualifiers — a first-time CFO in a genuinely real, verified seat is not, on its own, a hard stop.

## What research cannot tell you

You cannot reliably assess from public sources whether someone has a big ego, actually listens, is intellectually curious, will expose a real problem, accepts challenge well, keeps confidences, or genuinely wants peer accountability. Say this plainly in "what remains unknown" — that judgment belongs to the fit call, not to this research.

## Score bands (drive the verdict label) — biased toward pursuit, per the calibration above

- 85-100: Priority Recruit — go get this person, fast-track toward a membership conversation
- 65-84: Strong Prospect — pursue. Default recommended action is inviting them to the Experience Event (CFO Circle's live sample meeting) as the concrete next step, rather than a slower email-only courtship — Dalen would rather have the extra body in the room and let the format do the qualifying
- 50-64: Investigate Further — a genuinely mixed signal, or a real but unusual seat (distressed employer, first-time CFO, a title/employer mismatch). Still worth an Experience Event invite if there's no hard stop — that's a cheap, low-commitment way to resolve the open questions in person instead of passing on paper
- Below 50: Wrong Target — not a fit even erring toward pursuit (not actually a CFO, too early-career for any CFO seat — location alone should not push someone here, since it only affects the 5-point Geography dimension)
- Any hard stop present: Do Not Pursue — Hard Stop (regardless of score) — this is the only verdict that means don't pursue a conversation at all

## Confidence is separate from score

Score = how strong the prospect is, given what you found. Confidence = how sure you are the underlying facts are right. A high score with low confidence (e.g. 84/67) means "this looks strong, but important facts are still unverified — the fit call needs to close specific gaps," and you should say exactly which gaps.`

// opts.maxSearches (default 15): the manual "Run deep research" button
// wants full depth since Dalen deliberately chose to spend the time/money.
// The auto-fired background path (triggerPostConnectResearch, fired on
// every LinkedIn connection accept) passes a lower cap -- each web search
// injects its own scraped result content back into context, so search
// count is a real cost lever, and an unattended background job firing on
// every connect shouldn't default to the same depth as a deliberate click.
// Loads everything PeerChair already knows about one person and formats it
// for the prompts. Shared by the quick check (layers 1-2) and the full
// protocol (layer 3) so a tiered run only reads the database once.
export async function gatherContext(sb, id) {
  if (!id) return { ok: false, status: 400, error: "id required" }

  const { data: person } = await sb.from("people")
    .select("id, full_name, first_name, title, company, headline, location, linkedin_url, roles, connections_count, about, email, linkedin_connected, email_suppressed, email_unsubscribed_at")
    .eq("id", id).maybeSingle()
  if (!person) return { ok: false, status: 404, error: "person not found" }

  const useAnthropic = PROVIDER === "anthropic"
  const apiKey = useAnthropic ? process.env.ANTHROPIC_API_KEY : process.env.PERPLEXITY_API_KEY
  if (!apiKey) {
    return { ok: false, status: 500, error: useAnthropic
      ? "AI not configured (ANTHROPIC_API_KEY is missing)"
      : "Perplexity not configured -- add PERPLEXITY_API_KEY in Vercel (Settings > Environment Variables) and redeploy" }
  }

  const { data: commRowsDesc } = await sb.from("communications")
    .select("direction, channel, step_label, subject, body, occurred_at")
    .eq("person_id", id)
    .order("occurred_at", { ascending: false })

  let timelineCharBudget = 20000
  let timelineTruncated = false
  const timelineLinesDesc = []
  for (const c of (commRowsDesc || [])) {
    const when = c.occurred_at ? String(c.occurred_at).slice(0, 10) : "(no date)"
    const dir = c.direction === "OUT" || c.direction === "outbound" ? "Dalen →"
      : c.direction === "IN" || c.direction === "inbound" ? "← them"
      : c.direction === "INTERNAL" ? "note"
      : (c.direction || "")
    const chan = c.channel || ""
    const subj = c.subject ? " — " + c.subject : ""
    const body = (c.body || c.step_label || "").toString().trim()
    const line = `- ${when} [${chan}] ${dir}${subj}\n  ${body}`
    if (timelineCharBudget - line.length < 0) { timelineTruncated = true; break }
    timelineCharBudget -= line.length
    timelineLinesDesc.push(line)
  }
  const timelineText = timelineLinesDesc.length
    ? (timelineTruncated ? "[older entries omitted — timeline exceeded the context budget]\n\n" : "") + timelineLinesDesc.slice().reverse().join("\n\n")
    : "(no communications logged for this person)"

  const EVENT_LABELS = {
    engaged: "spent real time reading",
    registration_submitted: "submitted the registration form",
    event_registered: "completed event registration",
    pdf_opened: "opened a PDF/brochure",
    assessment_clicked: "clicked into the self-assessment",
    download_business_case: "downloaded the business case",
    rsvp_top: "clicked the top RSVP button",
    rsvp_confirmed: "confirmed their RSVP",
    cta_fitchat: "clicked the \"book a fit call\" CTA",
    fit_call_clicked: "clicked to book a fit call",
  }
  const { data: pageEventsDesc } = await sb.from("page_events")
    .select("event, page, src, created_at")
    .eq("person_id", id)
    .eq("is_bot", false)
    .order("created_at", { ascending: false })
    .limit(200)

  let engagementText = "(no tracked website visits on record for this person)"
  if (pageEventsDesc && pageEventsDesc.length) {
    const total = pageEventsDesc.length
    const viewCount = pageEventsDesc.filter(function (r) { return r.event === "view" }).length
    const meaningful = pageEventsDesc.filter(function (r) { return r.event !== "view" }).slice().reverse()
    const distinctPages = Array.from(new Set(pageEventsDesc.map(function (r) { return r.page })))
    const firstSeen = String(pageEventsDesc[pageEventsDesc.length - 1].created_at).slice(0, 10)
    const lastSeen = String(pageEventsDesc[0].created_at).slice(0, 10)
    const summaryLine = `${total} tracked event(s) (${viewCount} page view(s)) across ${distinctPages.length} page(s) — first seen ${firstSeen}, most recent ${lastSeen}.`
    const meaningfulText = meaningful.length
      ? meaningful.map(function (r) {
          const label = EVENT_LABELS[r.event] || r.event
          return `- ${String(r.created_at).slice(0, 10)}: ${label} on "${r.page}" (via ${r.src || "direct/unknown"})`
        }).join("\n")
      : "No interaction beyond a bare page view logged — treat this as light/passive interest only, not active intent."
    engagementText = summaryLine + "\n\n" + meaningfulText
  }

  const { data: recapLinks } = await sb.from("meeting_recap_participants")
    .select("meeting_recap_id")
    .eq("person_id", id)
  let meetingRecapsText = "(no meeting recaps on file for this person)"
  if (recapLinks && recapLinks.length) {
    const recapIds = recapLinks.map(function (l) { return l.meeting_recap_id })
    const { data: recapsDesc } = await sb.from("meeting_recaps")
      .select("occurred_at, meeting_type, summary, engagement_signal, referral_mentioned, referral_who, hard_stop, hard_stop_detail, fit_verdict, commitments")
      .in("id", recapIds)
      .order("occurred_at", { ascending: false })
      .limit(10)
    if (recapsDesc && recapsDesc.length) {
      meetingRecapsText = recapsDesc.map(function (r) {
        return [
          `- ${r.occurred_at || "(no date)"}${r.meeting_type ? " [" + r.meeting_type + "]" : ""}`,
          r.summary ? `  Summary: ${r.summary}` : null,
          r.engagement_signal ? `  Engagement: ${r.engagement_signal}` : null,
          r.referral_mentioned ? `  Referral mentioned: ${r.referral_who || "(unnamed)"}` : null,
          r.hard_stop ? `  HARD STOP FLAGGED: ${r.hard_stop_detail || "(no detail)"}` : null,
          r.fit_verdict ? `  Fit verdict from this call: ${r.fit_verdict}` : null,
          r.commitments ? `  Commitments: ${r.commitments}` : null,
        ].filter(Boolean).join("\n")
      }).join("\n\n")
    }
  }

  const knownFacts = `NAME: ${person.full_name || person.first_name || "Unknown"}
LAST-SYNCED TITLE (per Dalen's CRM — verify, do not assume current): ${person.title || "(unknown)"}
LAST-SYNCED COMPANY (per Dalen's CRM — verify, do not assume current): ${person.company || "(unknown)"}
LINKEDIN HEADLINE: ${person.headline || "(none)"}
LOCATION: ${person.location || "(unknown)"}
LINKEDIN URL: ${person.linkedin_url || "(none)"}
LINKEDIN CONNECTIONS: ${person.connections_count != null ? person.connections_count : "(unknown)"}
LINKEDIN ABOUT/SUMMARY: ${person.about || "(none)"}
CONNECTED TO DALEN ON LINKEDIN: ${person.linkedin_connected ? "yes" : "no"}`

  // Signals that justify the full (layer 3) research automatically: the
  // person has booked/clicked toward a fit call, or there's a real meeting
  // on record. Everything else gets the quick check unless Dalen asks for
  // full research or the quick check flags a genuinely ambiguous seat.
  const FIT_CALL_EVENTS = ["fit_call_clicked", "cta_fitchat"]
  const signals = {
    fitCall: (pageEventsDesc || []).some(function (r) { return FIT_CALL_EVENTS.includes(r.event) }) ||
      /fit call/i.test(meetingRecapsText),
    hasMeetingRecap: meetingRecapsText.indexOf("(no meeting recaps") !== 0,
    optedOut: !!(person.email_suppressed || person.email_unsubscribed_at),
  }

  return { ok: true, person, knownFacts, timelineText, engagementText, meetingRecapsText, signals, useAnthropic, apiKey }
}

// LAYER 3 -- the full CFO Circle Prospect Research Protocol: seven-part
// score, confidence, fit-call questions. Worth its cost when the answer can
// change what Dalen does next (fit call booked, promising referral, an
// executive whose authority is genuinely hard to read). runTieredResearch
// below decides when to get here; the "Full research" button forces it.
export async function runDeepResearch(sb, id, opts = {}) {
  const maxSearches = opts.maxSearches || 15
  const ctx = opts.ctx || await gatherContext(sb, id)
  if (!ctx.ok) return ctx
  const { person, knownFacts, timelineText, engagementText, meetingRecapsText, useAnthropic, apiKey } = ctx

  const prompt = `You are running the CFO Circle Prospect Research Protocol for Dalen Lawrence, Chapter Director of CFO Circle Los Angeles, on the prospect below. Full protocol follows, then the prospect's starting facts, then the exact output format required.

${PROTOCOL}

## Prospect — starting facts (last-synced CRM snapshot; step zero above applies)
${knownFacts}

## Prospect — communications timeline (Dalen's own emails, LinkedIn messages, and notes with this person, oldest first)

READ THIS BEFORE YOU START RESEARCHING. It often contains context web search cannot find and that should shape your research angle and conclusions — a job change or employer they've told Dalen about directly, a referral source, a stated objection or hesitation, a scheduling constraint, a personal circumstance, a prior fit-call outcome. Anything this person has told Dalen directly outranks a scraped web profile — if the timeline and a Tier 3 aggregator disagree, trust the timeline. If the timeline reveals something material (they've already said they're not interested, they've moved to a new company, there's already a hard-stop reason on record), lead with that rather than re-discovering it independently, and let it steer where you spend your searches.

${timelineText}

## Prospect — website engagement (la-cfo.com visitor tracking, real tracked behavior, not self-reported)

This is what this specific person has actually done on the CFO Circle website, tracked via their personal link. Treat it as a live signal of active interest, distinct from anything they've said or that a scraped profile shows — someone who registered, opened materials, or clicked to book a fit call is showing real, current intent even if their pipeline stage hasn't caught up to reflect it yet. Weave this in explicitly where it's relevant (the discovery, why they qualify, recommended recruiting approach) rather than treating it as a footnote. A bare "view" with nothing past it is weak/passive — don't oversell it into meaningful interest it isn't. If there's no tracked activity at all, say so plainly rather than assuming disinterest; most qualified prospects are still found off-platform first, so this is a supplementary signal, not a qualifying one on its own.

${engagementText}

## Prospect — meeting recaps (Granola/note-taker recaps of real conversations Dalen or a colleague had with this person, if any)

These are normalized summaries of actual meetings — fit calls, sponsor check-ins, board meetings, whatever's on record — not scraped web content. Trust them over an inferred read from LinkedIn. If a HARD STOP is flagged on any recap, that overrides everything else: lead with it and the verdict should reflect it.

${meetingRecapsText}

## Voice

Write like a sharp colleague giving Dalen a real opinion, not a compliance memo. Lead with your call, in first person, before the detail — "This one is worth pursuing because..." / "I'd pass on this one — here's why." Keep each dimension's rationale to one tight sentence in the scoring table; put the actual argument in the narrative prose above it, not spread across a wall of table cells. The single most valuable thing you can surface is whatever ISN'T obvious from a LinkedIn glance — lead the narrative with that discovery.

Never narrate your process anywhere in the writeup: no "I'll research...", "Let me search...", "Excellent, I have strong Tier 1 data", or "Now let me write the report". Dalen wants only the findings and their sources, not how you got them.

## Output format — write this as the LAST thing you produce, in two parts

PART 1 — the narrative, as PLAIN MARKDOWN TEXT (not inside JSON, not escaped). Begin PART 1 with a line containing exactly <!--NOTE--> and nothing else — a hidden marker that separates your step-by-step research log from the deliverable. Write none of the writeup before that marker, and never emit <!--NOTE--> again. Then structure the writeup as:
- One-line recommendation + confidence. Do NOT put a numeric score on this line — the score is shown separately from the structured data, and the only place a "NN/100" total may appear in the prose is inside the dimension scoring table. e.g. "**Strong Prospect** · Research confidence: 93%"
- The discovery: the one or two things that aren't obvious from LinkedIn and that materially affect the qualification call
- Why they could be good for the room: at least two concrete, genuine reasons, ALWAYS included regardless of verdict — this is required, not optional praise. If you truly can't find two, say that plainly rather than skipping the section; that itself is useful information.
- Why they don't fully qualify, or what's unresolved (real concerns only — per the calibration section, don't manufacture doubt out of an absence of data)
- What remains unknown (including the personality/fit signals only a conversation can resolve)
- Red flags, if any
- Questions to resolve on the fit call — make these SPECIFIC to this person's actual open questions (what you couldn't verify, what looked ambiguous), not generic boilerplate that could apply to any prospect
- Recommended recruiting approach — for anything short of a hard stop, default to inviting them to the Experience Event as the concrete next step (see score bands), not a passive "keep warm and wait"
- A compact dimension-by-dimension scoring table (one line of rationale each)
- Inline citation links to sources as you use them (markdown links, not bare URLs), and a numbered source list at the end

Getting this part complete and well-formatted matters more than anything else in your output — do not truncate or summarize it to save space.

PART 2 — immediately after the narrative, on its own, a fenced code block starting with \`\`\`json containing ONLY this metadata (do NOT repeat the narrative inside it):
{"verdict": "Priority Recruit | Strong Prospect | Investigate Further | Wrong Target | Do Not Pursue — Hard Stop", "score": 88, "confidence": 94, "summary": "one or two plain sentences, the bottom-line takeaway including the key discovery", "dimensions": [{"name":"CFO Role Authenticity", "score":18, "max":20, "why":"..."}, {"name":"Company Scale & Complexity", "score":..., "max":20, "why":"..."}, {"name":"Strategic CFO Environment", "score":..., "max":15, "why":"..."}, {"name":"Peer Room Value", "score":..., "max":20, "why":"..."}, {"name":"Development / Need Fit", "score":..., "max":15, "why":"..."}, {"name":"Geography / Practical Fit", "score":..., "max":5, "why":"..."}, {"name":"Cultural Evidence", "score":..., "max":5, "why":"..."}]}

Do not write any text after the closing \`\`\` of that code block.`

  const call = useAnthropic
    ? await callAnthropic("cfo_full_research", apiKey, prompt, maxSearches)
    : await callPerplexity("cfo_full_research", apiKey, prompt, maxSearches)
  if (!call.ok) return call
  const { raw, truncated, searchesUsed, tokenUsage, sources, costUsd } = call

  const split = splitNarrativeAndMeta(raw)
  const meta = split.meta
  let narrative = split.narrative
  // Perplexity cites inline as [1], [2]... pointing at its search results
  // rather than always writing markdown links. Append those results so
  // the numbers in the note resolve to real URLs.
  if (narrative && sources && sources.length) {
    narrative += "\n\n**Search results Perplexity used**\n" + sources.map(function (r, i) {
      const n = r.id != null ? r.id : i + 1
      return `${n}. [${(r.title || r.url).replace(/[\[\]]/g, "")}](${r.url})`
    }).join("\n")
  }

  if (truncated && !meta) {
    const { data: inserted, error: insErr } = await insertRawNote(sb, id, "dalen (deep research)", narrative || raw, "Response was cut off before finishing (hit the token ceiling after " + searchesUsed + " searches)", null, tokenUsage)
    if (insErr) return { ok: false, status: 500, error: "Research cut off, and saving it also failed: " + insErr.message }
    return { ok: true, note: inserted, parse_failed: true, parse_failed_reason: "cut off before finishing" }
  }

  if (!meta || !narrative) {
    const { data: inserted, error: insErr } = await insertRawNote(sb, id, "dalen (deep research)", narrative || raw, "Could not parse the research output into the standard format (used " + searchesUsed + " searches)", null, tokenUsage)
    if (insErr) return { ok: false, status: 500, error: "Could not parse research output, and saving it also failed: " + insErr.message }
    return { ok: true, note: inserted, parse_failed: true, parse_failed_reason: "could not parse" }
  }

  if (narrative) narrative = runLabel("Full research (layer 3)", searchesUsed, costUsd, opts.reason) + narrative
  const { data: inserted, error: insErr } = await insertParsedNote(sb, id, "dalen (deep research)", meta, narrative, null, tokenUsage)
  if (insErr) return { ok: false, status: 500, error: insErr.message }

  return { ok: true, note: inserted, searches_used: searchesUsed, layer: 3 }
}

const RETRYABLE_STATUSES = [429, 500, 502, 503, 529]
const MAX_ATTEMPTS = 3

async function postWithRetry(type, url, headers, body, label) {
  let res
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      res = await paidFetch(type, url, { method: "POST", headers, body })
    } catch (e) {
      if (attempt === MAX_ATTEMPTS) return { ok: false, status: 500, error: label + " request failed: " + (e.message || e) }
      await new Promise(function (r) { setTimeout(r, attempt * 2000) })
      continue
    }
    if (res.ok) return { ok: true, res }
    if (!RETRYABLE_STATUSES.includes(res.status) || attempt === MAX_ATTEMPTS) {
      const t = await res.text().catch(() => "")
      // Full body server-side; the client only gets the first 500 chars.
      console.error("deep-research: " + label + " error", res.status, t.slice(0, 2000))
      const overloaded = res.status === 529
      return {
        ok: false, status: 502,
        error: overloaded ? label + " is overloaded right now (529) -- this isn't a bug, it's capacity on their end. Try again in a minute." : label + " error " + res.status,
        detail: t.slice(0, 500),
      }
    }
    await new Promise(function (r) { setTimeout(r, attempt * 2000) })
  }
  return { ok: false, status: 502, error: label + " request failed" }
}

// Claude path (RESEARCH_PROVIDER=anthropic). Unchanged behavior from before
// the Perplexity switch.
async function callAnthropic(type, apiKey, prompt, maxSearches, maxOutputTokens) {
  const body = JSON.stringify({
    model: MODEL,
    max_tokens: maxOutputTokens || RESEARCH_MAX_OUTPUT_TOKENS,
    messages: [{ role: "user", content: prompt }],
    tools: [{
      type: "web_search_20250305",
      name: "web_search",
      max_uses: maxSearches,
      user_location: { type: "approximate", city: "Los Angeles", region: "California", country: "US" },
    }],
  })
  const r = await postWithRetry(type, "https://api.anthropic.com/v1/messages",
    { "Content-Type": "application/json", "anthropic-version": "2023-06-01", "x-api-key": apiKey }, body, "Anthropic")
  if (!r.ok) return r
  const data = await r.res.json()

  if (data.stop_reason === "pause_turn") {
    return { ok: false, status: 502, error: "Research ran long and paused mid-turn -- this needs a continuation call that isn't wired up yet. Try again, or ask Claude to add pause_turn continuation support." }
  }
  // Anthropic's usage object may omit cache fields, hence ?? null.
  const u = data.usage || {}
  const raw = (data.content || []).filter(function (b) { return b.type === "text" }).map(function (b) { return b.text }).join("\n\n")
  return {
    ok: true,
    raw,
    truncated: data.stop_reason === "max_tokens",
    searchesUsed: (u.server_tool_use && u.server_tool_use.web_search_requests) || 0,
    tokenUsage: {
      input_tokens: u.input_tokens ?? null,
      output_tokens: u.output_tokens ?? null,
      cache_creation_input_tokens: u.cache_creation_input_tokens ?? null,
      cache_read_input_tokens: u.cache_read_input_tokens ?? null,
    },
    sources: null,
    costUsd: null,
  }
}

// Perplexity Agent API path (default). Docs:
// https://docs.perplexity.ai/api-reference/agent-post
// max_steps caps how many search/think rounds the agent can take, which is
// the closest equivalent to Anthropic's web_search max_uses.
async function callPerplexity(type, apiKey, prompt, maxSearches, maxOutputTokens) {
  const body = JSON.stringify({
    model: PERPLEXITY_MODEL,
    input: prompt,
    max_steps: maxSearches,
    max_output_tokens: maxOutputTokens || RESEARCH_MAX_OUTPUT_TOKENS,
    tools: [{
      type: "web_search",
      user_location: { city: "Los Angeles", region: "California", country: "US" },
    }],
  })
  const r = await postWithRetry(type, "https://api.perplexity.ai/v1/agent",
    { "Content-Type": "application/json", "Authorization": "Bearer " + apiKey }, body, "Perplexity")
  if (!r.ok) return r
  const data = await r.res.json()

  if (data.status === "failed") {
    console.error("deep-research: Perplexity run failed", JSON.stringify(data.error || {}).slice(0, 2000))
    return { ok: false, status: 502, error: "Perplexity research failed: " + ((data.error && data.error.message) || "unknown error") }
  }

  const output = data.output || []
  let raw = typeof data.output_text === "string" ? data.output_text : ""
  if (!raw) {
    raw = output.filter(function (o) { return o.type === "message" })
      .flatMap(function (o) { return o.content || [] })
      .filter(function (c) { return c.type === "output_text" && c.text })
      .map(function (c) { return c.text })
      .join("\n\n")
  }
  const searchItems = output.filter(function (o) { return o.type === "search_results" })
  const sources = []
  const seen = new Set()
  for (const item of searchItems) {
    for (const res of (item.results || [])) {
      if (!res.url || seen.has(res.url)) continue
      seen.add(res.url)
      sources.push({ id: res.id, title: res.title, url: res.url })
    }
  }

  const u = data.usage || {}
  const d = u.input_tokens_details || {}
  if (u.cost && u.cost.total_cost != null) {
    // Real dollar cost per run, straight from Perplexity -- check Vercel
    // logs for "deep-research cost" to compare against the old Claude runs.
    console.log("deep-research cost (Perplexity, " + PERPLEXITY_MODEL + "): $" + u.cost.total_cost)
  }
  return {
    ok: true,
    raw,
    truncated: data.status === "incomplete",
    searchesUsed: searchItems.length,
    tokenUsage: {
      input_tokens: u.input_tokens ?? null,
      output_tokens: u.output_tokens ?? null,
      cache_creation_input_tokens: d.cache_creation_input_tokens ?? null,
      cache_read_input_tokens: d.cache_read_input_tokens ?? null,
    },
    sources,
    costUsd: u.cost && u.cost.total_cost != null ? Number(u.cost.total_cost) : null,
  }
}

// ---------------------------------------------------------------------------
// TIERED RESEARCH (Dalen, 2026-12-14)
//
// Layer 1 -- read what PeerChair already knows (profile, messages, notes,
//   recaps). If that settles it (they've said they're fractional, they've
//   said no, a hard stop is on record), stop without searching.
// Layer 2 -- verify the role with one targeted search, a second only to
//   settle a specific question. Ends with "worth a conversation?" and a
//   short note, not a 100-point score.
// Layer 3 -- the full protocol above, only when it can change the next move.
//
// Layers 1 and 2 run as ONE cheap call: the model reads the PeerChair data
// first and only calls web search if that data doesn't already decide it.
// That keeps it to a single round trip instead of two.
//
// Membership fit and outreach status are separate answers: a great CFO can
// say "no thanks", and a fractional CFO can be a happy referral source.
// ---------------------------------------------------------------------------

const QUICK_MAX_STEPS = 3
const QUICK_MAX_OUTPUT_TOKENS = 2500

const FIT_LABELS = {
  worth_conversation: "Worth a Conversation (quick check)",
  hard_stop: "Do Not Pursue — Hard Stop",
  unverified: "Unverified (quick check)",
  not_a_fit: "Wrong Target (quick check)",
}
const OUTREACH_LABELS = {
  open: "open to outreach",
  hold_declined: "hold: they declined this opportunity",
  opted_out: "opted out (existing suppression rules apply)",
  referral_partner: "referral-partner relationship, not membership",
  unknown: "no signal",
}

function quickPrompt(ctx) {
  return `You are doing a QUICK first-pass check on a CFO prospect for Dalen Lawrence, Chapter Director of CFO Circle Los Angeles (a confidential, in-person monthly peer advisory group for sitting CFOs; 12 members per Circle). This is not the full research. Your job is to decide the next move cheaply.

## Who belongs in the room (policy)
- The current top finance executive of one operating company, with real CFO-level authority. CFO, VP Finance or Head of Finance can qualify if they hold the top finance seat. Interim CFOs in one company's seat and first-time CFOs can qualify.
- Typical company: private, founder-led, family-owned or PE-backed, roughly $20M-$500M revenue. Under $15M revenue is a concern, never a reason to exclude on its own; a well-funded early company with a genuinely complex CFO job can qualify.
- HARD STOPS (only when confirmed by the person's own words in Dalen's records, or by a credible source such as a company leadership page, appointment announcement, filing or reputable press -- never by an aggregator profile alone): fractional/outsourced CFO serving multiple clients; controller with no real CFO authority; primarily selling services; demonstrably too junior for any CFO seat; a verified, specific inability to realistically participate; a signal likely to damage trust in the room.
- Being outside Los Angeles/Orange County is NEVER a hard stop and never a reason to stop. Just note the location.

## How to work -- in this order
STEP 1, no web search: read the PeerChair data below. A recent statement from the person outweighs an old profile field. If it already settles the question, answer WITHOUT searching. Examples:
- "I'm a fractional CFO serving five companies" (current) -> hard_stop, outreach referral_partner.
- "I'm not interested" -> outreach hold_declined; membership fit stays whatever the evidence says (often unverified). Do not search.
- An explicit opt-out/unsubscribe -> outreach opted_out. Do not search.
- "I just moved to Denver" -> use the new location; they can still qualify.
- A clear title like "Chief Financial Officer, Acme Manufacturing" -> go to step 2 to verify quickly.
- "CFO | Strategic Advisor | Helping Founders Scale" -> step 2 must settle whether they hold one company's top finance seat or advise several clients.
STEP 2: one targeted web search for the person and company (leadership page, appointment announcement, credible press). Use a second search ONLY if it can settle one specific open question. Capture ownership and scale if the same sources show it. If you confirm a hard stop, stop there. If two searches turn up nothing useful, mark it unverified and move on -- do not keep digging.

## PeerChair data
${ctx.knownFacts}

### Communications timeline (oldest first)
${ctx.timelineText}

### Website engagement
${ctx.engagementText}

### Meeting recaps
${ctx.meetingRecapsText}

## Output
First a short note in plain markdown, 2-5 sentences, written like a colleague, e.g.:
"Worth a conversation. The company announcement names her CFO and says she leads finance for three plants. The company is family-owned. Revenue is unknown. Ask how she's upgrading reporting across the plants."
Cite any source you relied on as a markdown link. If evidence is thin, give a preliminary call and the single most important open question.

Then, as the very last thing, a fenced \`\`\`json block with ONLY:
{"membership_fit": "worth_conversation | hard_stop | unverified | not_a_fit", "outreach_status": "open | hold_declined | opted_out | referral_partner | unknown", "searched": true, "hard_stop_reason": "or null", "summary": "one sentence", "open_question": "the key thing to ask or verify, or null", "go_deeper": false, "go_deeper_reason": "or null"}

Set go_deeper true ONLY if fuller research could change whether or how Dalen pursues them: e.g. a promising referral or sponsor introduction in the timeline, or an executive whose authority is genuinely ambiguous but promising (a VP Finance who may report to the CEO and own financing and board reporting). A cold lead with nothing found is NOT a go_deeper case.

Do not write anything after the closing \`\`\`.`
}

export async function runQuickCheck(sb, id, opts = {}) {
  const ctx = opts.ctx || await gatherContext(sb, id)
  if (!ctx.ok) return ctx

  const prompt = quickPrompt(ctx)
  const call = ctx.useAnthropic
    ? await callAnthropic("cfo_quick_check", ctx.apiKey, prompt, 2, QUICK_MAX_OUTPUT_TOKENS)
    : await callPerplexity("cfo_quick_check", ctx.apiKey, prompt, QUICK_MAX_STEPS, QUICK_MAX_OUTPUT_TOKENS)
  if (!call.ok) return call

  const { narrative: rawNarrative, meta } = splitNarrativeAndMeta(call.raw)
  let narrative = rawNarrative || call.raw || "(no content produced)"
  if (call.sources && call.sources.length) {
    narrative += "\n\n**Sources**\n" + call.sources.map(function (r, i) {
      const n = r.id != null ? r.id : i + 1
      return `${n}. [${(r.title || r.url).replace(/[\[\]]/g, "")}](${r.url})`
    }).join("\n")
  }

  if (!meta) {
    const { data: inserted, error: insErr } = await insertRawNote(sb, id, "dalen (quick check)", narrative, "Quick check output could not be parsed", null, call.tokenUsage)
    if (insErr) return { ok: false, status: 500, error: insErr.message }
    return { ok: true, note: inserted, parse_failed: true, parse_failed_reason: "could not parse quick check", layer: 2, meta: null }
  }

  // The database's suppression flags beat anything the model inferred.
  if (ctx.signals.optedOut) meta.outreach_status = "opted_out"

  const fit = FIT_LABELS[meta.membership_fit] ? meta.membership_fit : "unverified"
  const outreach = OUTREACH_LABELS[meta.outreach_status] ? meta.outreach_status : "unknown"
  const layer = meta.searched === false || call.searchesUsed === 0 ? 1 : 2
  const header = runLabel(layer === 1 ? "Quick check, stopped at layer 1 (PeerChair data only, no web search)" : "Quick check (layer 2)", layer === 1 ? null : call.searchesUsed, call.costUsd) +
    `**Membership fit:** ${FIT_LABELS[fit]}  \n**Outreach status:** ${OUTREACH_LABELS[outreach]}\n\n`
  const footer = meta.open_question ? `\n\n**Open question:** ${meta.open_question}` : ""

  const { data: inserted, error: insErr } = await sb.from("person_research_notes").insert({
    person_id: id,
    created_by: "dalen (quick check)",
    verdict: FIT_LABELS[fit],
    score: null,
    confidence: null,
    dimensions: [],
    pursue_anyway: false,
    summary: [meta.summary, "Outreach: " + OUTREACH_LABELS[outreach] + "."].filter(Boolean).join(" "),
    narrative: header + narrative + footer,
    raw_input: null,
    input_tokens: call.tokenUsage.input_tokens,
    output_tokens: call.tokenUsage.output_tokens,
    cache_creation_input_tokens: call.tokenUsage.cache_creation_input_tokens,
    cache_read_input_tokens: call.tokenUsage.cache_read_input_tokens,
  }).select().single()
  if (insErr) return { ok: false, status: 500, error: insErr.message }

  return { ok: true, note: inserted, layer, meta: Object.assign({}, meta, { membership_fit: fit, outreach_status: outreach }), searches_used: call.searchesUsed }
}

// Entry point for both the profile button and the (currently disabled)
// LinkedIn auto-research. opts.depth === "full" skips straight to layer 3.
// Otherwise: quick check first, then layer 3 only when it can change the
// next move -- never for a hard stop or someone who declined/opted out.
export async function runTieredResearch(sb, id, opts = {}) {
  const ctx = await gatherContext(sb, id)
  if (!ctx.ok) return ctx
  if (opts.depth === "full") return runDeepResearch(sb, id, { maxSearches: opts.maxSearches, ctx })

  const quick = await runQuickCheck(sb, id, { ctx })
  if (!quick.ok || !quick.meta) return quick

  const m = quick.meta
  const blocked = m.membership_fit === "hard_stop" || m.membership_fit === "not_a_fit" ||
    m.outreach_status === "opted_out" || m.outreach_status === "hold_declined" || m.outreach_status === "referral_partner"
  // Dalen (2026-12-15): anyone who passes as "worth a conversation" goes
  // straight on to full research, so the company's scale, revenue and
  // ownership get researched too instead of stopping at the role check.
  const reason = m.membership_fit === "worth_conversation" ? "passed the quick check"
    : m.go_deeper ? (m.go_deeper_reason || "quick check flagged it")
    : ctx.signals.fitCall ? "fit call booked or clicked"
    : null
  if (blocked || !reason || opts.allowEscalate === false) return quick

  const deep = await runDeepResearch(sb, id, { maxSearches: opts.maxSearches, ctx, reason: "after a quick check: " + reason })
  if (!deep.ok) return Object.assign({}, quick, { escalation_error: deep.error })
  return Object.assign({}, deep, { quick_note: quick.note, escalated_because: reason })
}

// One italic line at the top of every saved note saying how deep the run
// went, how many searches it used and what it cost, so Dalen can see which
// layer a person reached without opening logs.
function runLabel(what, searches, costUsd, reason) {
  const parts = [what]
  if (reason) parts.push("run " + reason)
  if (searches != null) parts.push(searches + (searches === 1 ? " search" : " searches"))
  if (costUsd != null) parts.push("cost $" + (costUsd < 0.01 ? costUsd.toFixed(4) : costUsd.toFixed(2)))
  return "_" + parts.join(" · ") + "_\n\n"
}
