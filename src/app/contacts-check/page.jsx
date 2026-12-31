"use client"
import { createContext, useCallback, useContext, useEffect, useState } from "react"
import AppSidebar from "@/components/AppSidebar"
import PersonBadges from "@/components/PersonBadges"
import { REPORT_CSS } from "@/lib/reportStyles"
import { T } from "@/lib/pipelineTheme"

// Contacts that may be the same person. Nothing is merged until Dalen confirms it here.
// Below that: people PeerChair added by itself because they emailed.

const CSS = `
.cc-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; overflow-wrap: anywhere; }
.cc-two a, .mc td a { color: inherit; font-weight: 600; }
.cc-name { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.cc-keeps { margin-top: 14px; padding-top: 12px; border-top: 1px solid ${T.border}; font-size: 14px; overflow-wrap: anywhere; }
.cc-keeps > :not(.cc-btns) { display: block; }
.cc-keeps .cc-name { display: flex; }
.cc-name a { color: inherit; font-weight: 600; }
.cc-what { font-size: 13px; font-weight: 600; color: #b45309; }
.cc-keeps em { font-style: normal; color: ${T.textSecondary}; font-size: 13px; }
.mc .cc-btns { display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0 0; }
`
// Name, with what they are in PeerChair beside it: ProVisors, CFO, sponsor…
const Badges = createContext({})
function Name({ id, children }) {
  const b = useContext(Badges)[id]
  return <span className="cc-name"><a href={"/people/" + id}>{children}</a>{b ? <PersonBadges person={b} showFirst={false} showLinkedIn={false} /> : null}</span>
}
const key = (p) => p.a.id + p.b.id
const day = (s) => new Date(s).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric" })

