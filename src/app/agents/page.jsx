"use client"
import { useEffect, useState } from "react"
import { T } from "@/lib/pipelineTheme"

// Agents: a read-only look at every AI agent, its limits and its month so far.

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

  function load() {
    setError(false)
    fetch("/api/agents").then(async function (r) {
      const d = await r.json()
      if (!r.ok) throw new Error(d.error)
      setData(d)
    }).catch(function () { setError(true) })
  }
  useEffect(load, [])

  const agents = (data && data.agents) || []
  const waiting = (data && data.not_set_up) || []

  return (
    <main style={{ padding: "26px 32px 64px", maxWidth: 1080 }}>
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
          {agents.length === 0 ? <div style={{ color: T.textSecondary }}>No agent is set up yet.</div> : null}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 420px), 1fr))", gap: 16, alignItems: "start" }}>
            {agents.map(function (a) { return <AgentCard key={a.id} a={a} /> })}
          </div>

          {waiting.length > 0 ? (
            <section style={{ marginTop: 34 }}>
              <h2 style={{ fontSize: 15, fontWeight: 600, margin: "0 0 8px" }}>Named, not set up yet</h2>
              <div style={{ color: T.textSecondary }}>{waiting.map(function (w) { return w.title }).join(", ")}</div>
            </section>
          ) : null}
        </>
      )}
    </main>
  )
}

function AgentCard({ a }) {
  const working = a.status === "active"
  const budget = Number(a.budget_usd) || 0
  const spent = Number(a.spent_usd) || 0
  const pct = budget > 0 ? Math.min(100, (spent / budget) * 100) : (spent > 0 ? 100 : 0)
  const over = spent >= budget
  const access = a.access || []
  const authority = a.authority || []
  const activity = a.activity || []

  return (
    <article style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 10, padding: "18px 20px", overflowWrap: "anywhere" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>{a.title}</h2>
        <span style={{
          fontSize: 12, fontWeight: 600, padding: "3px 10px", borderRadius: 999, whiteSpace: "nowrap",
          background: working ? T.successBg : T.poolBg, color: working ? T.memberText : T.poolText,
        }}>{working ? "Active" : "Not active yet"}</span>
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
        {a.runs_without_cost > 0 ? (
          <div style={{ fontSize: 12, color: T.textSecondary, marginTop: 5 }}>
            {a.runs_without_cost} {a.runs_without_cost === 1 ? "entry has" : "entries have"} no cost recorded, so the total may be low.
          </div>
        ) : null}
      </div>

      <Section title="What it has done lately">
        {activity.length === 0 ? <div style={{ color: T.textSecondary }}>Nothing yet.</div> : activity.map(function (x, i) {
          return (
            <div key={i} style={{ marginBottom: 6 }}>
              <span style={{ color: T.textSecondary }}>{when(x.at)}: </span>{x.action}{x.outcome ? <span style={{ color: T.textSecondary }}> ({x.outcome})</span> : null}
            </div>
          )
        })}
      </Section>

      {authority.length > 0 ? (
        <Section title="What it may do">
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
      ) : null}

      {access.length > 0 ? (
        <Section title="What it may see">
          {access.map(function (x, i) {
            return (
              <Row key={i} label={x.can_change ? "See and change" : x.can_view ? "See only" : "No access"}>
                {x.resource}{x.limits ? <span style={{ color: T.textSecondary }}> ({x.limits})</span> : null}
              </Row>
            )
          })}
        </Section>
      ) : null}
    </article>
  )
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
