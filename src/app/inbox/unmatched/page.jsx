"use client"
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { T } from "@/lib/pipelineTheme"

function fmtDate(s) {
  if (!s) return "—"
  const d = new Date(s)
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) +
         " · " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
}

function guessNames(fromName, fromAddress) {
  if (fromName) {
    if (fromName.includes(",")) {
      const [last, first] = fromName.split(",").map(s => s.trim())
      return { first_name: first || "", last_name: last || "" }
    }
    const parts = fromName.trim().split(/\s+/)
    if (parts.length === 1) return { first_name: parts[0], last_name: "" }
    const last_name = parts.pop()
    return { first_name: parts.join(" "), last_name }
  }
  // Fallback: parse from local part of email
  const local = (fromAddress || "").split("@")[0] || ""
  const parts = local.split(/[._-]/).filter(Boolean)
  if (parts.length === 0) return { first_name: "", last_name: "" }
  const cap = w => w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : ""
  return { first_name: cap(parts[0]), last_name: cap(parts[parts.length - 1]) }
}

function guessCompany(fromAddress) {
  const domain = (fromAddress || "").split("@")[1] || ""
  const root = domain.split(".").slice(-2, -1)[0]
  if (!root) return ""
  // Common public domains — return empty
  if (["gmail","yahoo","hotmail","outlook","aol","icloud","me","protonmail","fastmail"].includes(root.toLowerCase())) return ""
  return root[0].toUpperCase() + root.slice(1)
}