const settle = (action, p) => post({ action, a: p.a.id, b: p.b.id })
async function post(body) {
  const res = await fetch("/api/contacts-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "That wasn’t saved. Try again.")
}

export default function ContactsCheckPage() {
  const [d, setD] = useState(null)
  const [error, setError] = useState("")

  const load = useCallback(() => fetch("/api/contacts-check", { cache: "no-store" })
    .then((res) => {
      if (res.status === 401) { window.location.href = "/?next=/contacts-check"; return null }
      return res.json().then((x) => { if (res.ok) { setD(x); setError("") } else setError(x.error) })
    })
    .catch(() => setError("The list didn’t load. Check your connection and refresh.")), [])
  useEffect(() => { load() }, [load])

  const clear = d ? d.pairs.filter((p) => p.likely) : []
  const unsure = d ? d.pairs.filter((p) => !p.likely) : []

  return (
    <div className="mc-shell">
      <style dangerouslySetInnerHTML={{ __html: REPORT_CSS + CSS }} />
      <div className="mc-side"><AppSidebar /></div>
      <main className="mc">
        <a className="mc-back" href="/m">‹ PeerChair</a>
        <h1>Contacts check</h1>
        {error ? <p className="neg">{error}</p> : null}
        {!d ? (error ? null : <p className="mc-date">Loading…</p>) : <Badges.Provider value={d.badges || {}}>
          <p className="mc-lead">{d.pairs.length ? <><b>{d.pairs.length}</b> {d.pairs.length === 1 ? "pair" : "pairs"} may be the same person. Nothing is merged until you say so.</> : "No possible duplicates right now."}</p>
          {clear.length > 1 ? <MergeAll pairs={clear} reload={load} /> : null}
          {clear.map((p) => <Pair key={key(p)} p={p} reload={load} />)}
          {unsure.length ? <h2>Less certain: only the name matches</h2> : null}
          {unsure.map((p) => <Pair key={key(p)} p={p} reload={load} />)}
          {d.differences.length ? <Differences list={d.differences} reload={load} /> : null}
          <Added list={d.added} />
        </Badges.Provider>}
      </main>
    </div>
  )
}

function MergeAll({ pairs, reload }) {
  const [ask, setAsk] = useState(false)
  const [done, setDone] = useState(null)
  const [error, setError] = useState("")
  async function go() {
    setError("")
    const failed = []
    for (let i = 0; i < pairs.length; i++) {
      setDone(i)
      try { await settle("merge", pairs[i]) } catch (e) { failed.push(pairs[i].a.name + ": " + e.message) }
    }
    await reload()
    setDone(null); setAsk(false)
    if (failed.length) setError("Not merged: " + failed.join("; "))
  }
  return (
    <section className="mc-card">
      <h2>The clear ones</h2>
      <p>{pairs.length} pairs share a name and also a company, phone number or LinkedIn page. You can go through them below, or merge them together.</p>
      <div className="cc-btns">
        {done != null ? <span>Merging {done + 1} of {pairs.length}…</span>
          : ask ? <><button type="button" onClick={go}>Yes, merge these {pairs.length} pairs</button><button type="button" onClick={() => setAsk(false)}>Cancel</button></>
          : <button type="button" onClick={() => setAsk(true)}>Merge all {pairs.length}</button>}
      </div>
      {ask && done == null ? <p className="mc-note">There’s no undo button for this. Check the list below first.</p> : null}
      {error ? <p className="mc-note neg">{error}</p> : null}
    </section>
  )
}

function Pair({ p, reload }) {
  const [state, setState] = useState("")
  const [error, setError] = useState("")
  async function act(action) {
    setState("busy"); setError("")
    try { await settle(action, p); await reload() } catch (e) { setError(e.message); setState("") }
  }
  return (
    <section className="mc-card">
      <p className="mc-sub">{p.reason}</p>
      <div className="cc-two"><Person c={p.a} /><Person c={p.b} /></div>
      <Keeps k={p.keeps} />
      <div className="cc-btns">
        {state === "ask" ? <><button type="button" onClick={() => act("merge")}>Yes, merge them</button><button type="button" onClick={() => setState("")}>Cancel</button></>
          : <><button type="button" disabled={state === "busy"} onClick={() => setState("ask")}>Same person</button><button type="button" disabled={state === "busy"} onClick={() => act("different")}>Different people</button></>}
      </div>
      {state === "ask" ? <p className="mc-note">They become one contact: the older profile, plus anything only the newer one has, with the details above and both histories. There’s no undo button for this.</p> : null}
      {error ? <p className="mc-note neg">{error}</p> : null}
    </section>
  )
}

// What the combined contact ends up with; the database decides (intake.choose), this only shows it.
function Keeps({ k }) {
  if (!k) return null
  const emails = [...new Set([k.address, ...(k.addresses || [])])].filter(Boolean)
  const rows = [["Name", k.name], ["Title", k.title, "title"], ["Company", k.company], ["Phone", k.phone, "phone"], ["Mobile", k.mobile], ["Location", k.location, "location"], ["Email", emails.join(", ") + (emails.length > 1 ? " (first one is the main one)" : "")]].filter((r) => r[1])
  return (
    <div className="cc-keeps">
      <b>If you combine them</b>
      {rows.map(([label, value, field]) => <span key={label}>{label}: {value}{k.email.includes(field) ? <em> from their own email</em> : null}</span>)}
      {k.left ? <span className="mc-sub">Kept in the notes: {k.left}</span> : null}
    </div>
  )
}

function Person({ c }) {
  return (
    <div>
      <Name id={c.id}>{c.name}</Name>
      {[c.title, c.company, ...c.emails, c.phone, c.location].filter(Boolean).map((x, i) => <span key={i} className="mc-sub">{x}</span>)}
      {c.linkedin ? <span className="mc-sub"><a href={c.linkedin} target="_blank" rel="noreferrer">LinkedIn</a></span> : null}
      <span className="mc-sub">{c.history ? c.history + (c.history === 1 ? " message" : " messages") + " on record" : "No messages on record"}. Added {day(c.added)}.</span>
    </div>
  )
}

// What is in someone's own email has priority, but a value Dalen may have set is only replaced after asking.
const word = (x) => ({ location: "city", mobile: "mobile number" })[x.field] || x.field

function Differences({ list, reload }) {
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState(false)
  const [error, setError] = useState("")
  async function go(action, ids) {
    setBusy(true); setError("")
    try { await post({ action, ids }); await reload(); setAsk(false) } catch (e) { setError(e.message) }
    setBusy(false)
  }
  return (
    <section className="mc-card">
      <h2>Different in their email</h2>
      <p>What you have isn’t what they put in their own email. You may have set yours yourself, so nothing changes until you choose. Your old value is saved either way.</p>
      <div className="cc-btns">
        {ask ? <><button type="button" disabled={busy} onClick={() => go("use", list.map((x) => x.id))}>Yes, use their email for all {list.length}</button><button type="button" disabled={busy} onClick={() => setAsk(false)}>Cancel</button></>
          : <button type="button" disabled={busy} onClick={() => setAsk(true)}>Use their email for all {list.length}</button>}
      </div>
      {error ? <p className="mc-note neg">{error}</p> : null}
      {list.map((x) => (
        <div key={x.id} className="cc-keeps">
          <div className="cc-name"><Name id={x.person}>{x.name}</Name><b className="cc-what">{word(x)[0].toUpperCase() + word(x).slice(1)} mismatch</b></div>
          {x.field === "phone" ? <><span>You have: {x.old}</span><span>Their email: <b>{x.new}</b></span></>
            : <><span>Your {word(x)}: {x.old}</span><span>Their email {word(x)}: <b>{x.new}</b></span></>}
          <div className="cc-btns">
            <button type="button" disabled={busy} onClick={() => go("use", [x.id])}>Use their email</button>
            <button type="button" disabled={busy} onClick={() => go("keep", [x.id])}>Keep mine</button>
          </div>
        </div>
      ))}
    </section>
  )
}

function Added({ list }) {
  return (
    <section className="mc-card">
      <h2>Added from your emails</h2>
      {list.length ? <table>
        <tbody>{list.map((c) => (
          <tr key={c.id}><td><Name id={c.id}>{c.name}</Name><span className="mc-sub">{[c.title, c.company].filter(Boolean).join(", ")}</span></td>
            <td>{c.emails[0]}{[...c.emails.slice(1), c.phone].filter(Boolean).map((x) => <span key={x} className="mc-sub">{x}</span>)}</td></tr>
        ))}</tbody>
      </table> : null}
      <p className="mc-note">People who emailed you, or were on an email with you, and weren’t in your contacts. Added in the last 30 days. New ones are added within a few minutes of their email arriving.</p>
    </section>
  )
}
