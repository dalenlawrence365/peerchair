"use client"
import { useEffect, useRef, useState } from "react"
import { T } from "@/lib/pipelineTheme"
import TalkButton from "@/components/TalkButton"
import TaskLinks from "@/components/TaskLinks"

// Agents: a read-only org chart. Only titles show; clicking one opens its details below.

const RULES = [
  { key: "on_its_own", label: "On its own" },
  { key: "needs_approval", label: "Needs your yes" },
  { key: "never", label: "Never" },
]
const PERIOD = { per_action: "each time", day: "a day", week: "a week", month: "a month" }

function money(n) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(n) || 0)
}
function when(ts) {
  return new Date(ts).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
}

export default function AgentsPage() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(false)
  const [openId, setOpenId] = useState(null)
  const detailsRef = useRef(null)

  function load() {
    setError(false)
    fetch("/api/agents").then(async function (r) {
      const d = await r.json()
      if (!r.ok) throw new Error(d.error)
      setData(d)
    }).catch(function () { setError(true) })
  }
  useEffect(load, [])
  useEffect(function () {
    if (openId && detailsRef.current) detailsRef.current.scrollIntoView({ block: "nearest" })
  }, [openId])

  const positions = (data && data.agents) || []
  const picked = positions.find(function (p) { return p.id === openId })

  // While a search is running, look for its results every 15 seconds.
  const searching = positions.some(function (p) { return (p.research || []).some(isLooking) })
  useEffect(function () {
    if (!searching) return
    const t = setInterval(function () {
      fetch("/api/agents").then(function (r) { return r.ok ? r.json() : null }).then(function (d) { if (d) setData(d) }).catch(function () {})
    }, 15000)
    return function () { clearInterval(t) }
  }, [searching])

  return (
    <main style={{ padding: "26px 32px 64px" }}>
      <style>{CHART_CSS}</style>
      <h1 style={{ fontSize: 26, fontWeight: 600, letterSpacing: -0.4, margin: "0 0 22px" }}>Agents</h1>

      {error ? (
        <div role="alert" style={{ color: T.danger }}>
          The agents could not be loaded.{" "}
          <button onClick={load} style={{ font: "inherit", color: T.accent, background: "none", border: 0, padding: 0, cursor: "pointer", textDecoration: "underline" }}>Try again</button>
        </div>
      ) : !data ? (
        <div style={{ color: T.textSecondary }}>Loading agents…</div>
      ) : (
        <>
          <div className="org">
            <ul>
              <li>
                <div className="org-box org-top">Dalen</div>
                <Branch nodes={buildTree(positions)} openId={openId} onPick={function (id) { setOpenId(id === openId ? null : id) }} />
              </li>
            </ul>
          </div>
          <div id="agent-details" ref={detailsRef} style={{ maxWidth: 680, margin: "28px auto 0" }}>
            {picked ? <AgentCard key={picked.id} a={picked} onChanged={load} /> : null}
          </div>
        </>
      )}
    </main>
  )
}

// "Business" and "Personal" group the chart but are not jobs. They are stored as positions
// with no AI budget and nobody in them, so they have no details to open.
function isHeading(p) { return !p.status && Number(p.budget_usd) === 0 }

// Puts each position under the one it reports to. Anything without a boss on the chart
// (or caught in a reporting loop) sits directly under Dalen, so nobody can go missing.
function buildTree(positions) {
  const placed = new Set()
  function grow(p) {
    placed.add(p.id)
    return { ...p, children: positions.filter(function (c) { return c.reports_to === p.id && !placed.has(c.id) }).map(grow) }
  }
  const ids = new Set(positions.map(function (p) { return p.id }))
  const top = positions.filter(function (p) { return !ids.has(p.reports_to) }).map(grow)
  positions.forEach(function (p) { if (!placed.has(p.id)) top.push(grow(p)) })
  return top
}