export default function UnmatchedInboxPage() {
  const [status, setStatus] = useState("new")
  const [disposition, setDisposition] = useState(null)  // Filed sub-filter: null | 'file' | 'ignore'
  const [data, setData] = useState(null)
  const [err, setErr] = useState(null)
  const [expandedId, setExpandedId] = useState(null)
  const [showRules, setShowRules] = useState(false)
  const [blocked, setBlocked] = useState(null)   // the saved blacklist

  function loadBlocked() {
    fetch("/api/inbox/blocklist", { cache: "no-store" })
      .then(function(r){ return r.json() })
      .then(function(j){ setBlocked((j && j.blocked) || []) })
      .catch(function(){ setBlocked([]) })
  }
  function unblock(pattern) {
    if (!confirm("Un-block " + pattern + "? Their mail will land in your queue again.")) return
    fetch("/api/inbox/blocklist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pattern: pattern, action: "unblock" }) })
      .then(function(r){ return r.json() }).then(function(){ loadBlocked() })
  }

  async function load() {
    try {
      const qs = `status=${status}` + (status === "filed" && disposition ? `&disposition=${disposition}` : "")
      const r = await fetch(`/api/inbox/unmatched?${qs}`, { cache: "no-store" })
      if (!r.ok) throw new Error("HTTP " + r.status)
      const j = await r.json()
      setData(j)
    } catch (e) { setErr(e.message) }
  }
  useEffect(function(){ if (status !== "blocked") load() }, [status, disposition])
  useEffect(function(){ if (status !== "filed") setDisposition(null) }, [status])
  useEffect(function(){ if (status === "blocked") loadBlocked() }, [status])
  useEffect(function(){ loadBlocked() }, [])   // prime the Blocked tab's count on mount

  return (
    <main style={{ padding: "32px 36px", maxWidth: 980 }}>
      <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0 }}>Unmatched inbox</h1>
      <p style={{ color: T.textSecondary, fontSize: 13, marginTop: 8, marginBottom: 20, maxWidth: 700 }}>
        Emails from senders not yet in PeerChair. <strong>Needs you</strong> is the only tab that wants a decision \u2014 org blasts and system mail are routed to <strong>Filed</strong> by the sender registry. Nothing is deleted by a rule: every filed message stays here, shows which rule filed it, and can be pulled back into the queue in one click.
      </p>

      <div style={{ display: "flex", gap: 4, borderBottom: "1px solid " + T.border, marginBottom: 20 }}>
        {[
          { key: "new", label: "Needs you" },
          { key: "filed", label: "Filed \u2014 org & system" },
          { key: "added_to_peerchair", label: "Added" },
          { key: "merged_into_existing", label: "Merged" },
          { key: "archived", label: "Archived" },
          { key: "ignored", label: "Ignored" },
          { key: "blocked", label: "Blocked" },
          { key: "all", label: "All" },
        ].map(function(t){
          const isActive = status === t.key
          const count = t.key === "blocked" ? (blocked ? blocked.length : "") : (data && data.counts ? (data.counts[t.key] || 0) : 0)
          return (
            <button key={t.key} onClick={function(){ setStatus(t.key) }}
              style={{
                fontSize: 13, padding: "10px 14px",
                border: "none", background: "transparent",
                borderBottom: isActive ? "2px solid " + T.textPrimary : "2px solid transparent",
                color: isActive ? T.textPrimary : T.textSecondary,
                fontWeight: isActive ? 600 : 400,
                cursor: "pointer", fontFamily: "inherit",
                marginBottom: -1,
              }}>
              {t.label}
              {(t.key === "blocked" ? blocked !== null : !!data) && <span style={{ marginLeft: 6, fontSize: 11, color: T.textTertiary }}>{count}</span>}
            </button>
          )
        })}
      </div>

      {status === "filed" && data && (
        <div style={{ background: "#f8fafc", border: "1px solid " + T.border, borderRadius: 10, padding: 14, marginBottom: 16 }}>
          <div style={{ fontSize: 12.5, color: T.textSecondary, lineHeight: 1.5 }}>
            These were routed out of your queue by a sender rule \u2014 not deleted, not hidden. Every row below names the rule that filed it.
            If something in here actually needs you, hit <strong>Pull back into queue</strong>: it returns every message from that sender and
            pins them to the queue permanently.
          </div>
          <div style={{ display: "flex", gap: 6, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
            {[
              { key: null, label: "Everything filed", n: data.counts.filed || 0 },
              { key: "file", label: "Organizations", n: (data.filed_breakdown || {}).org || 0 },
              { key: "ignore", label: "System noise", n: (data.filed_breakdown || {}).noise || 0 },
            ].map(function(f){
              const on = disposition === f.key
              return (
                <button key={String(f.key)} onClick={function(){ setDisposition(f.key) }}
                  style={{
                    fontSize: 12, padding: "5px 11px", borderRadius: 999, cursor: "pointer", fontFamily: "inherit",
                    border: "1px solid " + (on ? T.textPrimary : T.border),
                    background: on ? T.textPrimary : "white",
                    color: on ? "white" : T.textSecondary, fontWeight: on ? 600 : 400,
                  }}>
                  {f.label} <span style={{ opacity: 0.7 }}>{f.n}</span>
                </button>
              )
            })}
            <button onClick={function(){ setShowRules(!showRules) }}
              style={{ marginLeft: "auto", fontSize: 12, padding: "5px 11px", borderRadius: 999, border: "1px solid " + T.border, background: "white", color: T.textSecondary, cursor: "pointer", fontFamily: "inherit" }}>
              {showRules ? "Hide" : "Show"} the {(data.rules || []).length} rules doing this
            </button>
          </div>

          {showRules && (
            <div style={{ marginTop: 12, borderTop: "1px solid " + T.borderSoft, paddingTop: 10 }}>
              {(data.rules || []).map(function(r){
                return (
                  <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "baseline", padding: "5px 0", fontSize: 12, borderBottom: "1px solid " + T.borderSoft }}>
                    <code style={{ fontSize: 11.5, color: T.textPrimary, minWidth: 260 }}>
                      {r.match_type === "domain" ? "*@" + r.pattern : r.pattern}
                    </code>
                    <span style={{ color: T.textSecondary, flex: 1 }}>{r.label}</span>
                    <span style={{ fontSize: 10.5, padding: "1px 7px", borderRadius: 4, ...dispChip(r.disposition) }}>{r.disposition}</span>
                  </div>
                )
              })}
              <div style={{ fontSize: 11.5, color: T.textTertiary, marginTop: 10, lineHeight: 1.5 }}>
                Order of operations: <strong>known person &rarr; sender rule &rarr; your queue</strong>. A rule can never intercept mail from
                someone already in PeerChair. Address rules beat domain rules, so a <em>queue</em> override always wins.
              </div>
            </div>
          )}
        </div>
      )}

      {status === "blocked" ? (
        <div>
          <div style={{ fontSize: 12.5, color: T.textSecondary, marginBottom: 14, lineHeight: 1.5 }}>
            Senders you\u2019ve <strong>permanently ignored</strong>. Their mail is routed straight out of your queue \u2014 not deleted, just never shown. Un-block anyone to start seeing them again.
          </div>
          {blocked === null ? (
            <div style={{ color: T.textTertiary, fontSize: 13 }}>Loading\u2026</div>
          ) : blocked.length === 0 ? (
            <div style={{ color: T.textTertiary, fontSize: 13, padding: "28px 0", textAlign: "center" }}>No blocked senders. Use \u201cPermanently ignore\u201d on a message to add one.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {blocked.map(function(b){
                return (
                  <div key={b.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, background: T.cardBg, border: "1px solid " + T.border, borderRadius: 10, padding: "11px 14px" }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 600, color: T.textPrimary }}>{b.label || b.pattern}</div>
                      <div style={{ fontSize: 11.5, color: T.textTertiary, marginTop: 2 }}>
                        <code>{b.pattern}</code>{b.created_at ? "  \u00b7  blocked " + new Date(b.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : ""}
                      </div>
                    </div>
                    <button onClick={function(){ unblock(b.pattern) }}
                      style={btnStyle("white", "#0a66c2", "#bfdbfe")}>Un-block</button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : (<>

      {err && <div style={{ color: "#dc2626", fontSize: 13 }}>Error: {err}</div>}
      {!data && !err && <div style={{ color: T.textTertiary, fontSize: 13 }}>Loading\u2026</div>}
      {data && data.items.length === 0 && (
        <div style={{ color: T.textTertiary, fontSize: 13, padding: "32px 0", textAlign: "center" }}>
          {status === "new" ? "Nothing needs you. Inbox is clean."
            : status === "filed" ? "Nothing filed yet."
            : "No items in this tab."}
        </div>
      )}

      {data && data.items.map(function(item){
        return (
          <UnmatchedRow key={item.id} item={item}
            isExpanded={expandedId === item.id}
            onToggle={function(){ setExpandedId(expandedId === item.id ? null : item.id) }}
            onActioned={async function(){ setExpandedId(null); await load() }}
          />
        )
      })}
      </>)}
    </main>
  )
}

function UnmatchedRow({ item, isExpanded, onToggle, onActioned }) {
  const [mode, setMode] = useState(null)  // 'add' | 'merge' | 'org' | null
  // A filed row has had no human decision made on it — it can still be
  // added/merged/ignored straight from the Filed tab.
  const showActions = item.status === "new" || item.status === "filed"
  const isFiled = item.status === "filed"

  async function unfile() {
    if (!confirm(`Pull ${item.from_address} back into the queue?\n\nThis returns every filed message from this sender and stops them ever being filed again.`)) return
    const r = await fetch(`/api/inbox/unmatched/${item.id}/action`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "unfile" })
    })
    const j = await r.json().catch(function(){ return {} })
    if (!r.ok) { alert("Failed: " + (j.error || r.status)); return }
    alert(`Returned ${j.restored} message${j.restored === 1 ? "" : "s"} from ${j.sender} to the queue.`)
    await onActioned()
  }

  return (
    <div style={{
      background: T.cardBg, border: "1px solid " + T.border, borderRadius: 10,
      padding: 16, marginBottom: 10
    }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: T.textPrimary }}>
            {item.from_name || item.from_address}
            {item.from_name && <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 400, color: T.textTertiary }}>{item.from_address}</span>}
          </div>
          <div style={{ fontSize: 13, color: T.textPrimary, marginTop: 4, fontWeight: 500 }}>
            {item.subject || "(no subject)"}
          </div>
          {item.body_preview && (
            <div style={{ fontSize: 12, color: T.textSecondary, marginTop: 6, lineHeight: 1.5, maxHeight: 60, overflow: "hidden" }}>
              {item.body_preview.slice(0, 280)}{item.body_preview.length > 280 ? "…" : ""}
            </div>
          )}
          <div style={{ fontSize: 11, color: T.textTertiary, marginTop: 8 }}>
            {fmtDate(item.occurred_at)} · {item.direction}
            {item.status !== "new" && !isFiled && <span style={{ marginLeft: 8, padding: "1px 6px", borderRadius: 4, background: "#e7e5e4", color: T.textSecondary }}>{item.status.replace(/_/g, " ")}</span>}
            {item.unfiled_at && <span style={{ marginLeft: 8, padding: "1px 6px", borderRadius: 4, background: "#fef3c7", color: "#92400e" }}>pulled back from filing</span>}
          </div>
          {isFiled && (
            <div style={{ marginTop: 8, fontSize: 11, color: T.textTertiary, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span style={{ fontSize: 10.5, padding: "1px 7px", borderRadius: 4, ...dispChip(item.filed_disposition) }}>
                {item.filed_disposition === "ignore" ? "system noise" : "organization"}
              </span>
              <span>Filed by rule: <strong style={{ color: T.textSecondary }}>{item.filed_label || "(unlabelled rule)"}</strong></span>
              <span>· no decision needed from you</span>
            </div>
          )}
        </div>
        {showActions && !isExpanded && (
          <div style={{ display: "flex", gap: 6, flexShrink: 0, flexWrap: "wrap", justifyContent: "flex-end", maxWidth: 300 }}>
            {isFiled && (
              <button onClick={unfile} style={btnStyle("#fffbeb", "#92400e", "#fcd34d")}>
                Pull back into queue
              </button>
            )}
            <button onClick={function(){ setMode("add"); onToggle() }}
              style={btnStyle("#10b981", "white")}>Add to PeerChair</button>
            <button onClick={function(){ setMode("merge"); onToggle() }}
              style={btnStyle("white", T.textPrimary, T.border)}>Already in PeerChair</button>
            <button onClick={function(){ setMode("org"); onToggle() }}
              style={btnStyle("white", "#1d4ed8", "#bfdbfe")}>Not a person — organization</button>
            <button onClick={async function(){
              if (!confirm("Ignore this message? You can undo by switching to the Ignored tab.")) return
              const r = await fetch(`/api/inbox/unmatched/${item.id}/action`, {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "ignore" })
              })
              if (!r.ok) { const j = await r.json().catch(()=>({})); alert("Failed: " + (j.error || r.status)); return }
              await onActioned()
            }}
              style={btnStyle("transparent", T.textSecondary)}>Ignore</button>
            <button onClick={async function(){
              if (!confirm("Permanently ignore " + (item.from_address || "this sender") + "?\n\nEvery future message from them is routed straight out of your queue, and anything queued from them now is filed. They go on your Blocked list, where you can un-block them anytime.")) return
              const r = await fetch(`/api/inbox/unmatched/${item.id}/action`, {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "block_sender" })
              })
              const j = await r.json().catch(()=>({}))
              if (!r.ok) { alert("Failed: " + (j.error || r.status)); return }
              alert("Blocked " + j.sender + "." + (j.swept ? " " + j.swept + " queued message" + (j.swept===1?"":"s") + " filed." : ""))
              await onActioned()
            }}
              style={btnStyle("white", "#7c2d12", "#fed7aa")}>Permanently ignore</button>
            <button onClick={async function(){
              const r = await fetch(`/api/inbox/unmatched/${item.id}/action`, {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "archive" })
              })
              if (!r.ok) { const j = await r.json().catch(()=>({})); alert("Failed: " + (j.error || r.status)); return }
              await onActioned()
            }}
              style={btnStyle("white", "#64748b", "#cbd5e1")}>Archive</button>
            <button onClick={async function(){
              if (!confirm("Hard-delete this row from the database? This is permanent.")) return
              const r = await fetch(`/api/inbox/unmatched/${item.id}/action`, {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "delete" })
              })
              if (!r.ok) { const j = await r.json().catch(()=>({})); alert("Failed: " + (j.error || r.status)); return }
              await onActioned()
            }}
              style={btnStyle("white", "#b91c1c", "#fecaca")}>Delete</button>
          </div>
        )}
      </div>

      {isExpanded && mode === "add" && (
        <AddPanel item={item} onCancel={function(){ setMode(null); onToggle() }} onDone={onActioned} />
      )}
      {isExpanded && mode === "merge" && (
        <MergePanel item={item} onCancel={function(){ setMode(null); onToggle() }} onDone={onActioned} />
      )}
      {isExpanded && mode === "org" && (
        <OrgPanel item={item} onCancel={function(){ setMode(null); onToggle() }} onDone={onActioned} />
      )}
    </div>
  )
}

