# CFO Circle Los Angeles — Coding Agent Handoff

**Updated December 14, 2026**

Use this for CFO research, scoring, segmentation, invitations, and follow-up in PeerChair. For LinkedIn, automation, and broader architecture, use Dalen's Personal Operating System documents where they are available to you; they are kept outside this repository. Dalen’s latest explicit decisions govern product policy. The current checkout, deployed code, and live schema establish how the system behaves. Flag conflicts before carrying old behavior into new code.

## 1. The chapter

Dalen Lawrence is Chapter Director of CFO Circle Los Angeles under Blueprint for Growth, Inc. dba CFO Circle. PeerChair is his operating tool for the chapter and a foundation for his Personal Operating System. Build for Dalen’s workflow. Commercializing PeerChair is deferred.

**A full Circle is 12 enrolled CFOs.** Judge chapter progress by qualified fit calls, enrollment, and the quality of the room.

The product is a confidential, professionally facilitated CFO peer advisory group. The same members meet monthly, in person, for three hours with breakfast. They bring real business decisions and use structured issue processing to get candid input from peers. The **Experience Event** allows qualified prospects to see the format in action. A fit call is required before enrollment.

Sponsors can host or support approved programming. Keep confidential member deliberation CFO-only and uphold the chapter’s no-solicitation boundary. Use **CFO Circle Los Angeles** in chapter-facing copy and **Los Angeles** as the market name. LA-CFO is Dalen’s current public marketing identity. CFO SoCal is reserved for potential regional expansion.

In member-facing copy, lead with sharper judgment and better decisions. Use current chapter materials for the 8 Key Drivers assessment and approved membership or sponsor terms.

## 2. Who belongs in the room

- **Current top finance executive.** Verify the current employer, role, and actual decision authority. A CFO, VP Finance, or Head of Finance can qualify when they hold the top finance seat and exercise CFO-level authority. Interim CFOs sitting in one operating company’s seat and first-time CFOs can qualify.
- **Typical company.** Privately or closely held, founder-led, family-owned, or PE-backed, with enough complexity for real CFO-level decisions. The normal revenue target is **$20M–$500M**, with **$15M as a presumptive floor**. Revenue is a signal, not a filter: weigh operating complexity alongside it. Revenue under $15M lowers the score or raises a concern for the fit call but never excludes someone on its own. A pre-revenue or early-revenue company with substantial funding (for example, a studio that has raised $100M) and a genuinely complex CFO job can still qualify; count capital raised and financing complexity toward Company Scale & Complexity. Preserve unknown private-company revenue. Distinguish revenue from assets under management, capital raised, enterprise value, and systemwide sales.
- **Fit signals.** Look for current strategic decisions and room for peer input: managing up to a CEO, board, investors, or lenders; growth outpacing systems or forecasting; transaction readiness; integration; or developing the finance team. Explore curiosity, candor, discretion, and willingness to be challenged on the fit call. Turn missing evidence into specific questions.
- **Event and referral fit.** Public-company and very large enterprise CFOs are outside the typical member profile but can be considered for an appropriate event. Fractional CFOs can be valuable referral partners. Apply each event’s approved eligibility rules before suggesting invitations.
- **Geography.** Los Angeles County and Orange County are the primary recruiting markets. Out of market lowers **only** the Geography / Practical Fit score. It is never a hard stop and never a reason to end research early. Record the person’s actual county when supported and preserve unknown locations. A LinkedIn location is a lead for verification. Preserve manually set city, market, and pole values. Dalen creates and assigns poles by hand.

## 3. Qualification and scoring

| Dimension | Maximum |
|---|---:|
| CFO Role Authenticity | 20 |
| Company Scale & Complexity | 20 |
| Strategic CFO Environment | 15 |
| Peer Room Value | 20 |
| Development / Need Fit | 15 |
| Geography / Practical Fit | 5 |
| Cultural Evidence | 5 |
| **Total** | **100** |

| Total | Verdict |
|---|---|
| 85–100 | Priority Recruit |
| 65–84 | Strong Prospect |
| 50–64 | Investigate Further |
| Below 50 | Wrong Target |

