"use client"
import { useEffect, useState, useRef } from "react"
import { useParams } from "next/navigation"
import Link from "next/link"
import { T } from "@/lib/pipelineTheme"
import Avatar from "@/components/Avatar"
import ProfileTodoCard from "@/components/ProfileTodoCard"
import EventLinkCard from "@/components/EventLinkCard"
import DraftEmailCard from "@/components/DraftEmailCard"
import DraftDMCard from "@/components/DraftDMCard"
import ResearchNoteCard from "@/components/ResearchNoteCard"
import MeetingsCard from "@/components/MeetingsCard"
import PersonEmails from "@/components/PersonEmails"
import { scoreColor } from "@/lib/cfoScores"
import { TIER_COLORS } from "@/lib/warmthScore"
import { SOURCES, SOURCE_KEY, sourceLabel, sourceWeight } from "@/lib/firmoSources"

const ROLE_LABEL = { cfo: "CFO", sponsor_contact: "Sponsor", referral_partner: "Referral Partner", client: "Client" }
const ROLE_COLOR = { cfo: "#d97706", sponsor_contact: "#a855f7", referral_partner: "#10b981", client: "#15803d" }
const STATE_OPTIONS = {
  cfo: ["pool", "audience", "prospect", "qualified", "member"],
  sponsor_contact: ["pool", "audience", "discovery", "proposal", "active"],
  referral_partner: ["pool", "audience"],
}
const STATE_FIELD = { cfo: "cfo_state", sponsor_contact: "sponsor_state", referral_partner: "referral_state" }
// Independent, non-cumulative stage flags. Maps primaryRole -> stage name -> the person
// field carrying the "when set" timestamp (non-null = flag is on). "pool" and "audience"
// aren't in here: pool is just the role universe (nothing to toggle), audience is derived
// live from linkedin_connected (see /api/pipeline). set_stage_flag's own "role" body param
// uses the short "cfo"/"sponsor" keys, not "sponsor_contact" — FLAG_API_ROLE bridges that.
const FLAG_STAGES = {
  cfo: { prospect: "cfo_prospect_at", qualified: "cfo_qualified_at", member: "cfo_member_at" },
  sponsor_contact: { discovery: "sponsor_discovery_at", proposal: "sponsor_proposal_at", active: "sponsor_active_at" },
  referral_partner: {},
}
const FLAG_API_ROLE = { cfo: "cfo", sponsor_contact: "sponsor" }

const CHANNEL_COLOR = { LinkedIn: "#0a66c2", Calendly: "#006bff", Email: "#16a34a", Note: "#6b7280", Phone: "#f97316" }

// ─── LinkedIn thread parser ──────────────────────────────────────────────────
// LinkedHelper webhooks deliver thread history as a single concatenated string:
//   "Dalen Lawrence [June 2, 2026 04:25:20 PM] message body  Pratish Patel [...] body  ..."
// Each message is prefixed with "<Speaker Name> [<Month Day, Year HH:MM:SS AM/PM>] ".
// We split by detecting that header pattern and recovering each message's
// speaker / timestamp / body. Names can be multi-word, hyphenated, or contain
// accented characters; we cap at 5 words to keep the regex from over-eating.
const THREAD_HEADER_RE = /([A-Za-zÀ-ÿ'.\-]+(?:\s+[A-Za-zÀ-ÿ'.\-]+){1,4})\s+\[([A-Z][a-z]+\s+\d+,\s+\d{4}\s+\d+:\d+:\d+\s+[AP]M)\]\s+/g

// Who "me" is in these threads. Single-user app — hardcoded for now.
const ME_NAME = "Dalen Lawrence"

function parseLinkedInThread(raw) {
  if (!raw || typeof raw !== "string") return []
  THREAD_HEADER_RE.lastIndex = 0 // reset stateful regex
  const headers = []
  let m
  while ((m = THREAD_HEADER_RE.exec(raw)) !== null) {
    headers.push({ index: m.index, length: m[0].length, speaker: m[1].trim(), timestamp: m[2] })
  }
  return headers.map(function(h, i){
    const start = h.index + h.length
    const end = i + 1 < headers.length ? headers[i + 1].index : raw.length
    return {
      speaker: h.speaker,
      timestamp: h.timestamp,
      body: raw.slice(start, end).trim(),
      isMe: h.speaker === ME_NAME,
    }
  })
}

// Tag pickers — known choices are offered as one-tap quick-adds; the free-text box adds anything on the fly.
// Status = mutable state (set/removed). Action = point-in-time event (audit trail, runs supersession).
const STATUS_TAG_CHOICES = ["fractional", "remote", "out_of_market", "other_chapter", "do_not_contact", "not_a_fit", "opted_out", "reserve", "maybe_later"]
const ACTION_TAG_CHOICES = ["connection_sent", "connection_accepted", "reply_received", "brochure_sent", "assessment_sent", "fit_call_scheduled", "fit_call_completed", "event_invite_sent", "event_rsvp_confirmed"]
// Quick-add activities relevant to each role. Common ones apply to everyone;
// role-specific ones only surface for people carrying that role. Free-text box still adds anything.
const ACTION_COMMON = ["connection_sent", "connection_accepted", "reply_received", "event_invite_sent", "event_rsvp_confirmed"]
const ACTION_BY_ROLE = {
  cfo: ["brochure_sent", "assessment_sent", "fit_call_scheduled", "fit_call_completed"],
  sponsor_contact: ["discovery_call_scheduled", "discovery_call_completed", "proposal_sent", "agreement_signed"],
  referral_partner: ["intro_made", "intro_received"],
}
function actionChoicesFor(roles) {
  const seen = new Set()
  const out = []
  function add(a) { if (!seen.has(a)) { seen.add(a); out.push(a) } }
  ACTION_COMMON.forEach(add)
  ;(roles || []).forEach(function(r){ (ACTION_BY_ROLE[r] || []).forEach(add) })
  return out
}
// Invitations are a sub-category of activity: anything that logs an invite going out
// (workshops today — ws_invite_MM-DD-YY — social events later under the same convention,
// plus the legacy generic tag) is broken into its own section so it's countable at a glance.
function isInvitationTag(actionType) {
  const t = actionType || ""
  return /^ws_invite_/.test(t) || /^social_invite_/.test(t) || /_invite_\d{2}-\d{2}-\d{2}$/.test(t) || t === "event_invite_sent"
}
const QUICK_ADD_STYLE = { padding: "3px 8px", fontSize: 11, borderRadius: 4, border: "1px dashed " + T.border, background: "transparent", color: T.textSecondary, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }
function addBtnStyle(val) { const on = !!(val && val.trim()); return { padding: "5px 12px", fontSize: 12, borderRadius: 6, border: "1px solid " + T.border, background: on ? "#3b82f6" : "white", color: on ? "white" : T.textTertiary, cursor: on ? "pointer" : "not-allowed", fontFamily: "inherit" } }

// Relative-due label for next_action_date (e.g. "due today", "in 5d", "overdue 3d").
function dueInfo(naDate) {
  if (!naDate) return null
  const iso = String(naDate).slice(0, 10)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const d = new Date(iso + "T00:00:00")
  const diff = Math.round((d - today) / 86400000)
  if (diff < 0) return { label: "overdue " + (-diff) + "d", color: "#b91c1c" }
  if (diff === 0) return { label: "due today", color: "#b45309" }
  if (diff === 1) return { label: "due tomorrow", color: "#b45309" }
  return { label: "in " + diff + "d", color: "#475569" }
}

function fmtDate(iso) {
  if (!iso) return ""
  try { return new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) } catch(e) { return iso }
}
function fmtShort(iso) {
  if (!iso) return ""
  try { return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) } catch(e) { return iso }
}

// Normalize the inconsistently-cased channel values into clean filter buckets.
const TIMELINE_TYPES = [
  { key: "email",    label: "Email",               color: "#0ea5e9" },
  { key: "linkedin", label: "LinkedIn",             color: "#0a66c2" },
  { key: "meeting",  label: "Meetings",             color: "#16a34a" },
  { key: "invite",   label: "Workshop Invitation",  color: "#7c3aed" },
  { key: "note",     label: "Notes",                color: "#d97706" },
  { key: "system",   label: "System",               color: "#94a3b8" },
]
const TIMELINE_COLOR = TIMELINE_TYPES.reduce(function(m, t){ m[t.key] = t.color; return m }, {})
function timelineType(c) {
  const ch = (c.channel || "").toLowerCase()
  const sl = (c.step_label || "").toLowerCase()
  // Checked before the general "note"/INTERNAL bucket below — invitation
  // timeline rows are also logged with direction INTERNAL, but they're their
  // own category, not a plain note.
  if (ch.includes("invitation") || ch.includes("invite")) return "invite"
  if (ch.includes("note") || sl === "note" || c.direction === "INTERNAL") return "note"
  if (ch.includes("email")) return "email"
  if (ch.includes("linkedin") || ch.includes("inmail")) return "linkedin"
  if (ch.includes("calendly") || ch.includes("phone") || ch.includes("person") || ch.includes("meeting") || ch.includes("call")) return "meeting"
  return "system"
}

// Display-only: turn a notes blob into readable lines. Respects real line
// breaks first; otherwise splits on sentence boundaries, protecting common
// abbreviations so "incl. Exxon" / "Inc." / "e.g." don't fragment. Never
// mutates the stored value.
function formatNoteLines(text) {
  if (!text) return []
  const paras = String(text).split(/\n+/).map(function(s){ return s.trim() }).filter(Boolean)
  const ABBR = /\b(incl|approx|est|no|vs|etc|e\.g|i\.e|Inc|Corp|Ltd|Co|St|Mr|Mrs|Ms|Dr|Jr|Sr|U\.S|a\.k\.a)\.$/i
  const out = []
  paras.forEach(function(para){
    // tentative split on ". " before a capital letter, dollar sign, or digit
    const chunks = para.split(/(?<=[.!?])\s+(?=[A-Z$0-9])/)
    let buf = ""
    chunks.forEach(function(c){
      const piece = (buf ? buf + " " : "") + c
      // if this chunk ended on a protected abbreviation, keep accumulating
      if (ABBR.test(c.trim())) { buf = piece }
      else { out.push(piece.trim()); buf = "" }
    })
    if (buf) out.push(buf.trim())
  })
  return out.filter(Boolean)
}