function AddPanel({ item, onCancel, onDone }) {
  const guessed = guessNames(item.from_name, item.from_address)
  const [firstName, setFirstName] = useState(guessed.first_name)
  const [lastName, setLastName] = useState(guessed.last_name)
  const [email, setEmail] = useState(item.from_address || "")
  // Default to Contact — the honest answer for most people, and what 4,099 of
  // the 6,595 records already are. You promote into a pipeline once you know
  // something, not on the way in.
  const [role, setRole] = useState("contact")
  const [company, setCompany] = useState(guessCompany(item.from_address))
  const [title, setTitle] = useState("")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!firstName || !lastName) { alert("First name and last name required."); return }
    setBusy(true)
    try {
      const r = await fetch(`/api/inbox/unmatched/${item.id}/action`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "add_to_peerchair", first_name: firstName, last_name: lastName, email, role, company, title, note })
      })
      const j = await r.json()
      if (!r.ok) { alert("Failed: " + (j.error || r.status)); return }
      if (j.also_linked) alert(`${j.also_linked} other message${j.also_linked === 1 ? "" : "s"} from ${item.from_address} moved onto their timeline too.`)
      await onDone()
    } finally { setBusy(false) }
  }

  return (
    <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid " + T.borderSoft }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 10 }}>Add to PeerChair</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
        <Field label="First name" value={firstName} onChange={setFirstName} />
        <Field label="Last name" value={lastName} onChange={setLastName} />
        <Field label="Email" value={email} onChange={setEmail} />
        <Field label="Title" value={title} onChange={setTitle} />
        <Field label="Company" value={company} onChange={setCompany} />
      </div>
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 11, color: T.textTertiary, marginBottom: 4 }}>Role</div>
        <select value={role} onChange={e => setRole(e.target.value)}
          style={{ fontSize: 13, padding: "6px 10px", borderRadius: 6, border: "1px solid " + T.border, background: "white", fontFamily: "inherit" }}>
          <option value="contact">Contact — not in a pipeline</option>
          <option value="cfo">CFO prospect</option>
          <option value="sponsor_contact">Sponsor contact</option>
          <option value="client">Client</option>
        </select>
        <div style={{ fontSize: 11, color: T.textTertiary, marginTop: 6, lineHeight: 1.5 }}>
          {role === "contact"
            ? "They get a record and a timeline, and stay out of your CFO and sponsor pipelines. Promote them later when you know more."
            : role === "cfo"
              ? "Enters the CFO pipeline at 'pool'."
              : role === "client"
              ? "Someone you work for directly, or are trying to. They show on the Clients page and stay out of the CFO and sponsor pipelines."
              : "Enters the sponsor pipeline at 'pool' — the list you actually work."}
        </div>
      </div>

      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 11, color: T.textTertiary, marginBottom: 4 }}>
          Why are they here? <span style={{ color: T.textTertiary }}>(optional, goes on their record)</span>
        </div>
        <input value={note} onChange={e => setNote(e.target.value)}
          placeholder="e.g. Vendor — pitched DIPSY at the VIP Lunch"
          style={{ fontSize: 13, padding: "6px 10px", borderRadius: 6, border: "1px solid " + T.border, width: "100%", boxSizing: "border-box", fontFamily: "inherit" }} />
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={submit} disabled={busy} style={btnStyle("#10b981", "white")}>
          {busy ? "Adding…" : "Add + link this message"}
        </button>
        <button onClick={onCancel} style={btnStyle("transparent", T.textSecondary)}>Cancel</button>
      </div>
    </div>
  )
}

