"use client"
import { useState } from "react"
import { T } from "@/lib/pipelineTheme"

// The Emails tab on a person's profile: only their emails, newest first. Click one to read it.
// `emails` are the ones between them and Dalen; `copied` are from other people, with them on the email.

const isOut = (e) => e.direction === "outbound" || e.direction === "OUT"
const when = (iso) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
// Older logged emails repeat their subject as the first line.
const bodyOf = (e) => String(e.body || "").replace(/^Subject: [^\n]*\n+/, "").trim()

const subjectOf = (e) => e.subject || (String(e.body || "").match(/^Subject: ([^\n]+)/) || [])[1] || e.step_label || "(no subject)"

export default function PersonEmails({ name, emails, copied }) {
  const [show, setShow] = useState("all")
  const [open, setOpen] = useState({})
  const both = emails.slice()
  const all = both.concat(copied).sort((a, b) => new Date(b.occurred_at) - new Date(a.occurred_at))
  both.sort((a, b) => new Date(b.occurred_at) - new Date(a.occurred_at))
  const lists = { all, from: both.filter((e) => !isOut(e)), to: both.filter(isOut), copied }
  const chips = [["all", "All"], ["from", "From " + name], ["to", "From you"], ["copied", "From others, with " + name + " on it"]].filter(([k]) => k === "all" || lists[k].length)
  const list = lists[show] || all
  return (
    <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12, padding: 18 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
        {chips.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}
            style={{ padding: "5px 12px", fontSize: 12, fontWeight: 600, fontFamily: "inherit", borderRadius: 999, cursor: "pointer", border: "1px solid " + (show === k ? "#0f3d6e" : T.border), background: show === k ? "#0f3d6e" : "white", color: show === k ? "white" : T.textSecondary }}>
            {label} {lists[k].length}
          </button>
        ))}
      </div>
      {list.length === 0 ? <div style={{ color: T.textTertiary, fontSize: 13, padding: "8px 0" }}>No emails with {name} yet.</div> : null}
      {list.map((e) => {
        const body = bodyOf(e), on = !!open[e.id]
        const who = e.direction === "other" ? e.from + ", with " + name + " on it" : isOut(e) ? "You" : (e.from || name)
        return (
          <div key={e.id} style={{ borderBottom: "1px solid " + T.borderSoft, borderLeft: "3px solid " + (isOut(e) ? "#94a3b8" : "#0ea5e9"), marginBottom: 4 }}>
            <button type="button" aria-expanded={on} onClick={() => setOpen((s) => ({ ...s, [e.id]: !on }))}
              style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", padding: "10px 12px", cursor: "pointer", fontFamily: "inherit", color: T.textPrimary }}>
              <span style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span style={{ fontSize: 12, color: T.textSecondary }}>{who}</span>
                <span style={{ fontSize: 12, color: T.textSecondary, whiteSpace: "nowrap" }}>{when(e.occurred_at)}</span>
              </span>
              <span style={{ display: "block", fontSize: 14, fontWeight: 600, marginTop: 2 }}>{subjectOf(e)}</span>
              {!on && body ? <span style={{ display: "block", fontSize: 13, color: T.textSecondary, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{body.slice(0, 200)}</span> : null}
            </button>
            {on ? (
              <div style={{ padding: "0 12px 14px", fontSize: 14, lineHeight: 1.55, overflowWrap: "anywhere" }}>
                {e.to ? <div style={{ fontSize: 12, color: T.textSecondary, marginBottom: 8 }}>To: {e.to}{e.cc ? <><br />CC: {e.cc}</> : null}</div> : null}
                <div style={{ whiteSpace: "pre-wrap" }}>{body || "This email has no text."}</div>
                {e.files?.length ? <div style={{ fontSize: 12, color: T.textSecondary, marginTop: 10 }}>Attached: {e.files.join(", ")}</div> : null}
                {e.link ? <a href={e.link} target="_blank" rel="noreferrer" style={{ display: "inline-block", marginTop: 10, fontSize: 13, fontWeight: 600, color: "#0f3d6e" }}>Open in Outlook</a> : null}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