export default function PersonProfile() {
  const { id } = useParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)

  // Action UI state
  const [noteText, setNoteText] = useState("")
  const [expandedComms, setExpandedComms] = useState({})
  const [savingNote, setSavingNote] = useState(false)
  const [recording, setRecording] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const recognitionRef = useRef(null)
  const noteBaseRef = useRef("")
  const [busy, setBusy] = useState(false)
  const [newStatusTag, setNewStatusTag] = useState("")
  const [showStatusAdd, setShowStatusAdd] = useState(false)
  const [newActionTag, setNewActionTag] = useState("")
  const [newInviteTag, setNewInviteTag] = useState("")
  const [newPole, setNewPole] = useState("")
  const [showStateMenu, setShowStateMenu] = useState(false)
  const [showAvatarEdit, setShowAvatarEdit] = useState(false)
  const [avatarInput, setAvatarInput] = useState("")
  const [uploading, setUploading] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [timelineFilter, setTimelineFilter] = useState("all")
  const [checkingEmail, setCheckingEmail] = useState(false)
  const [checkEmailMsg, setCheckEmailMsg] = useState("")
  const [activeTab, setActiveTab] = useState(null)
  const [jumpToRecapId, setJumpToRecapId] = useState(null)
  const [jumpToMeetingId, setJumpToMeetingId] = useState(null)
  const [showWarmthModal, setShowWarmthModal] = useState(false)
  const [editing, setEditing] = useState(false)
  const [confirmArchive, setConfirmArchive] = useState(false)
  const [form, setForm] = useState({})

  async function uploadAvatarFile(file) {
    if (!file) return
    if (!/^image\//.test(file.type)) { setError("Please drop an image file (JPG, PNG, WEBP, or GIF)."); return }
    setUploading(true); setError(null)
    try {
      const fd = new FormData()
      fd.append("file", file)
      const r = await fetch(`/api/people/${id}/avatar`, { method: "POST", body: fd })
      const j = await r.json()
      if (!r.ok) { setError(j.error || "Upload failed") }
      else { setShowAvatarEdit(false) }
    } catch(e) { setError(e.message || String(e)) }
    setUploading(false)
    reload()
  }

  // For images dragged straight off a web page (e.g. LinkedIn): the browser
  // gives us a URL, not a file. Send the URL; the server fetches + stores it.
  async function uploadAvatarFromUrl(url) {
    if (!url) return
    setUploading(true); setError(null)
    try {
      const r = await fetch(`/api/people/${id}/avatar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_url: url }),
      })
      const j = await r.json()
      if (!r.ok) { setError(j.error || "Upload failed") }
      else { setShowAvatarEdit(false) }
    } catch(e) { setError(e.message || String(e)) }
    setUploading(false)
    reload()
  }

  // Pull an image URL out of a drop that carried no file.
  function urlFromDrop(dt) {
    let u = (dt.getData("text/uri-list") || "").split("\n").find(function(s){ return s && !s.startsWith("#") })
    if (!u) {
      const html = dt.getData("text/html")
      const m = html && html.match(/<img[^>]+src=["']([^"']+)["']/i)
      if (m) u = m[1]
    }
    if (!u) { const t = dt.getData("text/plain"); if (/^https?:\/\//i.test(t)) u = t.trim() }
    return u || ""
  }

  function reload() {
    fetch(`/api/people/${id}`)
      .then(function(r){ return r.json().then(function(j){ return { ok: r.ok, j } }) })
      .then(function(res){
        if (!res.ok) { setError(res.j.error || "Failed to load"); setLoading(false); return }
        setData(res.j); setLoading(false)
      })
      .catch(function(e){ setError(e.message || String(e)); setLoading(false) })
  }

  // On-demand counterpart to the sync-email cron (which runs every 30 min).
  // Scoped to just this person's known address(es), so it's cheap enough to
  // fire whenever Dalen actually needs an email in the timeline right now
  // rather than waiting for the next cron slot.
  function checkEmailNow() {
    setCheckingEmail(true); setCheckEmailMsg("")
    fetch(`/api/people/${id}/sync-email-now`, { method: "POST" })
      .then(function (r) { return r.json() })
      .then(function (d) {
        if (d.error) { setCheckEmailMsg(d.error); return }
        setCheckEmailMsg(d.synced > 0 ? `Found ${d.synced} new email${d.synced === 1 ? "" : "s"}.` : `Checked — nothing new (${d.checked} message${d.checked === 1 ? "" : "s"} in range).`)
        if (d.synced > 0) reload()
      })
      .catch(function () { setCheckEmailMsg("Error checking email.") })
      .finally(function () { setCheckingEmail(false) })
  }

  useEffect(function(){
    if (!id) return
    setLoading(true); setError(null); reload()
  }, [id])

  async function postAction(payload) {
    setBusy(true)
    try {
      const r = await fetch(`/api/people/${id}/action`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      })
      const j = await r.json()
      if (!r.ok) { setError(j.error || "Action failed") }
    } catch(e) { setError(e.message || String(e)) }
    setBusy(false)
    reload()
  }

  async function addMeetingNote(meetingId, body) {
    try { await fetch("/api/meeting-notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meeting_id: meetingId, body: body }) }) }
    catch(e) { setError(e.message || String(e)) }
    reload()
  }
  async function deleteMeetingNote(noteId) {
    try { await fetch("/api/meeting-notes?id=" + noteId, { method: "DELETE" }) }
    catch(e) { setError(e.message || String(e)) }
    reload()
  }

  function addStatusTag(tag) {
    const t = (tag || "").trim()
    if (!t) return
    postAction({ action: "add_tag", tag: t })
    setNewStatusTag("")
  }
  function addActionTag(tag) {
    const t = (tag || "").trim()
    if (!t) return
    const d = new Date()
    const asof = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
    postAction({ action: "action_tag", action_type: t, as_of_date: asof })
    setNewActionTag("")
  }
  function addInviteTag(tag) {
    const t = (tag || "").trim()
    if (!t) return
    const d = new Date()
    const asof = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
    postAction({ action: "action_tag", action_type: t, as_of_date: asof })
    setNewInviteTag("")
  }

  async function saveNote() {
    if (!noteText.trim()) return
    setSavingNote(true)
    await postAction({ action: "note", body: noteText.trim() })
    setNoteText(""); setSavingNote(false)
  }

  // Voice dictation via the browser's Web Speech API (Chrome/Edge). Appends final
  // transcript chunks to whatever is already in the note box, so he can dictate
  // into an empty composer or add to a typed start. Not supported in Safari/
  // Firefox — the button says so instead of silently doing nothing.
  function toggleDictation() {
    if (recording) { if (recognitionRef.current) recognitionRef.current.stop(); return }
    const SR = typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition)
    if (!SR) { alert("Voice dictation needs Chrome or Edge — this browser doesn't support it. You can still type the note."); return }
    const rec = new SR()
    rec.continuous = true; rec.interimResults = true; rec.lang = "en-US"
    noteBaseRef.current = noteText ? noteText.trim() + " " : ""
    rec.onresult = function (e) {
      let finalChunk = ""
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalChunk += e.results[i][0].transcript
      }
      if (finalChunk) { noteBaseRef.current = (noteBaseRef.current + finalChunk + " "); setNoteText(noteBaseRef.current.replace(/\s+/g, " ").trimStart()) }
    }
    rec.onend = function () { setRecording(false) }
    rec.onerror = function () { setRecording(false) }
    recognitionRef.current = rec
    try { rec.start(); setRecording(true) } catch (e) { setRecording(false) }
  }

  // Send the raw (ranted/dictated) note to the AI cleanup endpoint, which
  // summarizes it into a tight, factual note. Replaces the box with the result;
  // he can still edit before saving.
  async function cleanUpNote() {
    const t = noteText.trim()
    if (!t) return
    if (recording && recognitionRef.current) { recognitionRef.current.stop() }
    setCleaning(true)
    try {
      const r = await fetch(`/api/people/${id}/clean-note`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: t }),
      })
      const j = await r.json().catch(function () { return {} })
      if (r.ok && j.note) setNoteText(j.note)
      else alert(j.error || "Couldn't clean that up — the note is still here to save or edit.")
    } catch (e) { alert(String(e.message || e)) }
    finally { setCleaning(false) }
  }

  function openEdit(person) {
    const f = person.firmographics || {}
    setForm({
      full_name: person.full_name || "", title: person.title || "", company: person.company || "",
      headline: person.headline || "", email: person.email || "", phone: person.phone || person.mobile || "",
      location: person.location || "", linkedin_url: person.linkedin_url || "",
      roles: [...(person.roles || [])],
      cfo_circle_member: !!person.cfo_circle_member,
      industry: f.industry || "", revenue: f.revenue || "", employees: f.employees || "",
      finance_team: f.finance_team || "", ownership: f.ownership || "", website: f.website || "",
      // Where anything you change in THIS edit came from. Blank = don't relabel.
      _source: "",
    })
    setEditing(true)
  }

  async function saveEdit(person) {
    setBusy(true); setError(null)
    try {
      const r1 = await fetch(`/api/people/${id}/action`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_fields", fields: {
          full_name: form.full_name, title: form.title, company: form.company, headline: form.headline,
          email: form.email, phone: form.phone, location: form.location, linkedin_url: form.linkedin_url,
        } }),
      }).then(function(r){ return r.json() })
      if (r1.error) throw new Error(r1.error)

      // Merge firmographics: set non-empty values, drop cleared ones
      const merged = { ...(person.firmographics || {}) }
      ;["industry", "revenue", "employees", "finance_team", "ownership", "website"].forEach(function(k){
        const v = (form[k] || "").trim()
        if (v) merged[k] = v; else delete merged[k]
      })
      if (Object.keys(merged).length > 0) {
        const r2 = await fetch(`/api/people/${id}/action`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "set_firmographics", firmographics: merged, source: form._source || null }),
        }).then(function(r){ return r.json() })
        if (r2.error) throw new Error(r2.error)
      }
      const r3 = await fetch(`/api/people/${id}/action`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_roles", roles: form.roles || [] }),
      }).then(function(r){ return r.json() })
      if (r3.error) throw new Error(r3.error)
      const r4 = await fetch(`/api/people/${id}/action`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_cfo_circle", member: !!form.cfo_circle_member }),
      }).then(function(r){ return r.json() })
      if (r4.error) throw new Error(r4.error)
      setEditing(false); reload()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  if (loading) return <main style={{ padding: 32 }}><div style={{ color: T.textTertiary }}>Loading…</div></main>
  if (error && !data) return <main style={{ padding: 32 }}><div style={{ color: T.danger }}>⚠ {error}</div></main>
  if (!data) return null

  const p = data.person
  const isArchived = (data.status_tags || []).some(function (t) { return t.tag === "archived" })
  const firmo = p.firmographics || {}
  const firmoRows = [["Industry", firmo.industry, "industry"], ["Revenue", firmo.revenue, "revenue"], ["Employees", firmo.employees, "employees"], ["Finance team", firmo.finance_team, "finance_team"], ["Ownership", firmo.ownership, "ownership"], ["Reports to", firmo.reports_to, "reports_to"]].filter(function(r){ return r[1] })
  const firmoSrc = firmo[SOURCE_KEY] || {}
  const firmoWebsite = firmo.website ? (/^https?:\/\//i.test(firmo.website) ? firmo.website : "https://" + firmo.website) : null
  const editInput = { width: "100%", padding: "6px 9px", fontSize: 13, border: "1px solid " + T.border, borderRadius: 6, fontFamily: "inherit", outline: "none", boxSizing: "border-box" }
  const editLabel = { fontSize: 10, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 3, display: "block" }
  const tab = activeTab || "tags"
  const stage = p.cfo_state || p.sponsor_state || p.referral_state
  // The role whose stages show. Client has no stages, so it never hides another role's.
  const primaryRole = (p.roles || []).find(function(r){ return !!STATE_OPTIONS[r] })
  const backLink = primaryRole === "sponsor_contact" && p.sponsor_state ? `/pipeline/sponsor/${p.sponsor_state}` :
                   primaryRole === "cfo" && p.cfo_state ? `/pipeline/cfo/${p.cfo_state}` :
                   "/pipeline/cfo/prospect"

  return (
    <main style={{ padding: "24px 28px 64px", maxWidth: 1080 }}>

      {/* Breadcrumb */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: T.textTertiary, marginBottom: 14 }}>
        <Link href={backLink} style={{ color: T.textTertiary, textDecoration: "none" }}>← Back to pipeline</Link>
      </div>

      {error && (
        <div onClick={function(){ setError(null) }} style={{ background: T.dangerBg || "#fee", border: "1px solid " + T.danger, color: T.danger, borderRadius: 8, padding: "8px 14px", marginBottom: 12, fontSize: 12, cursor: "pointer" }}>⚠ {error} (click to dismiss)</div>
      )}

      {/* Header */}
      <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 14, padding: 24, marginBottom: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 24 }}>
          <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flex: 1, minWidth: 0 }}>
            <div onClick={function(){ setShowAvatarEdit(!showAvatarEdit) }} title="Click to change photo"
              style={{ position: "relative", cursor: "pointer", flexShrink: 0 }}>
              <Avatar name={p.full_name} src={p.avatar_url} size={112} />
              <div style={{ position: "absolute", bottom: -2, right: -2, width: 20, height: 20, borderRadius: "50%", background: "#3b82f6", border: "2px solid white", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, color: "white" }}>✎</div>
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h1 style={{ fontSize: 26, fontWeight: 600, letterSpacing: -0.4, margin: 0 }}>{p.full_name || "(no name)"}</h1>
              {(p.roles || []).map(function(r){
                return (
                  <span key={r} style={{
                    fontSize: 11, padding: "3px 9px", borderRadius: 999,
                    background: ROLE_COLOR[r] || "#888", color: "white", fontWeight: 600
                  }}>{ROLE_LABEL[r] || r}</span>
                )
              })}
              {p.cfo_circle_member && (
                <span style={{ fontSize: 11, padding: "3px 9px", borderRadius: 999, background: "#4338ca", color: "white", fontWeight: 600 }}>CFO Circle</span>
              )}
              {p.provisors_member && (
                <span style={{ fontSize: 11, padding: "3px 9px", borderRadius: 999, background: "#0891b2", color: "white", fontWeight: 600 }}>ProVisor</span>
              )}
              {(data.troika_master_of || []).length > 0 && (
                <span title={"Troika Master of: " + data.troika_master_of.join(", ")}
                  style={{ fontSize: 11, padding: "3px 9px", borderRadius: 999, background: "#7c3aed", color: "white", fontWeight: 600 }}>
                  Troika Master{data.troika_master_of.length === 1 ? "" : ` ×${data.troika_master_of.length}`}
                </span>
              )}
              {/* First-degree pill shows on every profile (CFO included), not just ProVisors/sponsors —
                  an at-a-glance connected indicator. Click still toggles linkedin_connected. */}
              {(
                <button disabled={busy}
                  onClick={function(){ postAction({ action: "set_connected", connected: !p.linkedin_connected }) }}
                  title="Click to toggle LinkedIn connection status"
                  style={{
                    fontSize: 11, padding: "3px 9px", borderRadius: 999, fontFamily: "inherit", fontWeight: 600,
                    cursor: busy ? "not-allowed" : "pointer",
                    background: p.linkedin_connected ? "#0a66c2" : "white",
                    color: p.linkedin_connected ? "white" : T.textTertiary,
                    border: "1px solid " + (p.linkedin_connected ? "#0a66c2" : T.border),
                  }}>{p.linkedin_connected ? "✓ 1st" : "not connected"}</button>
              )}
              {p.connections_count != null && (
                <span title="LinkedIn connections (captured by LinkedHelper) — a rough signal of how active they are on LinkedIn"
                  style={{ fontSize: 11, padding: "3px 9px", borderRadius: 999, fontWeight: 600, background: T.bg, color: T.textTertiary, border: "1px solid " + T.border }}>
                  {p.connections_count.toLocaleString()} connections
                </span>
              )}
              {/* CFO research score — latest research note only, red/yellow/green
                  by verdict so it's a glance-able signal right next to the other
                  header pills, not something you have to open a tab to see. */}
              {(p.roles || []).includes("cfo") && (function(){
                const latest = (data.research_notes || [])[0]
                if (!latest || latest.score == null) return null
                const c = scoreColor(latest.score, latest.verdict)
                return (
                  <span title={`Research score: ${latest.score}/100${latest.verdict ? " — " + latest.verdict : ""}`}
                    style={{ fontSize: 11, padding: "3px 10px", borderRadius: 999, fontWeight: 700, background: c.bg, color: c.fg, border: "1px solid " + c.border }}>
                    {latest.score}
                  </span>
                )
              })()}
              {/* Warmth Index — how engaged THEY are with Dalen right now (reply
                  activity, event follow-through, website engagement), separate
                  from the CFO research/qualification score above. Applies to any
                  role, not just CFOs — a sponsor or referral partner's engagement
                  matters just as much. */}
              {data.warmth && (
                <span title={`Warmth: ${data.warmth.tierLabel} (${data.warmth.score}/100)${data.warmth.flagged ? " — flagged (do-not-contact / opted-out / not-a-fit / out-of-market)" : ""} — click to see how this was calculated`}
                  onClick={function(){ setShowWarmthModal(true) }}
                  style={{ fontSize: 11, padding: "3px 10px", borderRadius: 999, fontWeight: 700, background: TIER_COLORS[data.warmth.tier].bg, color: TIER_COLORS[data.warmth.tier].fg, border: "1px solid " + TIER_COLORS[data.warmth.tier].border, cursor: "pointer" }}>
                  {data.warmth.tierLabel} · {data.warmth.score}
                </span>
              )}
              {showWarmthModal && data.warmth && (
                <WarmthBreakdownModal warmth={data.warmth} personName={p.full_name || p.first_name || "This person"} onClose={function(){ setShowWarmthModal(false) }} />
              )}
            </div>
            <div style={{ fontSize: 14, color: T.textSecondary, marginTop: 4 }}>
              {[p.title, p.company].filter(Boolean).join(" · ") || "—"}
            </div>
            {p.headline && (
              <div style={{ marginTop: 6, fontSize: 12.5, color: T.textTertiary, lineHeight: 1.4 }}>
                <span style={{ textTransform: "uppercase", letterSpacing: 0.5, fontSize: 10, color: T.textTertiary, marginRight: 6 }}>Headline</span>
                {p.headline}
              </div>
            )}
            <div style={{ marginTop: 12, display: "flex", gap: 20, flexWrap: "wrap", alignItems: "center" }}>
              {/* Stage pills — INDEPENDENT flags, not a ladder. "Pool" is a static label (the
                  role universe, nothing to toggle). "Audience" is read-only, derived live from
                  the ✓1st/not-connected badge above. Prospect/qualified/member (or
                  discovery/proposal/active) are each their own on/off switch — a person can be
                  "qualified" without ever having been "prospect" (e.g. pre-qualified from public
                  research before any outreach), and turning one off doesn't touch the others. */}
              {primaryRole && STATE_OPTIONS[primaryRole] && (
                <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 10, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginRight: 4 }}>Stage</span>
                  {STATE_OPTIONS[primaryRole].map(function(s, i){
                    const rc = ROLE_COLOR[primaryRole] || "#475569"
                    const flagField = (FLAG_STAGES[primaryRole] || {})[s]
                    const isPoolNode = s === "pool"
                    const isAudienceNode = s === "audience"
                    const isFlagNode = !!flagField
                    const flagOn = isFlagNode && !!p[flagField]
                    const audienceLit = isAudienceNode && p.linkedin_connected === true
                    const lit = audienceLit || flagOn
                    const readOnly = isPoolNode || isAudienceNode
                    function handleClick(){
                      if (readOnly) return
                      postAction({ action: "set_stage_flag", role: FLAG_API_ROLE[primaryRole], stage: s, on: !flagOn })
                    }
                    const title = isPoolNode
                      ? "Pool — the full role universe. Not a toggle."
                      : isAudienceNode
                      ? ("Audience is automatic — reflects LinkedIn connection status. " + (p.linkedin_connected ? "Click the ✓ 1st badge above to unmark it." : "Click the 1st badge above to mark them connected."))
                      : (flagOn ? "Click to turn off " + s : "Click to mark as " + s)
                    return (
                      <span key={s} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        {i > 0 && <span style={{ color: T.border, fontSize: 12 }}>›</span>}
                        <button disabled={busy || readOnly}
                          onClick={handleClick}
                          title={title}
                          style={{
                            fontSize: 11, padding: "4px 10px", borderRadius: 999, fontFamily: "inherit",
                            fontWeight: lit ? 700 : 500,
                            cursor: readOnly ? "default" : (busy ? "not-allowed" : "pointer"),
                            background: lit ? rc : (isPoolNode ? rc + "22" : "white"),
                            color: lit ? "white" : (isPoolNode ? rc : T.textSecondary),
                            border: "1px solid " + (lit ? rc : T.border),
                            textTransform: "capitalize"
                          }}>{s}</button>
                      </span>
                    )
                  })}
                </div>
              )}
            </div>
            {p.about && <AboutBlock text={p.about} />}
          </div>
          </div>
          {/* RIGHT COLUMN — company / firmographics */}
          <div style={{ width: 280, flexShrink: 0, borderLeft: "1px solid " + T.borderSoft, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5 }}>Company</span>
              <div style={{ display: "flex", gap: 6 }}>
                {(p.roles || []).includes("cfo") && (
                  <Link href={`/fitcall/${p.id}`}
                    style={{ fontSize: 11, padding: "5px 10px", borderRadius: 6, background: "#10b981", color: "white", textDecoration: "none", fontWeight: 600, whiteSpace: "nowrap" }}>
                    Start Fit Call →
                  </Link>
                )}
                <button onClick={function(){ openEdit(p) }} style={{ fontSize: 11, padding: "5px 10px", borderRadius: 6, border: "1px solid " + T.border, background: "white", color: T.textSecondary, cursor: "pointer", fontFamily: "inherit" }}>✎ Edit</button>
                {p.linkedin_url && (
                  <a href={p.linkedin_url} target="_blank" rel="noopener noreferrer" title="Open in LinkedIn"
                    style={{ fontSize: 11, padding: "5px 10px", borderRadius: 6, background: "#0a66c2", color: "white", textDecoration: "none", fontWeight: 600, whiteSpace: "nowrap" }}>in ↗</a>
                )}
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <ArchiveControl
                isArchived={isArchived}
                confirming={confirmArchive}
                busy={busy}
                onArchiveClick={function () { setConfirmArchive(true) }}
                onCancel={function () { setConfirmArchive(false) }}
                onConfirm={function () { setConfirmArchive(false); postAction({ action: "add_tag", tag: "archived" }) }}
                onUnarchive={function () { postAction({ action: "remove_tag", tag: "archived" }) }}
              />
            </div>
            <div style={{ fontSize: 15, fontWeight: 600, color: T.textPrimary }}>
              {p.company || <span style={{ color: T.textTertiary, fontWeight: 400 }}>No company set</span>}
            </div>
            {(firmoRows.length > 0 || firmoWebsite) ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {firmoRows.map(function(r){
                  return (
                    <div key={r[0]}>
                      <div style={{ fontSize: 10, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5 }}>{r[0]}</div>
                      <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 13, color: T.textPrimary }}>{r[1]}</span>
                        <SourceChip meta={firmoSrc[r[2]]} />
                      </div>
                    </div>
                  )
                })}
                {firmoWebsite && (
                  <div>
                    <div style={{ fontSize: 10, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5 }}>Website</div>
                    <a href={firmoWebsite} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13, color: "#0a66c2", textDecoration: "none", wordBreak: "break-all" }}>{firmo.website} ↗</a>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 12, color: T.textTertiary, fontStyle: "italic" }}>No firmographics yet</div>
            )}
          </div>
        </div>

        {/* Key fields */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 16, marginTop: 20, paddingTop: 18, borderTop: "1px solid " + T.borderSoft }}>
          <EmailField p={p} emails={data.emails || []} onChanged={reload} />
          <Field label="Phone" value={p.phone || p.mobile} />
          <Field label="Location" value={p.location} />
          <Field label="Source" value={p.source} />
        </div>

        {/* Avatar editor — toggled by clicking the photo */}
        {showAvatarEdit && (
          <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid " + T.borderSoft }}>
            {/* Drag & drop / click to upload */}
            <label
              onDragOver={function(e){ e.preventDefault(); setDragOver(true) }}
              onDragLeave={function(){ setDragOver(false) }}
              onDrop={function(e){ e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (f) { uploadAvatarFile(f); return } const u = urlFromDrop(e.dataTransfer); if (u) { uploadAvatarFromUrl(u); return } setError("Couldn't read that drop. Try dragging the image file from your desktop, or click to choose a file.") }}
              style={{
                display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 6,
                padding: "24px", border: "2px dashed " + (dragOver ? "#3b82f6" : T.border),
                borderRadius: 10, background: dragOver ? "#eff6ff" : T.bg, cursor: "pointer", textAlign: "center"
              }}>
              <input type="file" accept="image/*" style={{ display: "none" }}
                onChange={function(e){ const f = e.target.files && e.target.files[0]; if (f) uploadAvatarFile(f) }} />
              <div style={{ fontSize: 22 }}>{uploading ? "⏳" : "📷"}</div>
              <div style={{ fontSize: 13, fontWeight: 500, color: T.textPrimary }}>
                {uploading ? "Uploading…" : "Drag a photo here, or click to choose"}
              </div>
              <div style={{ fontSize: 11, color: T.textTertiary }}>Drag straight from LinkedIn, or a file · JPG/PNG/WEBP/GIF · up to 5MB</div>
            </label>

            {/* URL fallback */}
            <div style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center" }}>
              <span style={{ fontSize: 11, color: T.textTertiary, whiteSpace: "nowrap" }}>or paste URL</span>
              <input value={avatarInput} onChange={function(e){ setAvatarInput(e.target.value) }}
                placeholder="https://…"
                style={{ flex: 1, maxWidth: 420, padding: "7px 10px", fontSize: 12, border: "1px solid " + T.border, borderRadius: 6, fontFamily: "inherit", outline: "none" }} />
              <button disabled={busy || !avatarInput.trim()} onClick={function(){ postAction({ action: "set_avatar", avatar_url: avatarInput }); setShowAvatarEdit(false); setAvatarInput("") }}
                style={{ padding: "7px 12px", fontSize: 12, borderRadius: 6, border: "1px solid " + T.border, background: avatarInput.trim() ? "#3b82f6" : "white", color: avatarInput.trim() ? "white" : T.textTertiary, cursor: avatarInput.trim() ? "pointer" : "not-allowed", fontFamily: "inherit" }}>Set</button>
            </div>
            {p.avatar_url && (
              <button onClick={function(){ postAction({ action: "set_avatar", avatar_url: "" }); setShowAvatarEdit(false) }}
                style={{ marginTop: 10, padding: "5px 10px", fontSize: 11, borderRadius: 6, border: "1px solid " + T.border, background: "white", color: T.danger, cursor: "pointer", fontFamily: "inherit" }}>Remove photo</button>
            )}
          </div>
        )}
        {editing && (
          <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid " + T.borderSoft }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 12 }}>Edit details</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12 }}>
              {(
                (p.provisors_member || (p.roles || []).includes("sponsor_contact"))
                  ? [["full_name", "Full name"], ["title", "Title"], ["company", "Company"], ["headline", "Headline"], ["email", "Email"], ["phone", "Phone"], ["location", "Location"], ["linkedin_url", "LinkedIn URL"], ["industry", "Industry"], ["website", "Website"]]
                  : [["full_name", "Full name"], ["title", "Title"], ["company", "Company"], ["headline", "Headline"], ["email", "Email"], ["phone", "Phone"], ["location", "Location"], ["linkedin_url", "LinkedIn URL"], ["industry", "Industry"], ["revenue", "Revenue"], ["employees", "Employees"], ["finance_team", "Finance team"], ["ownership", "Ownership"], ["website", "Website"]]
              ).map(function(fld){
                return (
                  <div key={fld[0]}>
                    <label style={editLabel}>{fld[1]}</label>
                    <input value={form[fld[0]] || ""} disabled={busy}
                      onChange={function(e){ const v = e.target.value; setForm(function(s){ return Object.assign({}, s, { [fld[0]]: v }) }) }}
                      style={editInput} />
                  </div>
                )
              })}
            </div>
            <div style={{ marginTop: 14 }}>
              <label style={editLabel}>Categories (choose as many as apply)</label>
              <div style={{ display: "flex", gap: 16, marginTop: 4, flexWrap: "wrap" }}>
                {[["cfo", "CFO"], ["sponsor_contact", "Sponsor"], ["referral_partner", "Referral Partner"], ["client", "Client"]].map(function(r){
                  const on = (form.roles || []).includes(r[0])
                  return (
                    <label key={r[0]} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: T.textPrimary, cursor: busy ? "not-allowed" : "pointer" }}>
                      <input type="checkbox" disabled={busy} checked={on}
                        onChange={function(){ setForm(function(s){ const cur = s.roles || []; const next = on ? cur.filter(function(x){ return x !== r[0] }) : cur.concat([r[0]]); return Object.assign({}, s, { roles: next }) }) }} />
                      {r[1]}
                    </label>
                  )
                })}
              </div>
              <div style={{ fontSize: 11, color: T.textTertiary, marginTop: 5 }}>Client means someone you work for directly, or are trying to. Uncheck a category to remove it (also clears its pipeline stage). ProVisor status is separate and unaffected.</div>
            </div>
            <div style={{ marginTop: 14 }}>
              <label style={editLabel}>Affiliation</label>
              <div style={{ display: "flex", gap: 16, marginTop: 4 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: T.textPrimary, cursor: busy ? "not-allowed" : "pointer" }}>
                  <input type="checkbox" disabled={busy} checked={!!form.cfo_circle_member}
                    onChange={function(){ setForm(function(s){ return Object.assign({}, s, { cfo_circle_member: !s.cfo_circle_member }) }) }} />
                  CFO Circle
                </label>
              </div>
            </div>
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid " + T.borderSoft }}>
              <label style={editLabel}>Where did these company figures come from?</label>
              <select disabled={busy} value={form._source || ""}
                onChange={function(e){ const v = e.target.value; setForm(function(s){ return Object.assign({}, s, { _source: v }) }) }}
                style={{ fontSize: 13, padding: "6px 10px", borderRadius: 6, border: "1px solid " + T.border, background: "white", fontFamily: "inherit", marginTop: 4, width: "100%", maxWidth: 320 }}>
                <option value="">— leave sources as they are —</option>
                {SOURCES.map(function(o){ return <option key={o.key} value={o.key}>{o.label}</option> })}
              </select>
              <div style={{ fontSize: 11, color: T.textTertiary, marginTop: 5, lineHeight: 1.5 }}>
                Applies only to the figures you actually changed here — revenue, employees, industry, finance team, ownership, website.
                Anything you didn't touch keeps the source it already had, so re-saving this form can't relabel a number they told you as one you looked up.
              </div>
            </div>

            <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
              <button disabled={busy} onClick={function(){ saveEdit(p) }}
                style={{ padding: "7px 16px", fontSize: 13, borderRadius: 6, border: "none", background: "#3b82f6", color: "white", cursor: busy ? "not-allowed" : "pointer", fontFamily: "inherit", fontWeight: 600 }}>{busy ? "Saving…" : "Save"}</button>
              <button disabled={busy} onClick={function(){ setEditing(false) }}
                style={{ padding: "7px 16px", fontSize: 13, borderRadius: 6, border: "1px solid " + T.border, background: "white", color: T.textSecondary, cursor: "pointer", fontFamily: "inherit" }}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      {/* ===== Tabbed detail — keeps the page short; click instead of scroll ===== */}
      <TabBar active={tab} onSelect={setActiveTab} tabs={[
        { key: "tags", label: "Tags & Activity" },
        { key: "todos", label: "To-dos" },
        { key: "timeline", label: "Timeline" },
        { key: "emails", label: "Emails" },
        ...((p.roles || []).includes("cfo") ? [{ key: "fitcall", label: "Fit Call" }] : []),
        ...(p.provisors_member ? [{ key: "groups", label: "Groups" }] : []),
        ...(p.provisors_member ? [{ key: "meetings", label: "ProVisors Meetings" }] : []),
        { key: "meeting_recaps", label: "Meetings" },
        { key: "events", label: "Events" },
        { key: "draft_email", label: "Draft Email" },
        { key: "draft_dm", label: "Draft DM" },
        { key: "research", label: "Research Note" },
      ]} />

      {/* TAB: Events — the invite tools.
          This card used to render OUTSIDE every tab condition, so it sat on top
          of whichever tab you opened and pushed Tags & Activity down the page.
          It's only wanted when you're actually inviting someone, which is a
          minority of profile visits. Behind its own tab it costs nothing until
          it's needed, and Tags & Activity sits under its own header again. */}
      {tab === "events" && (
        <EventLinkCard personId={p.id} />
      )}

      {/* TAB: Draft Email — voice/typed instructions, Claude drafts using this
          person's profile + history, Dalen reviews and edits, then it lands in
          his real Outlook Drafts folder. Same never-auto-send convention as
          the Events tab's Draft email button. */}
      {tab === "draft_email" && (
        <DraftEmailCard personId={p.id} statusTags={(data.status_tags || []).map(function(t){ return t.tag })} />
      )}

      {/* TAB: Draft DM — identical idea to Draft Email but for a LinkedIn
          direct message: shorter, no subject, ends in a Copy button instead
          of landing in Outlook, since Dalen pastes it into LinkedIn himself. */}
      {tab === "draft_dm" && (
        <DraftDMCard personId={p.id} statusTags={(data.status_tags || []).map(function(t){ return t.tag })} />
      )}

      {/* TAB: Research Note — standardized AI deep-research writeups (score,
          verdict, dimension breakdown, full narrative). Kept separate from
          Timeline so it never gets buried; Draft Email reads the latest one
          for context. */}
      {tab === "research" && (
        <ResearchNoteCard personId={p.id} notes={data.research_notes || []} onSaved={reload} />
      )}

      {/* TAB: Meetings — Granola (or any AI note-taker) post-meeting recaps.
          Not the ProVisors roster-attendance tab above; this is for pasting
          real meeting content (fit calls, sponsor check-ins, board meetings,
          anything) and can be posted to multiple people at once. Feeds
          Research and Draft Email/DM, and logs a communications row per
          participant so it counts toward the warmth score. */}
      {tab === "meeting_recaps" && (
        <MeetingsCard personId={p.id} personName={p.full_name || p.first_name || ""} personEmail={p.email || ""} personEmail2={p.email2 || ""} meetings={data.scheduled_meetings || []} unlinkedRecaps={data.unlinked_recaps || []} onChanged={reload} scrollToRecapId={jumpToRecapId} scrollToMeetingId={jumpToMeetingId} />
      )}

      {/* TAB: To-dos */}
      {tab === "todos" && (
        <ProfileTodoCard personId={p.id} defaultName={p.full_name || p.first_name || ""} />
      )}

      {/* TAB: Fit Call — the full fit-call record */}
      {tab === "fitcall" && (p.firmographics ? (
        <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12, padding: 18, marginBottom: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5 }}>Fit Call</div>
            {p.firmographics.last_fit_call && <div style={{ fontSize: 11, color: T.textTertiary }}>{fmtShort(p.firmographics.last_fit_call)}</div>}
          </div>
          <ChipRow label="Pressure points" items={p.firmographics.pressure_points} color="#3b82f6" />
          <ChipRow label="Buying cues" items={p.firmographics.buying_cues} color="#16a34a" />
          <ChipRow label="Red flags" items={p.firmographics.red_flags} color="#dc2626" />
          {p.firmographics.notes && (
            <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid " + T.borderSoft }}>
              <div style={{ fontSize: 11, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8 }}>Call notes</div>
              <ul style={{ margin: 0, paddingLeft: 18, maxWidth: 760, listStyle: "disc" }}>
                {formatNoteLines(p.firmographics.notes).map(function(line, i){
                  return <li key={i} style={{ fontSize: 13, color: T.textPrimary, lineHeight: 1.55, marginBottom: 7 }}>{line}</li>
                })}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12, padding: 32, marginBottom: 18, textAlign: "center", color: T.textTertiary, fontSize: 13 }}>
          No fit call recorded yet. Once you complete one, the firmographics, pressure points, buying cues, red flags, and call notes appear here.
        </div>
      ))}

      {/* TAB: Groups — ProVisors group memberships (provisors only) */}
      {tab === "groups" && (
        <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12, padding: 18, marginBottom: 18 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 12 }}>ProVisors Groups</div>
          {(data.groups && data.groups.length > 0) ? (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {data.groups.map(function(g){
                return <span key={g} style={{ fontSize: 12, padding: "4px 11px", borderRadius: 999, background: "rgba(168,85,247,0.12)", color: "#7c3aed", border: "1px solid rgba(168,85,247,0.3)" }}>{g}</span>
              })}
            </div>
          ) : (
            <div style={{ color: T.textTertiary, fontSize: 13 }}>No ProVisors groups on file for this person yet.</div>
          )}
        </div>
      )}

      {/* TAB: Meetings — ProVisors meeting instances this person attended (with Dalen) */}
      {tab === "meetings" && (
        <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12, padding: 18, marginBottom: 18 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 12 }}>ProVisors Meetings Attended</div>
          {(data.meetings && data.meetings.length > 0) ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {data.meetings.map(function(m){
                return (
                  <a key={m.id} href={"/provisors/meetings/" + m.id} style={{ textDecoration: "none", color: "inherit" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", border: "1px solid " + T.border, borderRadius: 8 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{m.group || "Meeting"}</div>
                        <div style={{ fontSize: 11, color: T.textTertiary }}>{m.meeting_date ? new Date(m.meeting_date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—"}</div>
                      </div>
                      <div style={{ color: T.textTertiary }}>›</div>
                    </div>
                  </a>
                )
              })}
            </div>
          ) : (
            <div style={{ color: T.textTertiary, fontSize: 13 }}>No recorded meetings yet. These fill in as you approve rosters.</div>
          )}
        </div>
      )}

      {/* TAB: Tags & Activity */}
      {tab === "tags" && (
      <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12, padding: 18, marginBottom: 18 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 12 }}>Tags</div>
        {(function(){
          var activityTags = data.action_tags.filter(function(t){ return !isInvitationTag(t.action_type) })
          var inviteTags = data.action_tags.filter(function(t){ return isInvitationTag(t.action_type) })
          var activityVocabFull = actionChoicesFor(p.roles).filter(function(c){ return !isInvitationTag(c) })
          var activityAvailable = activityVocabFull.filter(function(c){ return !activityTags.some(function(t){ return t.action_type === c }) })
          var inviteVocabFull = []
          if (data.next_workshop_tag) inviteVocabFull.push(data.next_workshop_tag)
          if (inviteVocabFull.indexOf("event_invite_sent") < 0) inviteVocabFull.push("event_invite_sent")
          var inviteAvailable = inviteVocabFull.filter(function(c){ return !inviteTags.some(function(t){ return t.action_type === c }) })
          var evs = data.event_statuses || []
          var inputStyle = { flex: 1, padding: "5px 9px", fontSize: 12, border: "1px solid " + T.border, borderRadius: 6, fontFamily: "inherit", outline: "none" }
          const TIER_COLORS = {
            "A+": { bg: "#f5ecd6", bd: "#c39a4e", fg: "#7a5a12" },
            "A":  { bg: "#e9f3ec", bd: "#c3e0cc", fg: "#1b5e36" },
            "B":  { bg: "#eaf0f8", bd: "#c7d5ea", fg: "#1e3a5f" },
            "C":  { bg: "#fdf2e3", bd: "#f0d9b5", fg: "#92600e" },
            "D":  { bg: "#eeeeee", bd: "#dddddd", fg: "#555555" },
            "O":  { bg: "#fde8e8", bd: "#f1c4c4", fg: "#9a2a2a" },
          }
          const TIER_HINT = {
            "A+": "VIP / top-priority audience — first call for premium & sponsor-facing events",
            "A":  "Strong audience — proven in a room",
            "B":  "Unknown / unproven — the default until you grade them",
            "C":  "Lighter fit — fractional / outsourced",
            "D":  "Never an audience — your call (not a CFO, vendor, personal contact)",
            "O":  "Opted out — their choice. Hard stop.",
          }
          return (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 14 }}>

              {/* ── STATUS ── */}
              <TagBox label="STATUS" dot={{ color: "#0f3d6e", round: false }} count={data.status_tags.length} hint="Current state"
                footer={
                  <>
                    <button onClick={function(){ setShowStatusAdd(!showStatusAdd) }} style={{ ...QUICK_ADD_STYLE, border: "1px solid " + T.border }}>{showStatusAdd ? "− Hide add" : "+ Add status"}</button>
                    {showStatusAdd && (
                      <div style={{ marginTop: 8 }}>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {STATUS_TAG_CHOICES.filter(function(c){ return !data.status_tags.some(function(t){ return t.tag === c }) }).map(function(c){
                            return <button key={c} disabled={busy} onClick={function(){ addStatusTag(c) }} style={QUICK_ADD_STYLE}>+ {c}</button>
                          })}
                        </div>
                        <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                          <input value={newStatusTag} onChange={function(e){ setNewStatusTag(e.target.value) }}
                            onKeyDown={function(e){ if (e.key === "Enter") addStatusTag(newStatusTag) }}
                            placeholder="custom status…" style={inputStyle} />
                          <button disabled={!newStatusTag.trim() || busy} onClick={function(){ addStatusTag(newStatusTag) }} style={addBtnStyle(newStatusTag)}>Add</button>
                        </div>
                      </div>
                    )}
                  </>
                }>
                {data.status_tags.map(function(t){
                  return (
                    <span key={"s_" + t.tag} title={`Set ${fmtDate(t.set_at)}${t.notes ? " — " + t.notes : ""}`} style={{
                      fontSize: 11, padding: "3px 6px 3px 9px", borderRadius: 4, display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 500,
                      background: t.tag === "needs_role_review" ? "#fef3c7" : (t.tag === "unmatched" ? "#ffe4d6" : "#eaf0f8"),
                      border: "1px solid " + (t.tag === "needs_role_review" ? "#fcd34d" : (t.tag === "unmatched" ? "#f4a273" : "#c7d5ea")),
                      color: t.tag === "needs_role_review" ? "#92400e" : (t.tag === "unmatched" ? "#9a3412" : "#1e3a5f")
                    }}>
                      {t.tag}
                      <span onClick={function(){ postAction({ action: "remove_tag", tag: t.tag }) }} style={{ cursor: "pointer", opacity: 0.5, fontWeight: 700 }} title="Remove tag">×</span>
                    </span>
                  )
                })}
              </TagBox>

              {/* ── MARKETING (event-audience tier + sponsor appeal) ── */}
              <TagBox label="MARKETING" dot={{ color: "#c39a4e", round: false }} count={p.event_tier || "—"} hint="Event-audience designation, sponsor appeal, and geo (market / city / poles)." grow>
                <div style={{ display: "flex", flexDirection: "column", gap: 12, width: "100%" }}>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 6 }}>Designation</div>
                    <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                      {["A+", "A", "B", "C", "D", "O"].map(function(tv){
                        var active = p.event_tier === tv
                        var c = TIER_COLORS[tv]
                        return (
                          <button key={tv} disabled={busy} title={TIER_HINT[tv]}
                            onClick={function(){ postAction({ action: "set_event_tier", tier: active ? "" : tv }) }}
                            style={{ cursor: busy ? "wait" : "pointer", fontFamily: "inherit", fontSize: 12, fontWeight: 700, minWidth: 30, padding: "5px 9px", borderRadius: 6,
                              border: "1px solid " + (active ? c.bd : T.border), background: active ? c.bg : "#fff", color: active ? c.fg : T.textSecondary }}>{tv}</button>
                        )
                      })}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 6 }}>Sponsor appeal</div>
                    <div style={{ display: "flex", gap: 3, alignItems: "center" }}>
                      {[1, 2, 3].map(function(n){
                        var on = (p.sponsor_tier || 0) >= n
                        return (
                          <span key={n} title={n + (n > 1 ? " stars" : " star")}
                            onClick={function(){ if (!busy) postAction({ action: "set_sponsor_tier", sponsor_tier: (p.sponsor_tier === n ? "" : n) }) }}
                            style={{ cursor: busy ? "wait" : "pointer", fontSize: 20, lineHeight: 1, color: on ? "#c39a4e" : "#d8d2c4", userSelect: "none" }}>{on ? "★" : "☆"}</span>
                        )
                      })}
                      <span style={{ marginLeft: 6, fontSize: 11, color: T.textTertiary }}>{p.sponsor_tier ? p.sponsor_tier + "/3" : "not set"}</span>
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 6 }}>City</div>
                    <input defaultValue={p.city || ""} placeholder="Unknown" disabled={busy}
                      key={"city_" + (p.city || "")}
                      onKeyDown={function(e){ if (e.key === "Enter") e.currentTarget.blur() }}
                      onBlur={function(e){ var v = e.target.value.trim(); if (v !== (p.city || "")) postAction({ action: "set_geo", city: v }) }}
                      style={{ width: "100%", padding: "5px 9px", fontSize: 12, border: "1px solid " + T.border, borderRadius: 6, fontFamily: "inherit", outline: "none", boxSizing: "border-box" }} />
                  </div>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 6 }}>Market (county)</div>
                    <select value={p.market || ""} disabled={busy}
                      onChange={function(e){ postAction({ action: "set_geo", market: e.target.value || null }) }}
                      style={{ width: "100%", padding: "5px 9px", fontSize: 12, border: "1px solid " + T.border, borderRadius: 6, fontFamily: "inherit", background: "#fff", boxSizing: "border-box" }}>
                      <option value="">Unknown</option>
                      <option value="los_angeles">Los Angeles</option>
                      <option value="orange_county">Orange</option>
                      <option value="ventura">Ventura</option>
                      <option value="san_diego">San Diego</option>
                      <option value="riverside">Riverside</option>
                      <option value="san_bernardino">San Bernardino</option>
                    </select>
                    {p.geo_locked && <div style={{ fontSize: 10, color: T.textTertiary, marginTop: 4 }}>Manually set — backfill won't overwrite</div>}
                  </div>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 6 }}>Poles</div>
                    <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginBottom: 6 }}>
                      {(p.poles || []).map(function(pl){
                        return (
                          <span key={pl} style={{ fontSize: 11, padding: "3px 8px", borderRadius: 4, fontWeight: 500, background: "#eef2ff", border: "1px solid #c7d2fe", color: "#3730a3", display: "inline-flex", alignItems: "center", gap: 5 }}>
                            {pl}
                            <span title="Remove" onClick={function(){ if (!busy) postAction({ action: "set_geo", poles: (p.poles || []).filter(function(x){ return x !== pl }) }) }} style={{ cursor: busy ? "wait" : "pointer", color: "#6366f1", fontWeight: 700 }}>×</span>
                          </span>
                        )
                      })}
                      {!(p.poles && p.poles.length) && <span style={{ fontSize: 11, color: T.textTertiary }}>Unassigned</span>}
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <input value={newPole} onChange={function(e){ setNewPole(e.target.value) }}
                        onKeyDown={function(e){ if (e.key === "Enter" && newPole.trim()) { postAction({ action: "set_geo", poles: Array.from(new Set([...(p.poles || []), newPole.trim()])) }); setNewPole("") } }}
                        placeholder="Add a pole (hub city)…" style={inputStyle} />
                      <button disabled={!newPole.trim() || busy} onClick={function(){ postAction({ action: "set_geo", poles: Array.from(new Set([...(p.poles || []), newPole.trim()])) }); setNewPole("") }} style={addBtnStyle(newPole)}>Add</button>
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 6 }}>LinkedIn location</div>
                    <div style={{ fontSize: 12, color: T.textSecondary }}>{p.location || "—"}</div>
                  </div>
                </div>
              </TagBox>

              {/* ── ACTIVITY ── */}
              <TagBox label="ACTIVITY" dot={{ color: "#15803d", round: true }} count={activityTags.length} hint="Logged as of today. Activity is an audit trail — e.g. logging a completion auto-clears its scheduled tag."
                footer={
                  <>
                    <datalist id="action-tag-vocab">
                      {activityAvailable.map(function(c){ return <option key={c} value={c} /> })}
                    </datalist>
                    <div style={{ display: "flex", gap: 6 }}>
                      <input list="action-tag-vocab" value={newActionTag}
                        onChange={function(e){ setNewActionTag(e.target.value) }}
                        onKeyDown={function(e){ if (e.key === "Enter") addActionTag(newActionTag) }}
                        placeholder="Click to see available tags, or type a new one…" style={inputStyle} />
                      <button disabled={!newActionTag.trim() || busy} onClick={function(){ addActionTag(newActionTag) }} style={addBtnStyle(newActionTag)}>Add</button>
                    </div>
                  </>
                }>
                {activityTags.map(function(t, i){
                  return (
                    <span key={"a_" + i} title={`${fmtDate(t.set_at)}${t.notes ? " — " + t.notes : ""}`} style={{
                      fontSize: 11, padding: "3px 9px", borderRadius: 4, fontWeight: 500,
                      background: "#e9f3ec", border: "1px solid #c3e0cc", color: "#1b5e36"
                    }}>{t.action_type}{t.as_of_date ? " · " + fmtShort(t.as_of_date) : ""}</span>
                  )
                })}
              </TagBox>

              {/* ── EVENTS (live from the event roster) ── */}
              <TagBox label="EVENTS" dot={{ color: "#4f46e5", round: false }} count={evs.length} hint="Updates itself from the event roster">
                {evs.map(function (e) { return <EventStatusPill key={e.attendee_id} e={e} /> })}
              </TagBox>

              {/* ── INVITATIONS ── */}
              <TagBox label="INVITATIONS" dot={{ color: "#7c3aed", round: true }} count={inviteTags.length} hint="Every invite sent — workshop or social — lands here so you can see at a glance how many times this person's been invited."
                footer={
                  <>
                    <datalist id="invite-tag-vocab">
                      {inviteAvailable.map(function(c){ return <option key={c} value={c} /> })}
                    </datalist>
                    <div style={{ display: "flex", gap: 6 }}>
                      <input list="invite-tag-vocab" value={newInviteTag}
                        onChange={function(e){ setNewInviteTag(e.target.value) }}
                        onKeyDown={function(e){ if (e.key === "Enter") addInviteTag(newInviteTag) }}
                        placeholder="Click to see available invites, or type a new one…" style={inputStyle} />
                      <button disabled={!newInviteTag.trim() || busy} onClick={function(){ addInviteTag(newInviteTag) }} style={addBtnStyle(newInviteTag)}>Add</button>
                    </div>
                  </>
                }>
                {inviteTags.map(function(t, i){
                  return (
                    <span key={"i_" + i} title={`${fmtDate(t.set_at)}${t.notes ? " — " + t.notes : ""}`} style={{
                      fontSize: 11, padding: "3px 9px", borderRadius: 4, fontWeight: 500,
                      background: "#f3ebfd", border: "1px solid #ddc7f7", color: "#5b21b6"
                    }}>{t.action_type}</span>
                  )
                })}
              </TagBox>

            </div>
          )
        })()}
      </div>
      )}

      {/* TAB: Emails — every saved email with this person, sent and received */}
      {tab === "emails" && (
        <PersonEmails name={p.first_name || p.full_name || "them"} copied={data.copied_emails || []}
          emails={data.communications.concat(data.touches || []).filter(function(c){ return timelineType(c) === "email" })} />
      )}

      {/* TAB: Timeline — LinkedIn thread snapshot + activity log */}
      {tab === "timeline" && (<>
      {/* Communications timeline */}
      <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12, padding: 18 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5 }}>Activity Timeline</div>
          <button disabled={checkingEmail} onClick={checkEmailNow} title="Check Outlook for a new email from this person right now, instead of waiting for the 30-min sync"
            style={{ marginLeft: "auto", padding: "4px 11px", fontSize: 11, borderRadius: 6, border: "1px solid " + T.border, background: "white", color: checkingEmail ? T.textTertiary : "#3b82f6", cursor: checkingEmail ? "not-allowed" : "pointer", fontFamily: "inherit", fontWeight: 600 }}>
            {checkingEmail ? "Checking…" : "Check email now"}
          </button>
          {checkEmailMsg && <span style={{ fontSize: 11, color: T.textTertiary }}>{checkEmailMsg}</span>}
        </div>

        {/* Note composer — type or dictate, optional AI cleanup */}
        <div style={{ marginBottom: 16 }}>
          <textarea value={noteText} onChange={function(e){ setNoteText(e.target.value) }}
            placeholder="Log a note — type, or tap Dictate and talk it through…"
            rows={noteText || recording ? 3 : 1}
            style={{ width: "100%", padding: "10px 12px", fontSize: 13, border: "1px solid " + (recording ? "#dc2626" : T.border), borderRadius: 8, fontFamily: "inherit", resize: "vertical", outline: "none", boxSizing: "border-box", lineHeight: 1.5 }} />
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
            <button onClick={toggleDictation}
              title={recording ? "Stop dictation" : "Dictate the note by voice (Chrome/Edge)"}
              style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px", fontSize: 12, borderRadius: 6, border: "1px solid " + (recording ? "#dc2626" : T.border), background: recording ? "#fef2f2" : "white", color: recording ? "#dc2626" : T.textSecondary, cursor: "pointer", fontFamily: "inherit", fontWeight: 600 }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg>
              {recording ? "Recording… tap to stop" : "Dictate"}
            </button>
            {noteText.trim() && (
              <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                <button disabled={cleaning} onClick={cleanUpNote}
                  title="Summarize and tidy this into a clean note"
                  style={{ padding: "6px 12px", fontSize: 12, borderRadius: 6, border: "1px solid " + T.border, background: "white", color: cleaning ? T.textTertiary : "#7c3aed", cursor: cleaning ? "not-allowed" : "pointer", fontFamily: "inherit", fontWeight: 600 }}>{cleaning ? "Cleaning…" : "Clean up with AI"}</button>
                <button onClick={function(){ setNoteText("") }} style={{ padding: "6px 14px", fontSize: 12, borderRadius: 6, border: "1px solid " + T.border, background: "white", color: T.textSecondary, cursor: "pointer", fontFamily: "inherit" }}>Cancel</button>
                <button disabled={savingNote} onClick={saveNote} style={{ padding: "6px 16px", fontSize: 12, borderRadius: 6, border: "none", background: "#3b82f6", color: "white", cursor: savingNote ? "not-allowed" : "pointer", fontWeight: 500, fontFamily: "inherit" }}>{savingNote ? "Saving…" : "Save note"}</button>
              </div>
            )}
          </div>
        </div>

        {(data.communications.length === 0 && (data.touches || []).length === 0 && (data.scheduled_meetings || []).length === 0) ? (
          <div style={{ color: T.textTertiary, fontSize: 13, padding: "8px 0" }}>No activity yet.</div>
        ) : (() => {
          // Tag each row with its normalized type, then filter
          const commItems = data.communications.concat(data.touches || []).map(function(c){ return Object.assign({ _kind: "comm", _type: timelineType(c), _date: c.occurred_at }, c) })
          const meetingItems = (data.scheduled_meetings || []).map(function(m){ return { _kind: "meeting", _type: "meeting", _date: m.starts_at, id: "mtg_" + m.id, meeting: m } })
          const tagged = commItems.concat(meetingItems).sort(function(a, b){ return new Date(b._date || 0) - new Date(a._date || 0) })
          const counts = tagged.reduce(function(m, c){ m[c._type] = (m[c._type] || 0) + 1; return m }, {})
          const shown = timelineFilter === "all" ? tagged : tagged.filter(function(c){ return c._type === timelineFilter })
          return (
          <>
            {/* Filter chips */}
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
              <Chip active={timelineFilter === "all"} color="#475569" label={"All"} count={tagged.length} onClick={function(){ setTimelineFilter("all") }} />
              {TIMELINE_TYPES.filter(function(t){ return counts[t.key] || t.key === "note" }).map(function(t){
                return <Chip key={t.key} active={timelineFilter === t.key} color={t.color} label={t.label} count={counts[t.key] || 0} onClick={function(){ setTimelineFilter(t.key) }} />
              })}
            </div>

            {shown.length === 0 ? (
              <div style={{ color: T.textTertiary, fontSize: 13, padding: "8px 0" }}>No {timelineFilter} activity.</div>
            ) : shown.map(function(c){
            if (c._kind === "meeting") { return <MeetingEntry key={c.id} m={c.meeting} onOpen={function(mid){ setJumpToMeetingId(mid); setActiveTab("meeting_recaps") }} /> }
            // Meeting-recap-derived comm row (logged automatically by the
            // Meetings tab) — collapse to one clickable line instead of
            // dumping the summary inline; click jumps straight to the full
            // recap on the Meetings tab.
            if (c.meeting_recap_id) {
              const accentR = TIMELINE_COLOR.meeting
              return (
                <div key={c.id}
                  onClick={function(){ setJumpToRecapId(c.meeting_recap_id); setActiveTab("meeting_recaps") }}
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "10px 12px", borderBottom: "1px solid " + T.borderSoft, borderLeft: "3px solid " + accentR, marginBottom: 4, cursor: "pointer" }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: T.textPrimary }}>
                    {c.step_label || "Meeting"}
                    <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 400, color: "#3b82f6" }}>View →</span>
                  </div>
                  <div style={{ fontSize: 11, color: T.textTertiary, whiteSpace: "nowrap" }}>{fmtDate(c.occurred_at)}</div>
                </div>
              )
            }
            const isOut = c.direction === "OUT" || c.direction === "outbound"
            const isIn = c.direction === "IN" || c.direction === "inbound"
            const isNote = c._type === "note"
            const accent = TIMELINE_COLOR[c._type] || "#888"
            return (
              <div key={c.id} style={{ paddingTop: 12, paddingBottom: 12, borderBottom: "1px solid " + T.borderSoft, borderLeft: "3px solid " + accent, paddingLeft: 12, marginBottom: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: T.textPrimary }}>
                    <span style={{ color: accent }}>{c.channel || "—"}</span>
                    <span style={{ color: T.textTertiary, fontWeight: 400 }}>
                      {" "}· {isNote ? "NOTE" : isOut ? "→ outgoing" : isIn ? "← incoming" : c.direction}
                      {c.step_label ? " · " + c.step_label : ""}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: T.textTertiary, whiteSpace: "nowrap" }}>{fmtDate(c.occurred_at)}</div>
                </div>
                {c.subject && (
                  <div style={{ fontSize: 13, fontWeight: 500, marginTop: 4 }}>{c.subject}</div>
                )}
                {c.body && (() => {
                  const long = c.body.length > 600
                  const expanded = !!expandedComms[c.id]
                  const shownBody = (long && !expanded) ? c.body.slice(0, 600) + "…" : c.body
                  return (
                    <div style={{ fontSize: 13, color: T.textPrimary, marginTop: 4, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>
                      {shownBody}
                      {long && (
                        <button onClick={function(){ setExpandedComms(function(s){ return Object.assign({}, s, { [c.id]: !expanded }) }) }}
                          style={{ display: "block", marginTop: 6, padding: 0, background: "none", border: "none", color: "#3b82f6", cursor: "pointer", fontSize: 12, fontWeight: 600, fontFamily: "inherit" }}>
                          {expanded ? "Show less" : `Show more (${c.body.length.toLocaleString()} chars)`}
                        </button>
                      )}
                    </div>
                  )
                })()}
              </div>
            )
          })}
          </>
          )
        })()}
      </div>

      {/* LinkedIn thread — collapsed, below the activity so it isn't a wall of text up top */}
      {p.linkedin_thread_snapshot && (
        <details style={{ marginTop: 18 }}>
          <summary style={{ cursor: "pointer", fontSize: 12, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, userSelect: "none", padding: "6px 0" }}>LinkedIn thread — conversation view</summary>
          <div style={{ marginTop: 12 }}>
      {(() => {
        const messages = parseLinkedInThread(p.linkedin_thread_snapshot)
        // Fall back to raw text if parser found nothing (defensive)
        if (messages.length === 0) {
          return (
            <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12, padding: 18, marginBottom: 18 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5 }}>LinkedIn Thread</div>
                <div style={{ fontSize: 11, color: T.textTertiary }}>Updated {fmtShort(p.linkedin_thread_updated_at)}</div>
              </div>
              <pre style={{
                whiteSpace: "pre-wrap", wordBreak: "break-word",
                fontFamily: "inherit", fontSize: 13, lineHeight: 1.55,
                background: T.bg, padding: 14, borderRadius: 8,
                margin: 0, maxHeight: 480, overflowY: "auto"
              }}>{p.linkedin_thread_snapshot}</pre>
            </div>
          )
        }
        return (
          <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12, padding: 18, marginBottom: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5 }}>
                LinkedIn Thread <span style={{ fontWeight: 400, color: T.textTertiary, textTransform: "none", letterSpacing: 0, marginLeft: 4 }}>· {messages.length} message{messages.length === 1 ? "" : "s"}</span>
              </div>
              <div style={{ fontSize: 11, color: T.textTertiary }}>Updated {fmtShort(p.linkedin_thread_updated_at)}</div>
            </div>
            <div style={{
              background: T.bg, padding: 14, borderRadius: 8,
              maxHeight: 560, overflowY: "auto",
              display: "flex", flexDirection: "column", gap: 12,
            }}>
              {messages.map((msg, i) => {
                const isMe = msg.isMe
                return (
                  <div key={i} style={{
                    display: "flex",
                    justifyContent: isMe ? "flex-end" : "flex-start",
                  }}>
                    <div style={{
                      maxWidth: "78%",
                      background: isMe ? "#0a66c2" : "white",
                      color: isMe ? "white" : T.textPrimary,
                      border: isMe ? "none" : "1px solid " + T.border,
                      borderRadius: 12,
                      padding: "10px 14px",
                      fontSize: 13,
                      lineHeight: 1.5,
                      boxShadow: isMe ? "none" : "0 1px 2px rgba(0,0,0,0.04)",
                    }}>
                      <div style={{
                        display: "flex", alignItems: "baseline", gap: 8,
                        marginBottom: 4, justifyContent: "space-between",
                      }}>
                        <span style={{
                          fontSize: 11, fontWeight: 600,
                          color: isMe ? "rgba(255,255,255,0.85)" : T.textPrimary,
                        }}>{msg.speaker}</span>
                        <span style={{
                          fontSize: 10,
                          color: isMe ? "rgba(255,255,255,0.65)" : T.textTertiary,
                          whiteSpace: "nowrap",
                        }}>{msg.timestamp}</span>
                      </div>
                      <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{msg.body}</div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })()}
          </div>
        </details>
      )}
      </>)}

    </main>
  )
}

// Archive: hides this person from pipeline/dashboard lists and figures
// without touching their history (meetings, communications, notes all stay
// intact -- it's a person_status_tags row, tag="archived", same soft-remove
// mechanism as do_not_contact / not_a_fit / etc.). Inline confirm rather
// than a browser confirm() popup, matching this page's existing style
// (Cancel/Save pairs elsewhere on the profile).
function ArchiveControl({ isArchived, confirming, busy, onArchiveClick, onCancel, onConfirm, onUnarchive }) {
  const btnBase = { fontSize: 11, padding: "5px 10px", borderRadius: 6, cursor: "pointer", fontFamily: "inherit", fontWeight: 500, whiteSpace: "nowrap" }

  if (isArchived) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 11, padding: "4px 9px", borderRadius: 999, background: "rgba(100,116,139,0.12)", color: "#64748b", fontWeight: 600, letterSpacing: 0.3, textTransform: "uppercase" }}>Archived</span>
        <button disabled={busy} onClick={onUnarchive}
          style={Object.assign({}, btnBase, { border: "1px solid #cbd5e1", background: "white", color: "#475569" })}>
          Unarchive
        </button>
      </div>
    )
  }

  if (confirming) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 11, color: "#b91c1c" }}>Archive this person? Hidden from pipeline &amp; lists, nothing deleted.</span>
        <button disabled={busy} onClick={onCancel}
          style={Object.assign({}, btnBase, { border: "1px solid #cbd5e1", background: "white", color: "#475569" })}>
          Cancel
        </button>
        <button disabled={busy} onClick={onConfirm}
          style={Object.assign({}, btnBase, { border: "none", background: "#dc2626", color: "white" })}>
          {busy ? "Archiving…" : "Confirm archive"}
        </button>
      </div>
    )
  }

  return (
    <button onClick={onArchiveClick}
      style={Object.assign({}, btnBase, { border: "1px solid #fecaca", background: "white", color: "#b91c1c" })}>
      Archive
    </button>
  )
}

// Timeline meeting row — a compact, single descriptive line. It does NOT
// manage recaps or notes; clicking it jumps to the Meetings tab and scrolls
// to this meeting, where the recap/notes/edit live. Keeps the Timeline a
// clean chronological index rather than a second place to edit meetings.
function MeetingEntry({ m, onOpen }) {
  const accent = "#16a34a"
  const past = new Date(m.ends_at || m.starts_at).getTime() < Date.now()
  const eff = m.status === "canceled" ? "Canceled" : (past ? "Completed" : "Scheduled")
  const hasRecap = (m.recaps || []).length > 0 || (m.notes || []).length > 0
  return (
    <div onClick={function(){ onOpen(m.id) }} title="Open in Meetings tab"
      style={{ paddingTop: 10, paddingBottom: 10, borderBottom: "1px solid " + T.borderSoft, borderLeft: "3px solid " + accent, paddingLeft: 12, marginBottom: 4, cursor: "pointer" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: T.textPrimary }}>
          <span style={{ color: accent }}>Meeting</span>
          {m.meeting_type ? <span style={{ color: T.textTertiary, fontWeight: 400 }}>{" "}· {m.meeting_type}</span> : null}
          <span style={{ color: T.textTertiary, fontWeight: 400 }}>{" "}· {eff}</span>
          {hasRecap ? <span style={{ color: T.textTertiary, fontWeight: 400 }}>{" "}· has notes</span> : null}
          <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 400, color: "#3b82f6" }}>Open →</span>
        </div>
        <div style={{ fontSize: 11, color: T.textTertiary, whiteSpace: "nowrap" }}>{fmtDate(m.starts_at)}</div>
      </div>
      {m.title ? <div style={{ fontSize: 13, fontWeight: 500, marginTop: 3 }}>{m.title}</div> : null}
    </div>
  )
}

function AboutBlock({ text }) {
  const [open, setOpen] = useState(false)
  const clean = String(text).trim()
  const long = clean.length > 220
  const shown = open || !long ? clean : clean.slice(0, 220).replace(/\s+\S*$/, "") + "…"
  return (
    <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid " + T.borderSoft }}>
      <div style={{ fontSize: 10, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4 }}>About</div>
      <div style={{ fontSize: 13, color: T.textSecondary, lineHeight: 1.55, whiteSpace: "pre-wrap", maxWidth: 760 }}>{shown}</div>
      {long && (
        <button onClick={function(){ setOpen(!open) }}
          style={{ marginTop: 4, fontSize: 12, color: "#0f3d6e", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit", padding: 0, fontWeight: 500 }}>
          {open ? "less" : "more"}
        </button>
      )}
    </div>
  )
}

function TabBar({ active, onSelect, tabs }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 2, marginBottom: 18, borderBottom: "1px solid " + T.border }}>
      {tabs.map(function(t){
        const on = active === t.key
        return (
          <button key={t.key} onClick={function(){ onSelect(t.key) }}
            style={{
              padding: "9px 16px", fontSize: 13, fontWeight: on ? 600 : 500, fontFamily: "inherit",
              cursor: "pointer", background: "none", border: "none",
              color: on ? T.textPrimary : T.textTertiary,
              borderBottom: "2px solid " + (on ? "#0f3d6e" : "transparent"), marginBottom: -1,
            }}>{t.label}</button>
        )
      })}
    </div>
  )
}

function Field({ label, value }) {
  return (
    <div>
      <div style={{ fontSize: 11, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 3 }}>{label}</div>
      <div style={{ fontSize: 13, color: value ? T.textPrimary : T.textTertiary }}>{value || "—"}</div>
    </div>
  )
}

function Chip({ active, color, label, count, onClick }) {
  return (
    <button onClick={onClick} style={{
      fontSize: 12, padding: "4px 11px", borderRadius: 999, cursor: "pointer", fontFamily: "inherit",
      border: "1px solid " + (active ? color : "#d1d5db"),
      background: active ? color : "white",
      color: active ? "white" : "#475569", fontWeight: active ? 600 : 400,
      display: "inline-flex", alignItems: "center", gap: 6,
    }}>
      {label}
      <span style={{ fontSize: 11, opacity: 0.85, fontWeight: 400 }}>{count}</span>
    </button>
  )
}

function fmtSrcDate(iso) {
  if (!iso) return ""
  try { return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) } catch (e) { return "" }
}

// Provenance for one figure. A revenue a CFO told you and a revenue Sales
// Navigator guessed read identically without this.
function SourceChip({ meta }) {
  if (!meta || !meta.source) {
    return (
      <span style={{ fontSize: 9.5, color: "#b45309", whiteSpace: "nowrap" }} title="No source recorded — you can't tell where this came from">
        ⚠ source unknown
      </span>
    )
  }
  const w = sourceWeight(meta.source)
  const c = w === 3 ? { bg: "rgba(16,185,129,0.12)", fg: "#047857" }   // they told us
          : w === 1 ? { bg: "#fef3c7", fg: "#92400e" }                  // a guess
          :           { bg: "rgba(59,130,246,0.10)", fg: "#1d4ed8" }    // researched
  return (
    <span style={{ display: "inline-flex", alignItems: "baseline", gap: 4, whiteSpace: "nowrap" }}>
      <span style={{ fontSize: 9.5, padding: "1px 6px", borderRadius: 4, background: c.bg, color: c.fg, fontWeight: 600 }}>
        {sourceLabel(meta.source)}
      </span>
      {meta.at && <span style={{ fontSize: 9.5, color: "#9ca3af" }}>{fmtSrcDate(meta.at)}</span>}
    </span>
  )
}

function ChipRow({ label, items, color }) {
  if (!items || items.length === 0) return null
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ fontSize: 11, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 5 }}>{label}</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {items.map(function(it, i){
          return <span key={i} style={{ fontSize: 12, padding: "3px 9px", borderRadius: 6, background: color + "15", color: color, border: "1px solid " + color + "40" }}>{it}</span>
        })}
      </div>
    </div>
  )
}

// Warmth breakdown modal — opened by clicking the warmth pill. Shows every
// signal that fed the score (label, raw weight, recency decay, and the
// resulting contribution), sorted strongest-first, so Dalen can judge the
// accuracy of a given score for himself instead of trusting a bare number.
function WarmthBreakdownModal({ warmth, personName, onClose }) {
  const tc = TIER_COLORS[warmth.tier] || TIER_COLORS.cold
  const breakdown = warmth.breakdown || []
  const total = breakdown.reduce(function (sum, b) { return sum + b.contribution }, 0)

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 1200 }}>
      <div onClick={function (e) { e.stopPropagation() }} style={{ background: T.cardBg, borderRadius: 14, padding: 22, maxWidth: 560, width: "100%", maxHeight: "82vh", overflowY: "auto", boxShadow: "0 20px 60px rgba(0,0,0,0.35)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
          <span style={{ fontSize: 13, fontWeight: 700, padding: "4px 12px", borderRadius: 999, background: tc.bg, color: tc.fg, border: "1px solid " + tc.border }}>
            {warmth.tierLabel} · {warmth.score}
          </span>
          <div style={{ fontSize: 13, fontWeight: 600, color: T.textPrimary }}>{personName}</div>
          <button onClick={onClose} title="Close" style={{ marginLeft: "auto", background: "none", border: "none", cursor: "pointer", color: T.textTertiary, fontSize: 18, lineHeight: 1, padding: 4 }}>×</button>
        </div>
        <div style={{ fontSize: 11, color: T.textTertiary, marginBottom: 16, lineHeight: 1.5 }}>
          How this score was calculated — every signal below decays with a 75-day half-life, so older activity counts for less. Reciprocity (things THEY did, not outbound effort) is what drives this, not the CFO qualification score.
        </div>

        {warmth.flagged ? (
          <div style={{ padding: "12px 14px", borderRadius: 8, background: "rgba(185,28,28,0.08)", border: "1px solid rgba(185,28,28,0.25)", fontSize: 13, color: "#b91c1c" }}>
            Floored to 0 (Cold) — flagged {(warmth.flaggedTags || []).join(", ")}. No further signals are scored while a warning tag is active.
          </div>
        ) : breakdown.length === 0 ? (
          <div style={{ fontSize: 13, color: T.textTertiary }}>No scored signals on file yet — this person hasn't done anything (replied, attended, clicked, registered) that this model counts.</div>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 14 }}>
              {breakdown.map(function (b, i) {
                const pos = b.contribution >= 0
                return (
                  <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderRadius: 8, background: i % 2 === 0 ? "transparent" : T.borderSoft || "rgba(0,0,0,0.02)" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, color: T.textPrimary }}>{b.label}</div>
                      <div style={{ fontSize: 10.5, color: T.textTertiary, marginTop: 1 }}>
                        base weight {b.weight > 0 ? "+" : ""}{b.weight} · {Math.round(b.decay * 100)}% strength at this age
                      </div>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: pos ? "#15803d" : "#b91c1c", whiteSpace: "nowrap" }}>
                      {pos ? "+" : ""}{b.contribution.toFixed(1)}
                    </div>
                  </div>
                )
              })}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 12, borderTop: "1px solid " + T.border, fontSize: 13 }}>
              <span style={{ color: T.textTertiary }}>Total (clamped 0–100)</span>
              <span style={{ fontWeight: 700, color: T.textPrimary }}>{total.toFixed(1)} → {warmth.score}/100</span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}


// One pill per event: "Nov 12 Happy hour · Registered". The words are the roster's
// own statuses (Queued / Invited / Registered / Confirmed / Attended / ...), so the
// pill and the event page always say the same thing. Click → that event's roster.
const EVENT_PILL_COLORS = {
  Queued:      { bg: "#e0e7ff", border: "#a5b4fc", fg: "#3730a3" },
  Invited:     { bg: "#eaf0f8", border: "#c7d5ea", fg: "#1e3a5f" },
  Registered:  { bg: "#fff7e6", border: "#f4d58a", fg: "#8a5a00" },
  Requested:   { bg: "#fff7e6", border: "#f4d58a", fg: "#8a5a00" },
  Confirmed:   { bg: "#dcfce7", border: "#86efac", fg: "#166534" },
  Attended:    { bg: "#16a34a", border: "#16a34a", fg: "#ffffff" },
  Unavailable: { bg: "#fef3c7", border: "#fcd34d", fg: "#92400e" },
  Declined:    { bg: "#fee2e2", border: "#fca5a5", fg: "#991b1b" },
  "No-show":   { bg: "#fee2e2", border: "#fca5a5", fg: "#991b1b" },
}
function EventStatusPill({ e }) {
  const c = EVENT_PILL_COLORS[e.status] || EVENT_PILL_COLORS.Invited
  let when = ""
  try { when = new Date(e.event_date).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" }) } catch (x) {}
  const what = e.kind === "workshop" ? "Workshop" : e.kind === "happy_hour" ? "Happy hour" : String(e.name || "Event").slice(0, 28)
  const label = e.status === "Requested" ? "Registered" : e.status
  return (
    <Link href={"/events/" + e.slug} title={(e.name || "") + " — open the event roster"} style={{
      fontSize: 11.5, fontWeight: 600, padding: "3px 10px", borderRadius: 999, textDecoration: "none", whiteSpace: "nowrap",
      background: c.bg, border: "1px solid " + c.border, color: c.fg,
    }}>{when} {what} · {label}</Link>
  )
}


// A bordered tag box: header with count, a tag area that stays as short as its content and only scrolls
// once it passes ~4 rows (CSS "scroll shadows" show when there's more above/below), and an optional footer.
function TagBox({ label, dot, count, hint, children, footer, grow }) {
  const kids = Array.isArray(children) ? children.filter(Boolean) : (children ? [children] : [])
  const empty = kids.length === 0 || (Array.isArray(children) && children.length === 0)
  return (
    <div style={{ border: "1px solid " + T.border, borderRadius: 10, padding: "12px 14px", background: "#ffffff", display: "flex", flexDirection: "column" }}>
      <div title={hint || ""} style={{ fontSize: 11, fontWeight: 700, color: T.textSecondary, marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ width: 8, height: 8, borderRadius: dot.round ? "50%" : 2, background: dot.color, display: "inline-block" }} />
        {label}
        <span style={{ fontWeight: 500, color: T.textTertiary }}>· {count}</span>
      </div>
      <div style={grow ? { display: "block", minHeight: 24 } : {
        display: "flex", gap: 6, flexWrap: "wrap", alignContent: "flex-start", alignItems: "center",
        maxHeight: 118, overflowY: "auto", minHeight: 24, paddingRight: 2,
        background: "linear-gradient(#fff 30%, rgba(255,255,255,0)) 0 0 / 100% 28px no-repeat local, linear-gradient(rgba(255,255,255,0), #fff 70%) 0 100% / 100% 28px no-repeat local, radial-gradient(farthest-side at 50% 0, rgba(0,0,0,.16), rgba(0,0,0,0)) 0 0 / 100% 9px no-repeat scroll, radial-gradient(farthest-side at 50% 100%, rgba(0,0,0,.16), rgba(0,0,0,0)) 0 100% / 100% 9px no-repeat scroll",
        backgroundColor: "#fff",
      }}>
        {empty ? <span style={{ fontSize: 12, color: T.textTertiary }}>None</span> : children}
      </div>
      {footer ? <div style={{ marginTop: 10 }}>{footer}</div> : null}
    </div>
  )
}


// Email + consent: a green "Subscribed" pill sits right next to the address when they've given
// permission to be emailed about events; otherwise a button records it (with what they said).
function EmailField({ p, emails, onChanged }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const consent = p.email_consent
  const when = p.email_consent_at ? new Date(p.email_consent_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" }) : ""

  function save(subscribe) {
    setBusy(true); setErr("")
    fetch("/api/people/" + p.id + "/email-consent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subscribe: subscribe, note: note }) })
      .then(function (r) { return r.json() })
      .then(function (d) {
        if (d.ok) { setOpen(false); setNote(""); onChanged && onChanged() }
        else if (d.error === "opted_out") setErr("They unsubscribed themselves" + (d.at ? " on " + new Date(d.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "") + " — not changing that.")
        else if (d.error === "no_email") setErr("No email on file.")
        else setErr("Couldn't save" + (d.error ? ": " + d.error : "") + ".")
      })
      .catch(function () { setErr("Couldn't save — network error.") })
      .finally(function () { setBusy(false) })
  }

  return (
    <div>
      <div style={{ fontSize: 11, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 3 }}>Email</div>
      <div style={{ fontSize: 13, color: p.email ? T.textPrimary : T.textTertiary, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {p.email || "—"}
        {(emails || []).length > 1 && <span title="Outbound email goes to this address" style={{ fontSize: 10.5, fontWeight: 600, padding: "1px 7px", borderRadius: 999, background: "#e0f2fe", color: "#075985" }}>primary</span>}
        {consent === "subscribed" && (
          <span title={"Gave permission to be emailed" + (when ? " · " + when : "") + (p.email_consent_source ? " · " + p.email_consent_source : "")}
            style={{ fontSize: 11, fontWeight: 600, padding: "2px 9px", borderRadius: 999, background: "#dcfce7", border: "1px solid #86efac", color: "#166534", whiteSpace: "nowrap" }}>✓ Subscribed</span>
        )}
        {consent === "unsubscribed" && (
          <span title="Opted out — do not email" style={{ fontSize: 11, fontWeight: 600, padding: "2px 9px", borderRadius: 999, background: "#fee2e2", border: "1px solid #fca5a5", color: "#991b1b", whiteSpace: "nowrap" }}>Unsubscribed</span>
        )}
      </div>
      <OtherEmails p={p} emails={emails} onChanged={onChanged} />
      {consent === "subscribed" && (
        <div style={{ fontSize: 11, color: T.textTertiary, marginTop: 3 }}>
          {when}{p.email_consent_source ? " · " + p.email_consent_source : ""} ·{" "}
          <span onClick={function () { if (!busy && confirm("Remove " + (p.first_name || "this person") + " from the email list?")) save(false) }} style={{ cursor: "pointer", textDecoration: "underline" }}>Unsubscribe</span>
        </div>
      )}
      {consent !== "subscribed" && consent !== "unsubscribed" && !open && (
        <button onClick={function () { setOpen(true) }} style={{ marginTop: 5, padding: "3px 10px", fontSize: 11.5, fontWeight: 600, borderRadius: 6, border: "1px solid " + T.border, background: "white", color: T.textSecondary, cursor: "pointer", fontFamily: "inherit" }}>{p.email ? "Mark as subscribed" : "Mark as subscribed (no email yet)"}</button>
      )}
      {open && (
        <div style={{ marginTop: 6 }}>
          <textarea value={note} onChange={function (e) { setNote(e.target.value) }} rows={3}
            placeholder="What did they say? (saved to their timeline as proof of permission)"
            style={{ width: "100%", boxSizing: "border-box", padding: "6px 9px", fontSize: 12, border: "1px solid " + T.border, borderRadius: 6, fontFamily: "inherit", outline: "none" }} />
          <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
            <button disabled={busy} onClick={function () { save(true) }} style={{ padding: "4px 12px", fontSize: 12, fontWeight: 600, borderRadius: 6, border: "none", background: "#16a34a", color: "white", cursor: busy ? "not-allowed" : "pointer", fontFamily: "inherit" }}>{busy ? "Saving…" : "Save as subscribed"}</button>
            <button disabled={busy} onClick={function () { setOpen(false); setErr("") }} style={{ padding: "4px 12px", fontSize: 12, borderRadius: 6, border: "1px solid " + T.border, background: "white", color: T.textTertiary, cursor: "pointer", fontFamily: "inherit" }}>Cancel</button>
          </div>
        </div>
      )}
      {err && <div style={{ fontSize: 11.5, color: "#991b1b", marginTop: 5 }}>{err}</div>}
    </div>
  )
}


// Every other address on file for this person. Inbound mail from any of them lands on this
// profile; outbound goes to the primary. Shows where each came from, lets you add one, and
// lets you promote one to primary.
function OtherEmails({ p, emails, onChanged }) {
  const [adding, setAdding] = useState(false)
  const [val, setVal] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const others = (emails || []).filter(function (e) { return (e.email || "").toLowerCase() !== (p.email || "").toLowerCase() })

  function add() {
    setBusy(true); setErr("")
    fetch("/api/people/" + p.id + "/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: val }) })
      .then(function (r) { return r.json() })
      .then(function (d) {
        if (d.ok) { setAdding(false); setVal(""); onChanged && onChanged() }
        else if (d.error === "invalid_email") setErr("That doesn't look like an email address.")
        else if (d.error === "belongs_to_other") setErr("Already on another profile: " + ((d.other && d.other.full_name) || "someone else") + ((d.other && d.other.company) ? " (" + d.other.company + ")" : "") + ". That is a duplicate to merge.")
        else setErr("Couldn't save" + (d.error ? ": " + d.error : "") + ".")
      })
      .catch(function () { setErr("Couldn't save — network error.") })
      .finally(function () { setBusy(false) })
  }
  function makePrimary(email) {
    if (!confirm("Send future email to " + email + " instead of " + (p.email || "the current address") + "?")) return
    fetch("/api/people/" + p.id + "/emails", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email }) })
      .then(function (r) { return r.json() }).then(function (d) { if (d.ok) onChanged && onChanged() })
  }
  function remove(email) {
    if (!confirm("Remove " + email + " from this profile?")) return
    setErr("")
    fetch("/api/people/" + p.id + "/emails", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email }) })
      .then(function (r) { return r.json() }).then(function (d) { if (d.ok) onChanged && onChanged(); else setErr("Couldn't remove it.") })
      .catch(function () { setErr("Couldn't remove it — network error.") })
  }
  const SRC = { "backfill_primary": "", "people.email": "", "people.email2": "second address", "inbox_merge": "merged from inbox", "manual": "added by hand", "provisors_list": "from a ProVisors list", "email_intake": "from their email" }

  return (
    <div style={{ marginTop: 5 }}>
      {others.map(function (e) {
        const note = SRC[e.source] != null ? SRC[e.source] : (e.source || "")
        return (
          <div key={e.email} style={{ fontSize: 12.5, color: T.textSecondary, display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
            <span>{e.email}</span>
            {(e.label !== "primary" && e.label || note) && <span style={{ fontSize: 11, color: T.textTertiary }}>{[e.label !== "primary" ? e.label : null, note].filter(Boolean).join(" · ")}</span>}
            <span onClick={function () { makePrimary(e.email) }} style={{ fontSize: 11, color: T.textTertiary, textDecoration: "underline", cursor: "pointer" }}>make primary</span>
            <span onClick={function () { remove(e.email) }} style={{ fontSize: 11, color: T.textTertiary, textDecoration: "underline", cursor: "pointer" }}>remove</span>
          </div>
        )
      })}
      {!adding && <span onClick={function () { setAdding(true) }} style={{ fontSize: 11.5, color: T.textTertiary, textDecoration: "underline", cursor: "pointer" }}>+ add another email</span>}
      {adding && (
        <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
          <input value={val} onChange={function (e) { setVal(e.target.value) }} placeholder="name@company.com" autoFocus
            style={{ flex: 1, minWidth: 0, padding: "4px 8px", fontSize: 12, border: "1px solid " + T.border, borderRadius: 6, fontFamily: "inherit", outline: "none" }} />
          <button disabled={busy || !val} onClick={add} style={{ padding: "4px 10px", fontSize: 12, fontWeight: 600, borderRadius: 6, border: "none", background: "#0ea5e9", color: "white", cursor: "pointer", fontFamily: "inherit" }}>{busy ? "…" : "Add"}</button>
          <button disabled={busy} onClick={function () { setAdding(false); setErr(""); setVal("") }} style={{ padding: "4px 10px", fontSize: 12, borderRadius: 6, border: "1px solid " + T.border, background: "white", color: T.textTertiary, cursor: "pointer", fontFamily: "inherit" }}>Cancel</button>
        </div>
      )}
      {err && <div style={{ fontSize: 11.5, color: "#991b1b", marginTop: 4 }}>{err}</div>}
    </div>
  )
}