function MergePanel({ item, onCancel, onDone }) {
  const [query, setQuery] = useState("")
  const [results, setResults] = useState([])
  const [selected, setSelected] = useState(null)
  const [busy, setBusy] = useState(false)
  const [suggestions, setSuggestions] = useState(null)
  const timerRef = useRef(null)

  // Who is this probably? Suggestions are evidence, not decisions — nothing is
  // written until a button is pressed.
  useEffect(function(){
    let cancelled = false
    ;(async function(){
      try {
        const r = await fetch(`/api/inbox/unmatched/${item.id}/suggestions`, { cache: "no-store" })
        if (!r.ok) { if (!cancelled) setSuggestions([]); return }
        const j = await r.json()
        if (!cancelled) setSuggestions(j.suggestions || [])
      } catch (e) { if (!cancelled) setSuggestions([]) }
    })()
    return function(){ cancelled = true }
  }, [item.id])

  useEffect(function(){
    clearTimeout(timerRef.current)
    if (!query || query.length < 2) { setResults([]); return }
    timerRef.current = setTimeout(async function(){
      try {
        const r = await fetch(`/api/people/search?q=${encodeURIComponent(query)}&limit=8`, { cache: "no-store" })
        if (r.ok) {
          const j = await r.json()
          setResults(j.results || j.people || j || [])
        }
      } catch (e) { /* ignore */ }
    }, 200)
    return function(){ clearTimeout(timerRef.current) }
  }, [query])

  async function submit() {
    if (!selected) return
    setBusy(true)
    try {
      const r = await fetch(`/api/inbox/unmatched/${item.id}/action`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "merge_into_existing", person_id: selected.id })
      })
      const j = await r.json()
      if (!r.ok) { alert("Failed: " + (j.error || r.status)); return }
      const bits = []
      if (j.alias_learned) bits.push(`${j.address} is now saved as one of their addresses \u2014 mail from it will match automatically from here on.`)
      if (j.also_merged) bits.push(`${j.also_merged} other message${j.also_merged === 1 ? "" : "s"} from that address moved to their timeline too.`)
      if (bits.length) alert(bits.join("\n\n"))
      await onDone()
    } finally { setBusy(false) }
  }

  return (
    <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid " + T.borderSoft }}>
      {suggestions === null && (
        <div style={{ fontSize: 12, color: T.textTertiary, marginBottom: 10 }}>Looking for a likely match\u2026</div>
      )}
      {suggestions && suggestions.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8 }}>
            Probably this person
          </div>
          {suggestions.map(function(sg){
            const isSel = selected && selected.id === sg.id
            return (
              <div key={sg.id} onClick={function(){ setSelected(sg); setQuery(sg.full_name) }}
                style={{
                  border: "1px solid " + (isSel ? "#10b981" : T.border),
                  background: isSel ? "rgba(16,185,129,0.06)" : "white",
                  borderRadius: 8, padding: "10px 12px", marginBottom: 6, cursor: "pointer",
                }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: T.textPrimary }}>{sg.full_name}</span>
                  <span style={{ fontSize: 10, padding: "1px 7px", borderRadius: 4, ...confChip(sg.confidence) }}>{sg.confidence}</span>
                  {sg.company && <span style={{ fontSize: 11.5, color: T.textTertiary }}>{sg.company}</span>}
                </div>
                <div style={{ fontSize: 11, color: T.textSecondary, marginTop: 4 }}>
                  On file as {(sg.known_addresses || []).join(", ") || "(no address)"}
                </div>
                <ul style={{ margin: "6px 0 0", paddingLeft: 16, fontSize: 11, color: T.textTertiary, lineHeight: 1.5 }}>
                  {sg.reasons.map(function(rs, i){ return <li key={i}>{rs}</li> })}
                </ul>
              </div>
            )
          })}
          <div style={{ fontSize: 11, color: T.textTertiary, marginTop: 4 }}>
            A guess, not a match \u2014 nothing moves until you press Merge. Search below if none of these is right.
          </div>
        </div>
      )}

      <div style={{ fontSize: 11, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 10 }}>
        {suggestions && suggestions.length > 0 ? "\u2026or find someone else" : "Already in PeerChair as\u2026"}
      </div>
      <input value={query} onChange={e => { setQuery(e.target.value); setSelected(null) }}
        placeholder="Search by name or email…"
        autoFocus
        style={{ fontSize: 13, padding: "8px 12px", borderRadius: 6, border: "1px solid " + T.border, width: "100%", fontFamily: "inherit", boxSizing: "border-box" }} />
      {results.length > 0 && !selected && (
        <div style={{ marginTop: 6, border: "1px solid " + T.border, borderRadius: 6, maxHeight: 240, overflow: "auto" }}>
          {results.map(function(r){
            return (
              <div key={r.id} onClick={function(){ setSelected(r); setQuery(r.full_name) }}
                style={{ padding: "8px 12px", fontSize: 13, cursor: "pointer", borderBottom: "1px solid " + T.borderSoft }}>
                <div style={{ fontWeight: 500 }}>{r.full_name}</div>
                <div style={{ fontSize: 11, color: T.textTertiary }}>{[r.email || "(no email)", r.company, (r.roles || []).join(", ") || "(no role)"].filter(Boolean).join(" · ")}</div>
              </div>
            )
          })}
        </div>
      )}
      {selected && (
        <div style={{ marginTop: 10, padding: 10, background: "rgba(16,185,129,0.08)", borderRadius: 6, fontSize: 12, color: T.textPrimary, lineHeight: 1.55 }}>
          &rarr; Merges into <strong>{selected.full_name}</strong> ({selected.email || "no email on file"}) and puts this message on their timeline.
          <br />
          &rarr; Saves <strong>{item.from_address}</strong> as one of their addresses, so mail from it matches automatically from now on \u2014 and sweeps up every other message already sitting here from that address.
        </div>
      )}
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button onClick={submit} disabled={!selected || busy} style={btnStyle(selected ? "#3b82f6" : "#9ca3af", "white")}>
          {busy ? "Merging…" : "Merge"}
        </button>
        <button onClick={onCancel} style={btnStyle("transparent", T.textSecondary)}>Cancel</button>
      </div>
    </div>
  )
}