function Branch({ nodes, openId, onPick }) {
  if (nodes.length === 0) return null
  return (
    <ul>
      {nodes.map(function (n) {
        const open = n.id === openId
        return (
          <li key={n.id}>
            {isHeading(n)
              ? <div className="org-box org-heading">{n.title}</div>
              : <button type="button" className="org-box" aria-expanded={open} aria-controls="agent-details" onClick={function () { onPick(n.id) }}>{n.title}</button>}
            <Branch nodes={n.children} openId={openId} onPick={onPick} />
          </li>
        )
      })}
    </ul>
  )
}

const LINE = "#cbd5e1"
const CHART_CSS = `
  .org { overflow-x: auto; padding: 4px 0 8px; }
  .org ul { display: flex; justify-content: center; list-style: none; margin: 0; padding: 24px 0 0; position: relative; }
  .org > ul { width: max-content; min-width: 100%; padding-top: 0; }
  .org li { display: flex; flex-direction: column; align-items: center; position: relative; padding: 24px 6px 0; }
  .org > ul > li { padding-top: 0; }
  .org li ul::before { content: ""; position: absolute; top: 0; left: 50%; height: 24px; border-left: 1px solid ${LINE}; }
  .org li li::before { content: ""; position: absolute; top: 0; left: 50%; height: 24px; border-left: 1px solid ${LINE}; }
  .org li li::after { content: ""; position: absolute; top: 0; left: 0; right: 0; border-top: 1px solid ${LINE}; }
  .org li li:first-child::after { left: 50%; }
  .org li li:last-child::after { right: 50%; }
  .org-box { font: inherit; font-weight: 600; color: ${T.textPrimary}; background: ${T.cardBg}; border: 1px solid ${LINE};
    border-radius: 8px; padding: 10px 12px; width: 116px; box-sizing: border-box; min-height: 64px; line-height: 1.35; text-align: center;
    display: flex; align-items: center; justify-content: center; }
  button.org-box { cursor: pointer; }
  button.org-box:hover { border-color: ${T.accent}; }
  button.org-box:focus-visible { outline: 2px solid ${T.accent}; outline-offset: 2px; }
  button.org-box[aria-expanded="true"] { border-color: ${T.accent}; background: #eff6ff; }
  .org-heading { background: ${T.poolBg}; color: ${T.textSecondary}; }
  .task { font: inherit; font-size: 14px; color: ${T.textPrimary}; text-align: left; background: none; border: 0; border-radius: 8px;
    width: 100%; display: flex; gap: 10px; align-items: baseline; padding: 11px 14px; cursor: pointer; }
  .task:hover { background: ${T.bg}; }
  .task:focus-visible { outline: 2px solid ${T.accent}; }
  .org-top { background: ${T.sidebarBg}; border-color: ${T.sidebarBg}; color: #fff; }
`

