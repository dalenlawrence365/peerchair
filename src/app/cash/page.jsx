"use client"
import { useCallback, useEffect, useState } from "react"
import AppSidebar from "@/components/AppSidebar"
import { FONT_FAMILY, FONT_SERIF, T } from "@/lib/pipelineTheme"

// Morning cash report. One address for the phone and the Mac: on a narrow screen it is just the
// report; on a wide one PeerChair's left bar is beside it.

const BOOK_NAMES = { LBA: "LBA (Lawrence Enterprises)", Personal: "Personal" }
const money = (v, digits) => v == null ? "—" : (v < 0 ? "−\u2060$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
const usd = (v) => money(v, 0)
const usd2 = (v) => money(v, 2)
const day = (s) => s ? new Date(s + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "—"
const la = (s, opts) => new Date(s).toLocaleString("en-US", { timeZone: "America/Los_Angeles", ...opts })

export default function CashPage() {
  const [r, setR] = useState(null)
  const [error, setError] = useState("")

  const load = useCallback(() => fetch("/api/morning-cash", { cache: "no-store" })
    .then((res) => {
      if (res.status === 401) { window.location.href = "/?next=/cash"; return null }
      return res.json().then((d) => { if (res.ok) { setR(d); setError("") } else setError(d.error) })
    })
    .catch(() => setError("The report didn’t load. Check your connection and refresh.")), [])

  // A page left open on the phone or Mac picks up the new day's numbers when it is looked at again.
  useEffect(() => {
    load()
    const again = () => { if (document.visibilityState === "visible") load() }
    document.addEventListener("visibilitychange", again)
    return () => document.removeEventListener("visibilitychange", again)
  }, [load])

  return (
    <div className="mc-shell">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="mc-side"><AppSidebar /></div>
      <main className="mc">
        <a className="mc-back" href="/m">‹ PeerChair</a>
        <h1>Morning cash report</h1>
        {r ? <Report r={r} reload={load} /> : <p className="mc-date">{error || "Loading…"}</p>}
        {r && error ? <p className="mc-note neg">{error}</p> : null}
      </main>
    </div>
  )
}

function Report({ r, reload }) {
  const old = Date.now() - new Date(r.saved_at).getTime() > 26 * 3600000
  return (
    <>
      <p className="mc-date">{new Date(r.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
        <span className={"mc-sub" + (old ? " neg" : "")}>{old ? "Today’s numbers haven’t come in. These are from " : "QuickBooks numbers as of "}
          {la(r.saved_at, { weekday: "short", hour: "numeric", minute: "2-digit" })}</span></p>

      <p className="mc-lead">Household cash at the bank is <b>{usd(r.burn.cash_total)}</b>
        {r.burn.days_left != null ? <>, which lasts about <b>{r.burn.days_left}</b> days at the recent burn of <b>{usd(r.burn.per_day)}</b> a day</> : null}.
        {" "}In <b>{r.flowSum.last_month}</b>, LBA’s cash flow was <b>{usd(r.flowSum.lba_last)}</b> and the household’s was <b>{usd(r.flowSum.hh_last)}</b>.</p>

      <Transfer r={r} />

      <div className="mc-kpis">
        <Kpi label="LBA cash flow, last full month" value={usd(r.flowSum.lba_last)} note="Income minus spending, no transfers" />
        <Kpi label="Household cash flow, last full month" value={usd(r.flowSum.hh_last)} note="LBA plus personal" />
        <Kpi label="Cash at the bank" value={usd(r.burn.cash_total)} note="LBA plus personal checking" />
        <Kpi label="Days of cash" value={r.burn.days_left == null ? "—" : r.burn.days_left} note="At the last 3 full months’ household burn" />
      </div>

      <Activity r={r} reload={reload} />

      <section className="mc-card">
        <h2>Cash</h2>
        <Grouped head={["Account", "At bank", "In books"]} rows={r.cash} sums={r.cashSum} name="account" keys={["at_bank", "in_books"]} />
        <p className="mc-note">{r.notes.cash}</p>
      </section>

      <section className="mc-card">
        <h2>Cards</h2>
        <Grouped head={["Card", "Owed", "End of last month", "Change"]} rows={r.cards} sums={r.cardSum} name="card" keys={["owed", "prev", "change"]} />
        <p className="mc-note">Owed is what the card companies last reported. End of last month is each card’s balance in QuickBooks on the last day of last month. Change is month to date: red means you owe more than at the start of the month, green means you’ve paid it down. Due dates and minimum payments aren’t in QuickBooks yet.</p>
      </section>

      <Due title="Next 14 days: LBA" list={r.due.LBA} today={r.date} />
      <Due title="Next 14 days: personal" list={r.due.Personal} today={r.date} />
      <p className="mc-note mc-gap">{r.notes.due}</p>

      <Flow r={r} />
      <Feeds feeds={r.feeds} />
    </>
  )
}

function Kpi({ label, value, note }) {
  return <div className="mc-kpi"><span>{label}</span><b>{value}</b><small>{note}</small></div>
}

function Transfer({ r }) {
  const p = r.plan, n = r.notes, go = p.from_personal > 0
  return (
    <section className={"mc-card mc-flag " + (go ? "mc-go" : "mc-ok")}>
      <h2>Move money to LBA?</h2>
      {go ? <>
        <p className="mc-big">Yes. Move about <b>{usd(p.from_personal)}</b> from personal to {n.main} before <b>{day(p.first_due)}</b>.</p>
        <p>LBA has <b>{usd2(p.biz_out)}</b> of payments due from {n.main} in the next 14 days, and it holds <b>{usd2(p.main)}</b> in the register. That counts moving the <b>{usd2(p.from_spare)}</b> in {n.spare} over too, and keeps a {n.cushion} cushion.</p>
        <p>After the move and everything listed below, personal checking should end the two weeks near <b>{usd(p.personal_after)}</b>.</p>
      </> : <>
        <p className="mc-big">No. {n.main} {p.from_spare > 0 ? <>plus <b>{usd2(p.from_spare)}</b> from {n.spare} cover</> : "covers"} the next 14 days of LBA payments.</p>
        <p>LBA payments due: <b>{usd2(p.biz_out)}</b>. {n.main} in the register: <b>{usd2(p.main)}</b>.</p>
      </>}
      {p.flex_out > 0 ? <p className="mc-note">Not counted: {n.flex} (<b>{usd2(p.flex_out)}</b>). Paying it in the same window would make the move about <b>{usd(p.with_flex)}</b>.</p> : null}
    </section>
  )
}

function Activity({ r, reload }) {
  const [state, setState] = useState("")
  async function mark() {
    setState("saving")
    try {
      const res = await fetch("/api/morning-cash", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: r.activity.map((a) => a.id) }) })
      if (!res.ok) throw new Error()
      await reload()
      setState("saved")
    } catch (e) { setState("failed") }
  }
  return (
    <section className="mc-card">
      <h2>Came through the feeds</h2>
      <p>Only items you haven’t seen yet. Routine items and clean matches to entries already in the books post automatically. Only the ones marked <b>Needs approval</b> are waiting for you: no match, or more than one reasonable way to book them. Those stay on the list until they post.</p>
      <table className="mc-dated">
        <thead><tr><th>Date</th><th>What</th><th className="r">Amount</th></tr></thead>
        <tbody>{Object.keys(BOOK_NAMES).map((book) => {
          const rows = r.activity.filter((a) => a.book === book)
          const need = rows.filter((a) => a.approve).length
          return [
            <tr key={book} className="mc-grp"><td colSpan={3}>{BOOK_NAMES[book]} · {rows.length ? rows.length + (rows.length === 1 ? " item" : " items") + (need ? ", " + need + " to approve" : "") : "nothing new"}</td></tr>,
            ...rows.map((a) => (
              <tr key={a.id} className={a.approve ? "mc-late" : ""}>
                <td>{day(a.date)}</td>
                <td>{a.what}<span className={"mc-sub" + (a.approve ? " neg" : "")}>{a.account} · {a.seen ? "Still waiting. " : ""}{a.note}</span></td>
                <td className={"r" + (a.amount > 0 ? " pos" : "")}>{a.amount > 0 ? "+" : ""}{usd2(Math.abs(a.amount))}</td>
              </tr>
            )),
          ]
        })}</tbody>
      </table>
      <p className="mc-actions"><button type="button" onClick={mark} disabled={state === "saving" || !r.activity.some((a) => !a.seen)}>Mark these as seen</button></p>
      {state === "saved" ? <p className="mc-note">Done. Next time you’ll see only what’s new.</p> : null}
      {state === "failed" ? <p className="mc-note neg">That wasn’t saved. Try again.</p> : null}
      <p className="mc-note">Press the button once you’ve read the list. Until then, items stay here for up to 10 days, so nothing is missed if you skip a morning.</p>
    </section>
  )
}

function Grouped({ head, rows, sums, name, keys }) {
  const cells = (row, color) => keys.map((k) => {
    const change = color && k === "change" && Math.abs(row[k]) > 0.005
    return <td key={k} className={"r" + (change ? (row[k] > 0 ? " neg" : " pos") : "")}>{change && row[k] > 0 ? "+" : ""}{usd2(row[k])}</td>
  })
  return (
    <table className={keys.length > 2 ? "mc-tight" : ""}>
      <thead><tr>{head.map((h, i) => <th key={h} className={i ? "r" : ""}>{h}</th>)}</tr></thead>
      <tbody>{Object.keys(BOOK_NAMES).map((book) => [
        <tr key={book} className="mc-grp"><td colSpan={head.length}>{BOOK_NAMES[book]}</td></tr>,
        ...rows.filter((x) => x.book === book).map((x) => <tr key={book + x.id} className={x.owed === 0 ? "mc-zero" : ""}><td>{x[name]}</td>{cells(x, true)}</tr>),
        <tr key={book + "-total"} className="mc-subt"><td>{book} total</td>{cells(sums[book])}</tr>,
      ])}</tbody>
      <tfoot><tr><td>Combined</td>{cells(sums.Combined)}</tr></tfoot>
    </table>
  )
}

function Due({ title, list, today }) {
  const balance = (v) => <td className={"r" + (v != null && v < 0 ? " neg" : "")}>{v == null ? "" : usd2(v)}</td>
  return (
    <section className="mc-card">
      <h2>{title}</h2>
      <table className="mc-tight mc-dated">
        <thead><tr><th>Date</th><th>What</th><th className="r">Amount</th><th className="r">Balance</th></tr></thead>
        <tbody>
          <tr className="mc-subt"><td>{day(today)}</td><td>Register balance today</td><td />{balance(list.start)}</tr>
          {list.rows.map((x) => (
            <tr key={x.id} className={x.flex ? "mc-flex" : x.late ? "mc-late" : x.incoming ? "mc-in" : ""}>
              <td>{x.flex ? "Flex" : day(x.date)}</td>
              <td>{x.payee}<span className="mc-sub">{x.basis}</span></td>
              <td className="r">{x.amount > 0 ? "+" : ""}{usd2(x.amount)}</td>
              {balance(x.balance)}
            </tr>
          ))}
          <tr className="mc-subt"><td>{day(list.until)}</td><td>Expected balance</td><td />{balance(list.end)}</tr>
        </tbody>
        <tfoot>
          <tr><td /><td>Coming in</td><td className="r">{list.in ? "+" : ""}{usd2(list.in)}</td><td /></tr>
          <tr><td /><td>Going out</td><td className="r">{usd2(list.out)}</td><td /></tr>
          <tr><td /><td>Net</td><td className="r">{usd2(list.net)}</td><td /></tr>
        </tfoot>
      </table>
    </section>
  )
}

function Flow({ r }) {
  const s = r.flowSum
  const max = Math.max(1, ...r.flow.flatMap((m) => [m.LBA, m.Personal, m.household].map(Math.abs)))
  const cell = (v, key) => {
    const w = Math.abs(v) / max * 50
    return <td key={key} className={"r " + (v >= 0 ? "pos" : "neg")}>{v > 0 ? "+" : ""}{usd(v)}
      <span className="mc-mb"><i style={{ width: w + "%", left: (v >= 0 ? 50 : 50 - w) + "%", background: v >= 0 ? T.success : T.danger }} /></span></td>
  }
  return (
    <section className="mc-card">
      <h2>Cash flow by month</h2>
      <p><b>{s.lba_last_positive ? "LBA’s most recent cash-positive month was " + s.lba_last_positive + "." : "LBA hasn’t had a cash-positive month in any month shown below."}</b></p>
      <p>Over the last 3 full months LBA averaged <b>{usd(s.lba_avg3)}</b> a month, against <b>{usd(s.lba_prev3)}</b> in the full months before that. The household averaged <b>{usd(s.hh_avg3)}</b>, against <b>{usd(s.hh_prev3)}</b>.</p>
      <table className="mc-tight">
        <thead><tr><th>Month</th><th className="r">LBA</th><th className="r">Personal</th><th className="r">Combined</th></tr></thead>
        <tbody>{r.flow.map((m) => (
          <tr key={m.month}><td>{m.partial ? m.month.replace(/, \d{4}$/, "") + " (so far)" : m.month}</td>{cell(m.LBA, "l")}{cell(m.Personal, "p")}{cell(m.household, "h")}</tr>
        ))}</tbody>
      </table>
      <p className="mc-note">{r.notes.flow}</p>
    </section>
  )
}

function Feeds({ feeds }) {
  const broken = feeds.filter((f) => f.broken).length
  const waiting = feeds.reduce((n, f) => n + f.waiting, 0)
  return (
    <details open={broken > 0}>
      <summary>Bank feeds <span className={"mc-sumline" + (broken ? " neg" : "")}>· {broken ? broken + (broken === 1 ? " needs" : " need") + " reconnecting" : "all " + feeds.length + " connected"}, {waiting} to review</span></summary>
      <section className="mc-card">
        <table>
          <thead><tr><th>Feed</th><th className="r">To review</th><th className="r">Updated</th></tr></thead>
          <tbody>{Object.keys(BOOK_NAMES).map((book) => [
            <tr key={book} className="mc-grp"><td colSpan={3}>{BOOK_NAMES[book]}</td></tr>,
            ...feeds.filter((f) => f.book === book).map((f) => (
              <tr key={book + f.account}>
                <td className={f.broken ? "neg" : ""}>{f.account}{f.broken ? <span className="mc-sub">Needs reconnecting. {f.reconnect_url ? <a href={f.reconnect_url} target="_blank" rel="noreferrer">Reconnect</a> : null}</span> : null}</td>
                <td className={"r" + (f.waiting ? " neg" : "")}>{f.waiting}</td>
                <td className="r">{f.last_updated ? la(f.last_updated, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—"}</td>
              </tr>
            )),
          ])}</tbody>
        </table>
      </section>
    </details>
  )
}

const CSS = `
html, body { background: ${T.bg} !important; -webkit-text-size-adjust: 100%; }
.mc-shell { display: flex; min-height: 100vh; background: ${T.bg}; font-family: ${FONT_FAMILY}; color: ${T.textPrimary}; font-size: 16px; line-height: 1.5; -webkit-font-smoothing: antialiased; }
.mc-side { display: none; font-size: 14px; }
.mc { flex: 1; min-width: 0; max-width: 720px; margin: 0 auto; padding: 16px 16px calc(40px + env(safe-area-inset-bottom, 0px)); box-sizing: border-box; }
.mc-back { display: inline-block; padding: 4px 0 12px; font-size: 14px; color: ${T.textSecondary}; text-decoration: none; }
@media (min-width: 1000px) { .mc-side { display: block; } .mc-back { display: none; } .mc { padding-top: 32px; } }
.mc h1 { font-family: ${FONT_SERIF}; font-weight: 400; font-size: 36px; line-height: 1.05; margin: 0 0 6px; }
.mc h2 { font-size: 17px; font-weight: 600; margin: 0 0 8px; }
.mc p { margin: 0 0 8px; }
.mc b { font-weight: 600; }
.mc p.mc-date { color: ${T.textSecondary}; margin-bottom: 14px; }
.mc p.mc-lead { font-size: 18px; line-height: 1.45; margin-bottom: 20px; }
.mc-card { background: ${T.cardBg}; border: 1px solid ${T.border}; border-radius: 12px; padding: 16px; margin-bottom: 14px; }
.mc-flag { border-width: 2px; }
.mc-go { border-color: ${T.danger}; }
.mc-ok { border-color: ${T.success}; }
.mc p.mc-big { font-size: 20px; font-weight: 500; line-height: 1.3; }
.mc-kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
.mc-kpi { background: ${T.cardBg}; border: 1px solid ${T.border}; border-radius: 12px; padding: 12px; }
.mc-kpi span, .mc-kpi small { display: block; color: ${T.textSecondary}; font-size: 13px; line-height: 1.35; }
.mc-kpi b { display: block; font-family: ${FONT_SERIF}; font-weight: 400; font-size: 32px; line-height: 1.1; margin: 4px 0; font-variant-numeric: tabular-nums; }
.mc table { width: 100%; border-collapse: collapse; font-size: 15px; line-height: 1.4; font-variant-numeric: tabular-nums; }
.mc th { text-align: left; vertical-align: bottom; font-weight: 500; color: ${T.textSecondary}; font-size: 13px; padding: 4px 6px; border-bottom: 1px solid ${T.border}; }
.mc td { padding: 8px 6px; border-bottom: 1px solid ${T.border}; vertical-align: top; overflow-wrap: anywhere; }
.mc th:first-child, .mc td:first-child { padding-left: 0; }
.mc th:last-child, .mc td:last-child { padding-right: 0; }
.mc .r { text-align: right; }
.mc td.r, .mc-dated tr:not(.mc-grp) td:first-child { white-space: nowrap; }
.mc tr.mc-grp td { padding-top: 14px; color: ${T.textSecondary}; font-size: 13px; border-bottom: 0; }
.mc tr.mc-subt td, .mc tfoot td { font-weight: 600; }
.mc tfoot td { border-bottom: 0; }
.mc tr.mc-in td { color: #15803d; }
.mc tr.mc-late td:first-child { color: ${T.danger}; }
.mc tr.mc-flex td { color: ${T.textSecondary}; font-style: italic; }
.mc tr.mc-zero td { color: ${T.textSecondary}; }
.mc .pos { color: #15803d; } .mc .neg, .mc tr td.neg { color: ${T.danger}; }
.mc-sub { display: block; color: ${T.textSecondary}; font-size: 13px; }
.mc p.mc-note { color: ${T.textSecondary}; font-size: 13px; margin: 10px 0 0; }
.mc p.mc-gap { margin: 0 0 14px; }
.mc p.mc-actions { margin: 14px 0 0; }
.mc button { font: inherit; font-size: 15px; min-height: 44px; padding: 8px 16px; border-radius: 10px; border: 1px solid ${T.border}; background: ${T.cardBg}; color: inherit; cursor: pointer; }
.mc button:disabled { opacity: .5; cursor: default; }
.mc-mb { display: block; height: 6px; margin-top: 4px; background: ${T.border}; border-radius: 3px; position: relative; }
.mc-mb i { position: absolute; top: 0; height: 6px; border-radius: 3px; }
.mc details { margin-top: 20px; }
.mc summary { cursor: pointer; font-weight: 600; padding: 8px 0; }
.mc-sumline { font-weight: 400; color: ${T.textSecondary}; }
@media (max-width: 480px) {
  .mc table.mc-tight { font-size: 13px; }
  .mc table.mc-tight th { font-size: 12px; }
  .mc table.mc-tight th, .mc table.mc-tight td { padding-left: 3px; padding-right: 3px; }
  .mc table.mc-tight th:first-child, .mc table.mc-tight td:first-child { padding-left: 0; }
  .mc table.mc-tight th:last-child, .mc table.mc-tight td:last-child { padding-right: 0; }
  .mc table.mc-tight .mc-sub { font-size: 12px; }
}
`