function guessOrgName(fromName, fromAddress) {
  // "ProVisors" from provisors@provisors.com; prefer a display name that isn't
  // just the address back at you.
  const domain = (fromAddress || "").split("@")[1] || ""
  const root = domain.split(".").slice(-2, -1)[0] || ""
  if (fromName && !/@/.test(fromName) && fromName.length > 2) return fromName
  if (!root) return ""
  return root[0].toUpperCase() + root.slice(1)
}

function OrgPanel({ item, onCancel, onDone }) {
  const [name, setName] = useState(guessOrgName(item.from_name, item.from_address))
  const [scope, setScope] = useState("address")
  const [busy, setBusy] = useState(false)
  const domain = (item.from_address || "").split("@")[1] || ""

  async function submit() {
    if (!name.trim()) { alert("Give the organization a name."); return }
    setBusy(true)
    try {
      const r = await fetch(`/api/inbox/unmatched/${item.id}/action`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "file_as_organization", organization_name: name, scope })
      })
      const j = await r.json()
      if (!r.ok) { alert(j.error || ("Failed: " + r.status)); return }
      alert(`${j.organization} saved as an organization.\n\nRule: ${j.rule}\n${j.filed} message${j.filed === 1 ? "" : "s"} filed out of your queue.\n\nNo person record was created.`)
      await onDone()
    } finally { setBusy(false) }
  }

  return (
    <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid " + T.borderSoft }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: T.textTertiary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8 }}>
        File as an organization
      </div>
      <div style={{ fontSize: 12, color: T.textSecondary, marginBottom: 12, lineHeight: 1.5 }}>
        For entities that mail you rather than people \u2014 ProVisors, ACG, an association or chapter.
        Creates the organization and a routing rule so their mail files itself from now on.
        <strong> Nothing is added to your people file.</strong>
      </div>

      <div style={{ marginBottom: 12, maxWidth: 380 }}>
        <Field label="Organization name" value={name} onChange={setName} />
      </div>

      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 11, color: T.textTertiary, marginBottom: 6 }}>What should the rule cover?</div>
        {[
          { key: "address", label: "Just " + (item.from_address || ""), hint: "Safest. Other addresses at this domain still reach you." },
          { key: "domain",  label: "Everything from @" + domain,        hint: "Wider. Refused if any real person sends from this domain." },
        ].map(function(o){
          const on = scope === o.key
          return (
            <label key={o.key} style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "7px 0", cursor: "pointer" }}>
              <input type="radio" name={"scope-" + item.id} checked={on} onChange={function(){ setScope(o.key) }} style={{ marginTop: 3 }} />
              <span>
                <span style={{ fontSize: 13, color: T.textPrimary }}>{o.label}</span>
                <span style={{ display: "block", fontSize: 11, color: T.textTertiary }}>{o.hint}</span>
              </span>
            </label>
          )
        })}
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={submit} disabled={busy} style={btnStyle("#1d4ed8", "white")}>
          {busy ? "Filing\u2026" : "Save organization + file their mail"}
        </button>
        <button onClick={onCancel} style={btnStyle("transparent", T.textSecondary)}>Cancel</button>
      </div>
    </div>
  )
}

