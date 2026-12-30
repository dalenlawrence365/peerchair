"use client"
import { useEffect, useState } from "react"
import AppSidebar from "@/components/AppSidebar"
import { T } from "@/lib/pipelineTheme"
import { REPORT_CSS } from "@/lib/reportStyles"

// AI spending. What each paid call costs, which position it was for, and how heavy each day was.

const SINCE = "December 30, 2026"   // the day every paid call began recording itself
const SHADES = [["#f1f5f9", T.textSecondary], ["#dbeafe", T.textPrimary], ["#93c5fd", T.textPrimary], ["#2563eb", "#ffffff"], ["#1e3a8a", "#ffffff"]]

const PLAN = "Claude plan"

const usd = (v) => v == null ? "not known" : v > 0 && v < 0.01 ? "under 1¢" : "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const count = (n, one) => Number(n).toLocaleString("en-US") + " " + one + (Number(n) === 1 ? "" : "s")
const tokens = (n) => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + "M" : n >= 1000 ? Math.round(n / 1000) + "K" : String(n)
const date = (s, opts) => new Date(s + "T12:00:00").toLocaleDateString("en-US", opts)
const monthName = (s) => date(s, { month: "long", year: "numeric" })
const la = (s, opts) => new Date(s).toLocaleString("en-US", { timeZone: "America/Los_Angeles", ...opts })

export default function SpendPage() {
  const [r, setR] = useState(null)
  const [month, setMonth] = useState("")
  const [error, setError] = useState("")

  useEffect(() => {
    let current = true
    fetch("/api/spend" + (month ? "?month=" + month : ""), { cache: "no-store" })
      .then((res) => {
        if (res.status === 401) { window.location.href = "/?next=/spend"; return null }
        return res.json().then((d) => { if (current) { if (res.ok) { setR(d); setError("") } else setError(d.error) } })
      })
      .catch(() => { if (current) setError("The report didn’t load. Check your connection and refresh.") })
    return () => { current = false }
  }, [month])

  return (
    <div className="mc-shell">
      <style dangerouslySetInnerHTML={{ __html: REPORT_CSS + CSS }} />
      <div className="mc-side"><AppSidebar /></div>
      <main className="mc">
        <a className="mc-back" href="/m">‹ PeerChair</a>
        <h1>AI spending</h1>
        {error ? <p className="mc-note neg">{error}</p> : null}
        {r ? <Report r={r} onMonth={setMonth} /> : error ? null : <p className="mc-date">Loading…</p>}
      </main>
    </div>
  )
}