**Hard stops override any total.** Use **Do Not Pursue — Hard Stop** for a confirmed fractional or outsourced role, a controller without real CFO authority, a primarily service-selling role, a role demonstrably too junior for a CFO seat, a verified and specific inability to realistically participate (being out of market alone never qualifies), or a signal likely to damage trust in the room. Evidence for the last two often comes from Dalen's own conversations, notes, and meeting recaps rather than public sources. Once reliable, current evidence confirms a hard stop, end research and record the reason and source.

Use company leadership or investor materials, reliable public records, and reputable business or trade reporting to verify key facts. Treat aggregators as leads. Resolve conflicting signals about the current employer or role before declaring a hard stop. Keep development and culture near their neutral midpoints when public evidence is thin. Record factual confidence separately from fit.

### Research depth

Research runs in layers so most new connections finish cheaply.

1. **What PeerChair already knows.** Profile, messages, notes, and recaps, with no web search. A recent statement from the person outweighs an old profile field. Stop here when that settles it: a confirmed hard stop, a decline, or an opt-out.
2. **Quick verification.** One targeted search for the person and company, and a second only to settle a specific question. Answer "worth a conversation?" in a short note with the key open question. If two searches find nothing useful on a cold lead, leave it unverified.
3. **Full research.** The seven-part score, source confidence, and fit-call questions. Use it when the answer can change the next move: a fit call is booked, a promising referral or sponsor introduction, or a seat whose authority is genuinely hard to read. Dalen can also request it directly.

**Membership fit and outreach status are separate facts.** A strong CFO can decline. A fractional CFO can be a valuable referral source. Record both, because they lead to different next steps.

Compute the total from the seven dimension scores and use its verdict band. Keep any separate “worth a conversation” recommendation distinct from that verdict. Read the existing research and note-handling code for the current output contract.

## 4. PeerChair data and outreach rules

Verify field names, write paths, and current schema before implementing against this table.

| Concept | How to use it |
|---|---|
| Research score and verdict | Membership fit recommendation based on cited evidence. |
| Event tier (`people.event_tier`) | Invitation segmentation. A+ = VIP, A = qualified prospect, B = unknown or unproven, C = fractional or outsourced, D = outside the intended audience as determined by Dalen, O = opted out. |
| Sponsor appeal (`people.sponsor_tier`) | Separate 1–3 star assessment. Null means unevaluated. |
| Membership (`people.cfo_circle_member`) | Actual membership status. |
| Funnel and relationship state | Pool is the broader universe. Audience represents first-degree LinkedIn connections. Prospect, Qualified, and Member represent different milestones. Verify which flags each UI uses before changing pipeline logic. |
| Consent and suppression | Apply to every send path. A reply moves the conversation to manual handling. Honor opt-outs and person-specific decisions. |

Research can **suggest** an event tier or next action. Preserve consent, membership, funnel state, and manual overrides during research. Keep outreach approval and event eligibility decisions with Dalen. Email preference order is the address supplied by the person, a manually entered address, a LinkedIn-sourced address, then an enrichment-vendor address. Preserve the address the person chose.

Use the current integration identified in the LinkedIn automation sources and repo. Leave retired systems out of new workflows and copy. Normalize LinkedIn profile URLs using the existing identity logic, including host and path conventions and removal of tracking parameters and trailing slashes. Review conflicting identity evidence before a merge or cold outreach to a warm contact.

## 5. How Dalen works with coding agents

- Verify the current code, environment, and relevant data contracts. Use the task request to determine implementation scope.
- When Dalen asks you to implement a change, carry it through validation and deployment when rollout is in scope. When Dalen says “let’s discuss,” pause before committing to an approach or implementing it.
- Send communications only when Dalen has explicitly authorized the send. Record policy changes so later sessions can use the current decision.

## References

- Personal Operating System Charter, Technology Architecture and Capture, Implementation Roadmap, and the LinkedIn and automation sources (kept outside this repository).
- Research protocol and output contract: `src/lib/deepResearch.js` and `src/lib/researchNoteStore.js`.
- [PeerChair repository](https://github.com/dalenlawrence365/peerchair).