function Field({ label, value, onChange }) {
  return (
    <div>
      <div style={{ fontSize: 11, color: T.textTertiary, marginBottom: 4 }}>{label}</div>
      <input value={value} onChange={e => onChange(e.target.value)}
        style={{ fontSize: 13, padding: "6px 10px", borderRadius: 6, border: "1px solid " + T.border, width: "100%", boxSizing: "border-box", fontFamily: "inherit" }} />
    </div>
  )
}

function confChip(c) {
  if (c === "high")     return { background: "rgba(16,185,129,0.14)", color: "#047857" }
  if (c === "likely")   return { background: "rgba(59,130,246,0.12)", color: "#1d4ed8" }
  if (c === "possible") return { background: "#fef3c7", color: "#92400e" }
  return { background: "#f1f5f9", color: "#64748b" }
}

function dispChip(d) {
  if (d === "ignore") return { background: "#f1f5f9", color: "#64748b" }
  if (d === "queue")  return { background: "#fef3c7", color: "#92400e" }
  return { background: "rgba(59,130,246,0.1)", color: "#1d4ed8" }   // 'file'
}

function btnStyle(bg, fg, border) {
  return {
    fontSize: 12, padding: "6px 12px", borderRadius: 6,
    border: border ? "1px solid " + border : "none",
    background: bg, color: fg, cursor: "pointer", fontFamily: "inherit", fontWeight: 500, whiteSpace: "nowrap"
  }
}