function AgentCard({ a, onChanged }) {
  const working = a.status === "active"
  const budget = Number(a.budget_usd) || 0
  const spent = Number(a.spent_usd) || 0
  const pct = budget > 0 ? Math.min(100, (spent / budget) * 100) : (spent > 0 ? 100 : 0)
  const over = spent >= budget
  const access = a.access || []
  const authority = a.authority || []
  const activity = a.activity || []
  const research = a.research || []

  return (
    <article style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 10, padding: "18px 20px", overflowWrap: "anywhere" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>{a.title}</h2>
        <span style={{
          fontSize: 12, fontWeight: 600, padding: "3px 10px", borderRadius: 999, whiteSpace: "nowrap",
          background: working ? T.successBg : T.poolBg, color: working ? T.memberText : T.poolText,
        }}>{working ? "Active" : "Not active"}</span>
      </div>
      {a.mission ? <p style={{ margin: "8px 0 0", color: T.textSecondary }}>{a.mission}</p> : null}

      <div style={{ marginTop: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13 }}>
          <span>AI cost this month</span>
          <span style={{ fontVariantNumeric: "tabular-nums", color: over ? T.danger : T.textPrimary }}>{money(spent)} of {money(budget)}</span>
        </div>
        <div aria-hidden="true" style={{ height: 6, borderRadius: 999, background: T.borderSoft, marginTop: 6, overflow: "hidden" }}>
          <div style={{ width: pct + "%", height: "100%", background: over ? T.danger : T.accent }} />
        </div>
        <a href="/spend" style={{ display: "inline-block", marginTop: 6, fontSize: 13, color: T.accent, textUnderlineOffset: 3 }}>See all AI spending</a>
        {a.runs_without_cost > 0 ? (
          <div style={{ fontSize: 12, color: T.textSecondary, marginTop: 5 }}>
            {a.runs_without_cost} {a.runs_without_cost === 1 ? "entry has" : "entries have"} no cost recorded, so the total may be low.
          </div>
        ) : null}
      </div>

      <Section title="Tasks">
        {research.length === 0 ? <div style={{ color: T.textSecondary }}>No tasks yet.</div> : research.map(function (j) { return <Task key={j.id} j={j} onChanged={onChanged} /> })}
      </Section>

      <Section title="What it has done lately">
        {activity.length === 0 ? <div style={{ color: T.textSecondary }}>Nothing yet.</div> : activity.map(function (x, i) {
          return (
            <div key={i} style={{ marginBottom: 6 }}>
              <span style={{ color: T.textSecondary }}>{when(x.at)}: </span>{x.action}{x.outcome ? <span style={{ color: T.textSecondary }}> ({x.outcome})</span> : null}
            </div>
          )
        })}
      </Section>

      <Section title="What it may do">
          {authority.length === 0 ? <div style={{ color: T.textSecondary }}>Not decided yet.</div> : null}
          {RULES.map(function (r) {
            const rows = authority.filter(function (x) { return x.rule === r.key })
            if (rows.length === 0) return null
            return (
              <Row key={r.key} label={r.label}>
                {rows.map(function (x, i) {
                  const limit = x.spending_limit == null || x.rule === "never" ? "" : Number(x.spending_limit) === 0 ? " (no spending)" : " (up to " + money(x.spending_limit) + " " + PERIOD[x.spending_period] + ")"
                  return <div key={i}>{x.action}{limit}</div>
                })}
              </Row>
            )
          })}
      </Section>

      <Section title="What it may see">
          {access.length === 0 ? <div style={{ color: T.textSecondary }}>Not decided yet.</div> : null}
          {access.map(function (x, i) {
            return (
              <Row key={i} label={x.can_change ? "See and change" : x.can_view ? "See only" : "No access"}>
                {x.resource}{x.limits ? <span style={{ color: T.textSecondary }}> ({x.limits})</span> : null}
              </Row>
            )
          })}
      </Section>
    </article>
  )
}

const VERDICT = { better: "Better", similar: "Similar", cheaper: "Cheaper" }

function safeLink(u) { return /^https?:\/\//i.test(u || "") ? u : null }

function ShopLink({ url, children }) {
  const href = safeLink(url)
  return href
    ? <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: T.accent, textUnderlineOffset: 3 }}>{children}</a>
    : <span>{children}</span>
}

// One thing the agent was asked to look for. Click it to see the options from its latest search.
function isLooking(j) { return j.status === "waiting" || j.status === "working" }