function Report({ r, onMonth }) {
  const bills = r.bills || [], ai = bills.filter((b) => b.is_ai)
  const aiBills = ai.reduce((a, b) => a + b.amount, 0)
  const top = (r.positions || [])[0]
  return (
    <>
      <p className="mc-date">
        <select className="sp-month" aria-label="Month" value={r.month.slice(0, 7)} onChange={(e) => onMonth(e.target.value)}>
          {months(r).map((m) => <option key={m} value={m.slice(0, 7)}>{monthName(m)}</option>)}
        </select>
      </p>

      <p className="mc-lead">The app’s own AI calls cost <b>{usd(r.total)}</b>{top && top.cost > 0 ? <>, most of it for the <b>{top.title}</b></> : null}.
        {ai.length ? <> The AI bills in QuickBooks came to <b>{usd(aiBills)}</b>.</> : null}</p>

      <div className="mc-kpis">
        <div className="mc-kpi"><span>Paid calls by the app</span><b>{usd(r.total)}</b><small>{count(r.calls, "call")}. {usd(r.before)} the month before.</small></div>
        <div className="mc-kpi"><span>AI bills paid</span><b>{ai.length ? usd(aiBills) : "—"}</b><small>{ai.length ? "Plans and credit, from QuickBooks" : "None found in QuickBooks"}</small></div>
      </div>

      <Calendar days={r.days} updated={r.plan_updated} />

      <section className="mc-card">
        <h2>Where the calls went</h2>
        {r.positions ? <table>
          <thead><tr><th>Position and type of call</th><th className="r">Calls</th><th className="r">Cost</th></tr></thead>
          <tbody>{r.positions.map((p) => [
            <tr key={p.title} className="mc-subt sp-pos"><td>{p.title}<Bar part={p.cost} of={r.positions[0].cost} /></td><td className="r">{p.calls}</td><td className="r">{usd(p.cost)}</td></tr>,
            ...p.types.map((t) => <tr key={p.title + t.label}><td className="sp-type">{t.label}<span className="mc-sub">{t.services.join(", ")}</span></td><td className="r">{t.calls}</td><td className="r">{usd(t.cost)}</td></tr>),
          ])}</tbody>
          <tfoot><tr><td>Total</td><td className="r">{r.calls}</td><td className="r">{usd(r.total)}</td></tr></tfoot>
        </table> : <p>No paid calls recorded this month.</p>}
        <p className="mc-note">{r.estimated > 0 ? usd(r.estimated) + " of this is worked out from the services’ price lists; the rest is the cost the service reported. " : ""}
          {r.unknown ? count(r.unknown, "call") + " ended without an answer, so the cost isn’t known and isn’t in the total. " : ""}
          Which position each type belongs to is Claude’s first placement. Say so if one belongs somewhere else and it moves, past calls included.</p>
      </section>

      {r.services ? <section className="mc-card">
        <h2>By service</h2>
        <table>
          <thead><tr><th>Service</th><th className="r">Calls</th><th className="r">Cost</th></tr></thead>
          <tbody>{r.services.map((s) => <tr key={s.service + s.model}><td>{s.service}<span className="mc-sub">{s.model}</span></td><td className="r">{s.calls}</td><td className="r">{usd(s.cost)}</td></tr>)}</tbody>
        </table>
      </section> : null}

      <section className="mc-card">
        <h2>Bills paid</h2>
        {bills.length ? <table>
          <thead><tr><th>Service</th><th className="r">Charges</th><th className="r">Paid</th></tr></thead>
          <tbody>{bills.map((b) => <tr key={b.vendor}><td>{b.vendor}{b.is_ai ? null : <span className="mc-sub">Not AI</span>}</td><td className="r">{b.count}</td><td className="r">{usd(b.amount)}</td></tr>)}</tbody>
        </table> : <p>None found in QuickBooks for this month.</p>}
        <p className="mc-note">Don’t add these to the calls above. Some of this money buys the credit those calls use up.
          {r.bills_read_at ? " Copied from the Lawrence Enterprises books on " + la(r.bills_read_at, { month: "long", day: "numeric" }) + ". It doesn’t update by itself yet, and the personal books aren’t included." : ""}</p>
      </section>

      <section className="mc-card">
        <h2>Not charged per call</h2>
        <p>Building in Claude, the Email Desk’s picks and the scheduled jobs run inside your Claude plan, so they cost nothing extra each time.</p>
        {(r.no_charge || []).map((n) => <p key={n.label + n.unit}>{n.label}: <b>{count(n.units, n.unit.replace(/s$/, ""))}</b> through {n.service}</p>)}
      </section>

      {r.recent ? <section className="mc-card">
        <h2>Latest calls</h2>
        <table>
          <thead><tr><th>What</th><th className="r">Cost</th></tr></thead>
          <tbody>{r.recent.map((c, i) => <tr key={c.at + i}><td>{c.label}<span className="mc-sub">{la(c.at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {c.position} · {c.service}{c.status === "failed" ? " · didn’t go through" : ""}</span></td>
            <td className="r">{c.basis === "no_charge" ? "no charge" : usd(c.cost)}</td></tr>)}</tbody>
        </table>
      </section> : null}

      <section className="mc-card">
        <h2>What this counts</h2>
        <p>Every paid call the app makes has been recorded since <b>{SINCE}</b>. Before that, only CFO research and the Purchasing Manager left a record, so earlier months look smaller than they were.</p>
        <p>Outlook, Calendly and similar services don’t charge per call, so their calls aren’t listed.</p>
      </section>
    </>
  )
}

function months(r) {
  const out = []
  let [y, m] = r.today.split("-").map(Number)
  for (;;) {
    const key = y + "-" + String(m).padStart(2, "0") + "-01"
    out.push(key)
    if (!r.first_month || key <= r.first_month) return out
    if (--m === 0) { m = 12; y-- }
  }
}

function Bar({ part, of }) {
  return <span className="mc-mb"><i style={{ left: 0, width: (of > 0 ? Math.max(part / of * 100, part > 0 ? 1 : 0) : 0) + "%", background: T.accent }} /></span>
}

// The last 30 days, shaded by how many tokens were used. Tokens the AI only re-read are left out of
// the shading: they are most of the count, cost about a twentieth as much, and would hide the pattern.
function Calendar({ days, updated }) {
  const [only, setOnly] = useState("")
  const services = [...new Set(days.flatMap((d) => (d.services || []).map((s) => s.service)))].sort()
  const part = (d) => (d.services || []).find((s) => s.service === only)
  const size = (d) => !only ? d.app_new + (d.plan_new || 0) : only === PLAN ? d.plan_new || 0 : (part(d) || { new: 0 }).new
  const max = Math.max(...days.map(size), 1)
  const [open, setOpen] = useState(() => days.reduce((a, d) => size(d) > size(a) ? d : a, days[0]).day)
  const shade = (d) => size(d) ? Math.min(4, 1 + Math.floor(size(d) / max * 4)) : 0
  const blanks = new Date(days[0].day + "T12:00:00").getDay()
  const d = days.find((x) => x.day === open)
  return (
    <section className="mc-card">
      <h2>Tokens per day, last 30 days</h2>
      <div className="sp-pick" role="group" aria-label="Service">
        {["", PLAN, ...services].map((s) => <button key={s} type="button" aria-pressed={only === s} onClick={() => setOnly(s)}>{s || "All"}</button>)}
      </div>
      <div className="sp-cal">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((w) => <span key={w} className="sp-wd">{w}</span>)}
        {Array.from({ length: blanks }, (_, i) => <span key={i} />)}
        {days.map((x) => {
          const [bg, ink] = SHADES[shade(x)], n = size(x)
          const label = date(x.day, { month: "long", day: "numeric" }) + ": " + (n ? tokens(n) + " tokens" : "nothing recorded")
          return <button key={x.day} type="button" className="sp-day" style={{ background: bg, color: ink }} aria-pressed={open === x.day} aria-label={label} title={label} onClick={() => setOpen(x.day)}>
            <span>{x.day.endsWith("-01") || x === days[0] ? date(x.day, { month: "short", day: "numeric" }) : Number(x.day.slice(8))}</span>
            <b>{n ? tokens(n) : ""}</b>
          </button>
        })}
      </div>
      <p className="sp-key"><span>Light</span>{SHADES.slice(1).map(([bg]) => <i key={bg} style={{ background: bg }} />)}<span>Heavy</span></p>

      <div className="sp-detail" aria-live="polite">
        <h3>{date(d.day, { weekday: "long", month: "long", day: "numeric" })}</h3>
        {d.plan_new != null && (!only || only === PLAN) ? <p>Building in Claude: <b>{tokens(d.plan_new)}</b> tokens, plus {tokens(d.plan_read)} re-read. At pay-per-use prices that would have been about {usd(d.plan_value)}; your plan covers it. {d.plan_note}</p> : null}
        {(d.services || []).filter((s) => !only || s.service === only).map((s) => <p key={s.service}>{s.service}: <b>{tokens(s.new)}</b> tokens in {count(s.calls, "call")}, costing {usd(s.cost)}.</p>)}
        {!size(d) && !(only ? part(d) : d.app_calls) ? <p>Nothing recorded. That doesn’t mean nothing was used.</p> : null}
      </div>
      <p className="mc-note">Counts the app’s own calls and Claude’s work in this project’s threads. It leaves out your other Claude chats and projects, the scheduled jobs and ChatGPT: those accounts show how much of the plan’s limit is used, not tokens per day.
        {updated ? " The Claude part was last read " + la(updated, { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) + " and doesn’t update by itself yet." : ""}</p>
    </section>
  )
}

const CSS = `
.sp-month { font: inherit; font-size: 16px; min-height: 44px; padding: 8px 12px; border-radius: 10px; border: 1px solid ${T.border}; background: ${T.cardBg}; color: ${T.textPrimary}; }
.sp-pick { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.mc .sp-pick button { font-size: 14px; padding: 6px 12px; }
.mc .sp-pick button[aria-pressed="true"] { background: ${T.textPrimary}; border-color: ${T.textPrimary}; color: #ffffff; }
.sp-cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
.sp-wd { font-size: 12px; color: ${T.textSecondary}; text-align: center; }
.mc button.sp-day { display: flex; flex-direction: column; justify-content: space-between; align-items: flex-start; min-height: 52px; padding: 5px 6px; border: 0; border-radius: 6px; line-height: 1.2; text-align: left; font-variant-numeric: tabular-nums; }
.mc button.sp-day[aria-pressed="true"] { outline: 2px solid ${T.textPrimary}; outline-offset: 1px; }
.sp-day span { font-size: 11px; white-space: nowrap; }
.sp-day b { font-size: 13px; }
.mc p.sp-key { display: flex; align-items: center; justify-content: flex-end; gap: 4px; margin: 10px 0 0; font-size: 12px; color: ${T.textSecondary}; }
.sp-key i { width: 18px; height: 12px; border-radius: 3px; }
.sp-key span { margin: 0 2px; }
.sp-detail { margin-top: 12px; padding-top: 12px; border-top: 1px solid ${T.border}; font-size: 15px; }
.sp-detail h3 { font-size: 15px; font-weight: 600; margin: 0 0 4px; }
.mc tr.sp-pos td { border-bottom: 0; padding-top: 14px; }
.mc td.sp-type { padding-left: 14px; }
`
