"use client"
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { T } from "@/lib/pipelineTheme"

const GROUP_SHORT = {
  "Middle Market Affinity Group": "Middle Market",
  "M$A/Capital Formation Group": "M&A Capital",
  "Transactions & Transitions": "T&T",
  "Valley Distributors & Manufacturers": "VDAM",
  "Mergers & Acquisitions 2": "M&A 2",
}
function fmtDate(d) {
  if (!d) return "—"
  return new Date(d + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })
}

// Read a File as base64 (no data: prefix) for the parse endpoint.
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(",")[1] || "")
    r.onerror = () => reject(r.error || new Error("could not read file"))
    r.readAsDataURL(file)
  })
}

function UploadPanel({ groups, onClose }) {
  const router = useRouter()
  const [file, setFile] = useState(null)
  const [group, setGroup] = useState("")
  const [date, setDate] = useState("")
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  async function submit() {
    if (!file) { setMsg({ kind: "err", text: "Pick a PDF first." }); return }
    setBusy(true); setMsg(null)
    try {
      const pdf_base64 = await fileToBase64(file)
      const res = await fetch("/api/provisors/parse", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          pdf_base64,
          filename: file.name,
          source: "upload",
          meetingGroupOverride: group || null,
          meetingDateOverride: date || null,
        }),
      })
      const d = await res.json()
      if (!res.ok || d.error) { setMsg({ kind: "err", text: d.error || `Upload failed (${res.status})` }); setBusy(false); return }
      if (d.notRoster) {
        setMsg({ kind: "err", text: "No attendees could be read from that PDF. Check it's the photo-list roster, not a flyer or invoice." })
        setBusy(false); return
      }
      if (d.duplicate) {
        setMsg({ kind: "ok", text: "Already staged — opening the review queue…" })
        setTimeout(() => router.push("/provisors/review"), 700); return
      }
      // Staged a fresh pending batch — hand off to the review strip.
      const n = d.summary ? ` ${d.summary.total} on the roster (${d.summary.new} new).` : ""
      setMsg({ kind: "ok", text: `Parsed and staged.${n} Opening review…` })
      setTimeout(() => router.push("/provisors/review"), 700)
    } catch (e) {
      setMsg({ kind: "err", text: String(e && e.message || e) }); setBusy(false)
    }
  }

  const inputStyle = { width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid " + T.border, background: T.bg, color: T.textPrimary, fontSize: 13, boxSizing: "border-box" }
  const label = { fontSize: 11, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 4, display: "block" }

  return (
    <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12, padding: 18, marginBottom: 22 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: T.textPrimary }}>Upload a photo list</div>
        <button onClick={onClose} style={{ background: "none", border: "none", color: T.textTertiary, fontSize: 13, cursor: "pointer" }}>Cancel</button>
      </div>

      <div style={{ marginBottom: 12 }}>
        <label style={label}>Roster PDF</label>
        <input type="file" accept="application/pdf" onChange={e => setFile(e.target.files && e.target.files[0])} style={{ fontSize: 13, color: T.textSecondary }} />
      </div>

      <div style={{ display: "flex", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 240px", minWidth: 0 }}>
          <label style={label}>Group</label>
          <select value={group} onChange={e => setGroup(e.target.value)} style={inputStyle}>
            <option value="">Auto-detect from PDF</option>
            {groups.map(g => <option key={g.id} value={g.name}>{g.name}</option>)}
          </select>
        </div>
        <div style={{ flex: "0 1 180px" }}>
          <label style={label}>Meeting date</label>
          <input type="date" value={date} onChange={e => setDate(e.target.value)} style={inputStyle} />
        </div>
      </div>

      <div style={{ fontSize: 12, color: T.textTertiary, marginBottom: 14, lineHeight: 1.5 }}>
        Set the group and date when the PDF header doesn't read cleanly — your choice overrides what's detected, and it's what lets attendance get recorded. Leave both on auto to trust the PDF. Nothing is written until you approve in the review step.
      </div>

      {msg && (
        <div style={{ fontSize: 13, marginBottom: 12, color: msg.kind === "err" ? T.danger : T.success }}>
          {msg.kind === "err" ? "⚠ " : "✓ "}{msg.text}
        </div>
      )}

      <button onClick={submit} disabled={busy} style={{
        background: busy ? T.borderSoft : T.accent, color: "#fff", border: "none", borderRadius: 8,
        padding: "9px 18px", fontSize: 13, fontWeight: 600, cursor: busy ? "default" : "pointer",
      }}>
        {busy ? "Parsing…" : "Parse & review"}
      </button>
    </div>
  )
}

export default function MeetingsList() {
  const [meetings, setMeetings] = useState(null)
  const [groups, setGroups] = useState([])
  const [error, setError] = useState(null)
  const [showUpload, setShowUpload] = useState(false)

  useEffect(() => {
    fetch("/api/provisors/meetings").then(r => r.json()).then(d => {
      if (d.error) setError(d.error); else setMeetings(d.meetings || [])
    }).catch(e => setError(String(e)))
    fetch("/api/provisors/groups").then(r => r.json()).then(d => {
      if (d.groups) setGroups(d.groups)
    }).catch(() => {})
  }, [])

  if (error) return <main style={{ padding: 32 }}><div style={{ color: T.danger }}>⚠ {error}</div></main>
  if (!meetings) return <main style={{ padding: 32 }}><div style={{ color: T.textTertiary }}>Loading…</div></main>

  return (
    <main style={{ padding: "26px 32px 80px", maxWidth: 900 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <h1 style={{ fontSize: 26, fontWeight: 600, letterSpacing: -0.4, margin: 0 }}>Meetings</h1>
        <Link href="/provisors" style={{ fontSize: 12, color: T.textTertiary, textDecoration: "none" }}>← ProVisors</Link>
        <div style={{ flex: 1 }} />
        {!showUpload && (
          <button onClick={() => setShowUpload(true)} style={{
            background: T.accent, color: "#fff", border: "none", borderRadius: 8,
            padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer",
          }}>
            + Upload photo list
          </button>
        )}
      </div>
      <div style={{ fontSize: 13, color: T.textTertiary, marginTop: 4, marginBottom: 22 }}>
        Every ProVisors meeting you attended, with the room. Open one to find who you talked to.
      </div>

      {showUpload && <UploadPanel groups={groups} onClose={() => setShowUpload(false)} />}

      {meetings.length === 0 && (
        <div style={{ padding: 32, color: T.textTertiary, fontSize: 13, textAlign: "center", background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12 }}>
          No meetings yet. They appear here when you approve a roster.
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {meetings.map(m => (
          <Link key={m.id} href={`/provisors/meetings/${m.id}`} style={{ textDecoration: "none", color: "inherit" }}>
            <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12, padding: "14px 18px", display: "flex", alignItems: "center", gap: 14 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 600 }}>{GROUP_SHORT[m.group] || m.group || m.label || "Meeting"}</div>
                <div style={{ fontSize: 12, color: T.textTertiary, marginTop: 2 }}>{fmtDate(m.meeting_date)}</div>
              </div>
              <div style={{ fontSize: 13, color: T.textSecondary, fontWeight: 500, whiteSpace: "nowrap" }}>{m.attendees} attended</div>
              <div style={{ color: T.textTertiary, fontSize: 18 }}>›</div>
            </div>
          </Link>
        ))}
      </div>
    </main>
  )
}