function Task({ j, onChanged }) {
  const ex = j.example || {}
  const found = j.found || []
  const looking = isLooking(j)
  const title = (j.request || "").split(/(?<=[.!?])\s|\n/)[0]   // a refined request starts with its short name
  const [open, setOpen] = useState(false)
  const state = looking ? "Looking now" : j.status === "failed" ? "Didn't finish"
    : found.length === 1 ? "1 option" : found.length + " options"
  return (
    <div style={{ border: "1px solid " + T.border, borderRadius: 8, marginBottom: 8 }}>
      <button type="button" className="task" aria-expanded={open} onClick={function () { setOpen(!open) }}>
        <span aria-hidden="true" style={{ color: T.textSecondary }}>{open ? "▾" : "▸"}</span>
        <span style={{ flex: 1, minWidth: 0, fontWeight: 600 }}>{title || ex.name || "Search"}</span>
        <span style={{ color: j.status === "failed" ? T.danger : T.textSecondary, whiteSpace: "nowrap" }}>{state}</span>
      </button>
      {open ? <div style={{ padding: "0 14px 14px" }}>
      {ex.name || safeLink(j.example_url) ? (
        <div style={{ color: T.textSecondary, marginTop: 2 }}>
          Your example: <ShopLink url={j.example_url}>{ex.name || "open it"}</ShopLink>{ex.price != null ? ", " + money(ex.price) : ""}
        </div>
      ) : null}
      {j.request && j.request !== title ? <div style={{ color: T.textSecondary, marginTop: 2 }}>Looking for: {j.request}</div> : null}
      {looking ? <p style={{ margin: "8px 0 0" }}>Looking now. The new options show up here in a few minutes.</p> : null}
      {j.status === "failed" ? <p style={{ margin: "8px 0 0", color: T.danger }}>{j.problem || "This search didn't finish."}</p> : null}
      {j.status === "ready" && j.summary ? <p style={{ margin: "8px 0 0" }}>{j.summary}</p> : null}

      <TaskLinks id={j.id} liked={j.liked} onChanged={onChanged} />

      <div style={{ marginTop: 12 }}>
        <TalkButton topic="purchasing" id={j.id} label="Talk about this" who="Purchasing Manager" opening="What would you like to change about this search?" onChanged={onChanged} />
      </div>

      <ol style={{ listStyle: "none", margin: "10px 0 0", padding: 0, display: "grid", gap: 10 }}>
        {found.map(function (o, i) {
          const facts = [VERDICT[o.verdict], o.rating ? "Rated " + o.rating : null, o.shipping, o.returns].filter(Boolean).join(" · ")
          return (
            <li key={i} style={{ background: T.bg, borderRadius: 8, padding: "12px 14px", display: "flex", gap: 16, alignItems: "flex-start" }}>
              <Picture o={o} />
              <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 14 }}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>{o.name}</span>
                <span style={{ fontSize: 15, fontWeight: 600, whiteSpace: "nowrap" }}>{o.price_usd != null ? money(o.price_usd) : "No price found"}</span>
              </div>
              {o.price_usd != null ? (
                <div style={{ marginTop: 2, color: o.price_confirmed ? T.memberText : "#92400e" }}>
                  {o.price_confirmed ? "Price confirmed on the shop's page" : "Price not confirmed, so check it on the shop's page"}
                </div>
              ) : null}
              {facts ? <div style={{ marginTop: 2, color: T.textSecondary }}>{facts}</div> : null}
              {o.why ? <div style={{ marginTop: 6 }}>{o.why}</div> : null}
              {o.watch_out ? <div style={{ marginTop: 4 }}><strong style={{ fontWeight: 600 }}>Watch out:</strong> {o.watch_out}</div> : null}
              {safeLink(o.url) ? <div style={{ marginTop: 8, fontSize: 14, fontWeight: 600 }}><ShopLink url={o.url}>{o.seller ? "View at " + o.seller : "View at the shop"}</ShopLink></div> : null}
              </div>
            </li>
          )
        })}
      </ol>
      {j.checked_at ? <div style={{ marginTop: 6, fontSize: 12, color: T.textSecondary }}>Checked {when(j.checked_at)}</div> : null}
      </div> : null}
    </div>
  )
}

// The product picture, which also opens the shop. Shows nothing if there isn't one or it won't load.
function Picture({ o }) {
  const [broken, setBroken] = useState(false)
  if (broken || !/^https:\/\//i.test(o.image_url || "")) return null
  const img = <img src={o.image_url} alt={o.name} loading="lazy" referrerPolicy="no-referrer" onError={function () { setBroken(true) }}
    style={{ width: 160, height: 160, objectFit: "contain", background: "#fff", border: "1px solid " + T.border, borderRadius: 6, display: "block" }} />
  const href = safeLink(o.url)
  return <div style={{ flexShrink: 0 }}>{href ? <a href={href} target="_blank" rel="noopener noreferrer">{img}</a> : img}</div>
}

function Section({ title, children }) {
  return (
    <section style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid " + T.borderSoft, fontSize: 13 }}>
      <h3 style={{ fontSize: 13, fontWeight: 600, margin: "0 0 8px" }}>{title}</h3>
      {children}
    </section>
  )
}

function Row({ label, children }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "110px 1fr", gap: 10, marginBottom: 6 }}>
      <div style={{ color: T.textSecondary }}>{label}</div>
      <div>{children}</div>
    </div>
  )
}
