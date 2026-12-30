"use client"
import { useCallback, useEffect, useRef, useState } from "react"
import { T } from "@/lib/pipelineTheme"

// The Three Things screen inside PeerChair: the same tasks, the same three focus slots and
// the same pool as the Three Things Mac app, with PeerChair people attached to tasks.
// Used by /todos and /m/todos. The Diary stays in the Three Things app only.

const CHECK = <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
const TRASH = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>

const ts = v => (v ? new Date(v).getTime() : 0)
const shortDate = v => new Date(v).toLocaleDateString(undefined, { month: "short", day: "numeric" })

async function api(body) {
  const r = await fetch("/api/three-things", body
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
    : { cache: "no-store" })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || "That didn't save. Try again.")
  return d
}

export default function ThreeThings({ personBase }) {
  const [tasks, setTasks] = useState(null)
  const [text, setText] = useState("")
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState("")
  const [error, setError] = useState(null)
  const [toast, setToast] = useState(null)      // { msg, undo }
  const [picking, setPicking] = useState(null)  // { task, link, name }
  const [showDone, setShowDone] = useState(false)

  const reload = useCallback(async () => {
    try { setTasks((await api()).tasks || []); setError(null) }
    catch (e) { setError(e.message) }
  }, [])

  useEffect(() => {
    reload()
    const onShow = () => { if (!document.hidden) reload() }
    document.addEventListener("visibilitychange", onShow)
    const timer = setInterval(onShow, 60000)
    return () => { document.removeEventListener("visibilitychange", onShow); clearInterval(timer) }
  }, [reload])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), toast.undo ? 8000 : 4000)
    return () => clearTimeout(timer)
  }, [toast])

  async function act(body, msg, undo) {
    try { await api(body); setToast(msg ? { msg, undo } : null) }
    catch (e) { setToast({ msg: e.message }) }
    await reload()
  }

  async function add() {
    if (!text.trim() || saving) return
    setSaving(true)
    try {
      const r = await api({ action: "capture", text })
      setText("")
      const bits = [r.ids.length > 1 ? `Added ${r.ids.length} tasks` : "Added to the pool"]
      if (r.linked.length) bits.push("Linked to " + r.linked.join(", "))
      if (r.unsure.length) bits.push("Pick which " + r.unsure.join(" and which "))
      setToast({ msg: bits.join(". ") + "." })
      await reload()
    } catch (e) { setToast({ msg: e.message + " Your words are still in the box." }) }
    finally { setSaving(false) }
  }

  const h = {
    personBase, picking, setPicking,
    edit: (t, title, details) => act({ action: "edit", id: t.id, title, details }),
    focus: t => act({ action: "focus", id: t.id }),
    pool: t => act({ action: "pool", id: t.id }),
    done: t => act({ action: "done", id: t.id }, "Done.", () => act({ action: "put_back", id: t.id, to: t.status })),
    remove: t => act({ action: "delete", id: t.id }, "Task deleted.", () => act({ action: "put_back", id: t.id, to: t.status })),
    link: (t, person, link) => { setPicking(null); return act({ action: "link", id: t.id, person_id: person.id, link_id: link || undefined }) },
    unlink: (t, p) => { setPicking(null); return act({ action: "unlink", id: t.id, link_id: p.link_id }, p.person_id ? `${p.name} removed.` : null,
      p.person_id ? () => act({ action: "link", id: t.id, person_id: p.person_id }) : undefined) },
  }

  const all = tasks || []
  const focus = all.filter(t => t.status === "focus").sort((a, b) => ts(a.focused_at) - ts(b.focused_at))
  const pool = all.filter(t => t.status === "pool").sort((a, b) => Number(b.sort_order) - Number(a.sort_order))
  const done = all.filter(t => t.status === "done").sort((a, b) => ts(b.completed_at) - ts(a.completed_at))
  const q = search.trim().toLowerCase()
  const shown = q ? pool.filter(t => [t.title, t.details, ...t.people.map(p => p.name)].join(" ").toLowerCase().includes(q)) : pool
  const room = focus.length < 3

  return (
    <div className="tt">
      <style>{CSS}</style>
      <h1>Three Things</h1>

      <div className="tt-card tt-add">
        <textarea value={text} onChange={e => setText(e.target.value)} rows={2} aria-label="New task"
          placeholder="What needs doing? Mention someone and they get linked."
          onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add() } }} />
        <button className="tt-primary" onClick={add} disabled={saving || !text.trim()}>{saving ? "Saving…" : "Add task"}</button>
      </div>

      {error && <div className="tt-error" role="alert">Couldn't load your tasks. {error} <button onClick={reload}>Try again</button></div>}

      <div className="tt-head"><h2>Focus</h2><span>{focus.length} of 3</span></div>
      {[0, 1, 2].map(i => focus[i]
        ? <div className="tt-card tt-slot" key={focus[i].id}>
            <span className="tt-n">{i + 1}</span>
            <Task t={focus[i]} h={h}><button className="tt-ghost" onClick={() => h.pool(focus[i])}>Back to pool</button></Task>
          </div>
        : <div className="tt-slot tt-empty" key={i}><span className="tt-n">{i + 1}</span>{tasks ? "Open slot. Pick something from the pool." : "Loading…"}</div>)}

      <div className="tt-head"><h2>Pool</h2><span>{pool.length ? pool.length + " waiting" : ""}</span></div>
      <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search tasks or people" aria-label="Search the pool" autoComplete="off" />
      <div className="tt-card tt-list">
        {!tasks && <div className="tt-note">Loading your tasks…</div>}
        {tasks && !shown.length && <div className="tt-note">{pool.length ? "Nothing in the pool matches that." : "The pool is empty."}</div>}
        {shown.map(t => <div className="tt-item" key={t.id}>
          <Task t={t} h={h}><button className="tt-ghost tt-go" disabled={!room} onClick={() => h.focus(t)}>{room ? "→ Focus" : "Focus is full"}</button></Task>
        </div>)}
      </div>

      <button className="tt-ghost tt-donehead" onClick={() => setShowDone(!showDone)} aria-expanded={showDone}>{showDone ? "▾" : "▸"} Completed · {done.length}</button>
      {showDone && done.slice(0, 200).map(t => <div className="tt-done" key={t.id}>
        <div><s>{t.title}</s><small>{[shortDate(t.completed_at), ...t.people.filter(p => p.person_id).map(p => p.name)].join(" · ")}</small></div>
        {t.email_url && <a className="tt-email" href={t.email_url} target="_blank" rel="noopener">Email</a>}
        <button className="tt-ghost" onClick={() => h.pool(t)}>Restore</button>
      </div>)}

      {toast && <div className="tt-toast" role="status"><span>{toast.msg}</span>
        {toast.undo && <button onClick={() => { const u = toast.undo; setToast(null); u() }}>Undo</button>}</div>}
    </div>
  )
}

function Task({ t, h, children }) {
  const [draft, setDraft] = useState(null)
  const picking = h.picking && h.picking.task === t.id ? h.picking : null

  if (draft) return (
    <div className="tt-body">
      <input type="text" value={draft.title} aria-label="Title" autoFocus onChange={e => setDraft({ ...draft, title: e.target.value })} />
      <textarea rows={3} value={draft.details} aria-label="Details" placeholder="Details" onChange={e => setDraft({ ...draft, details: e.target.value })} />
      <div className="tt-row">
        <button className="tt-primary" disabled={!draft.title.trim()} onClick={() => { h.edit(t, draft.title, draft.details); setDraft(null) }}>Save</button>
        <button className="tt-ghost" onClick={() => setDraft(null)}>Cancel</button>
      </div>
    </div>
  )

  return <>
    <button className="tt-check" aria-label={"Mark done: " + t.title} onClick={() => h.done(t)}>{CHECK}</button>
    <div className="tt-body">
      <button className="tt-title" title="Edit" onClick={() => setDraft({ title: t.title, details: t.details || "" })}>{t.title}</button>
      {t.details && <div className="tt-details">{t.details}</div>}
      {t.email_url && <a className="tt-email" href={t.email_url} target="_blank" rel="noopener">Open the email</a>}
      <div className="tt-row">
        {t.people.map(p => p.person_id
          ? <span className="tt-person" key={p.link_id}><a href={h.personBase + p.person_id} title={p.company || undefined}>{p.name}</a>
              <button aria-label={"Remove " + p.name} onClick={() => h.unlink(t, p)}>×</button></span>
          : <button className="tt-which" key={p.link_id} onClick={() => h.setPicking({ task: t.id, link: p, name: p.name })}>Which {p.name}?</button>)}
        <button className="tt-ghost" onClick={() => h.setPicking(picking ? null : { task: t.id, link: null, name: "" })}>+ Person</button>
        {children}
        <button className="tt-ghost tt-trash" aria-label={"Delete task: " + t.title} onClick={() => h.remove(t)}>{TRASH}</button>
      </div>
      {picking && <Picker key={picking.link ? picking.link.link_id : "new"} t={t} h={h} link={picking.link} start={picking.name} />}
    </div>
  </>
}

function Picker({ t, h, link, start }) {
  const [q, setQ] = useState(start)
  const [found, setFound] = useState(null)
  const latest = useRef(0)

  useEffect(() => {
    const term = q.trim(), mine = ++latest.current
    if (term.length < 2) { setFound(null); return }
    const timer = setTimeout(async () => {
      let people
      try {
        const r = await fetch("/api/three-things?q=" + encodeURIComponent(term), { cache: "no-store" })
        people = r.ok ? (await r.json()).people : "error"
      } catch { people = "error" }
      if (mine === latest.current) setFound(people)
    }, 220)
    return () => clearTimeout(timer)
  }, [q])

  const have = new Set(t.people.map(p => p.person_id))
  return (
    <div className="tt-picker">
      <input type="text" value={q} autoFocus onChange={e => setQ(e.target.value)} placeholder="Type a name or company" aria-label="Find a person" autoComplete="off" autoCorrect="off" />
      {found === "error" && <div className="tt-note">Couldn't search just now. Try again.</div>}
      {Array.isArray(found) && !found.length && <div className="tt-note">No one in PeerChair matches that.</div>}
      {Array.isArray(found) && found.map(p => <button className="tt-hit" key={p.id} disabled={have.has(p.id)} onClick={() => h.link(t, p, link && link.link_id)}>
        <b>{p.name}</b><small>{have.has(p.id) ? "Already on this task" : [p.title, p.company].filter(Boolean).join(" · ")}</small></button>)}
      <div className="tt-row">
        {link && <button className="tt-ghost" onClick={() => h.unlink(t, link)}>Not someone in PeerChair</button>}
        <button className="tt-ghost" onClick={() => h.setPicking(null)}>Cancel</button>
      </div>
    </div>
  )
}

const CSS = `
.tt { display: flex; flex-direction: column; gap: 10px; }
.tt * { box-sizing: border-box; }
.tt h1 { font-size: 24px; font-weight: 600; letter-spacing: -0.4px; margin: 0; }
.tt button { font: inherit; cursor: pointer; }
.tt button:disabled { opacity: .5; cursor: default; }
.tt button:focus-visible, .tt a:focus-visible { outline: 2px solid ${T.accent}; outline-offset: 2px; }
.tt input[type=text], .tt textarea { font: inherit; font-size: 16px; width: 100%; padding: 9px 11px; border: 1px solid ${T.border}; border-radius: 10px; background: ${T.cardBg}; color: ${T.textPrimary}; }
.tt textarea { resize: vertical; }
.tt-card { background: ${T.cardBg}; border: 1px solid ${T.border}; border-radius: 14px; }
.tt-add { padding: 10px; display: flex; flex-direction: column; gap: 8px; }
.tt-add textarea { border: 0; background: ${T.borderSoft}; }
.tt-primary { background: ${T.accent}; color: #fff; border: 0; border-radius: 10px; padding: 9px 16px; font-weight: 600; min-height: 40px; align-self: flex-end; }
.tt-head { display: flex; justify-content: space-between; align-items: baseline; margin-top: 12px; color: ${T.textSecondary}; font-size: 13px; }
.tt-head h2 { font-size: 15px; font-weight: 600; margin: 0; color: ${T.textPrimary}; }
.tt-slot { display: flex; gap: 10px; align-items: flex-start; padding: 13px 12px; }
.tt-slot .tt-title { font-size: 17px; font-weight: 600; }
.tt-n { font-size: 19px; font-weight: 600; width: 16px; flex: none; color: ${T.accent}; line-height: 28px; }
.tt-empty { border: 1.5px dashed ${T.border}; border-radius: 14px; color: ${T.textSecondary}; align-items: center; }
.tt-empty .tt-n { color: ${T.textTertiary}; }
.tt-item { display: flex; gap: 10px; align-items: flex-start; padding: 11px 12px; border-top: 1px solid ${T.border}; }
.tt-item:first-child { border-top: 0; }
.tt-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.tt-title { background: none; border: 0; padding: 2px 0; text-align: left; font-size: 15px !important; font-weight: 500; color: ${T.textPrimary}; overflow-wrap: anywhere; }
.tt-slot .tt-title { font-size: 17px !important; }
.tt-details { color: ${T.textSecondary}; font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
.tt-email { align-self: flex-start; color: ${T.accent}; font-size: 13px; font-weight: 600; padding: 4px 0; }
.tt-done .tt-email { align-self: center; margin-left: auto; }
.tt-check { flex: none; width: 28px; height: 28px; border-radius: 50%; border: 2px solid ${T.textTertiary}; background: none; padding: 0; display: grid; place-items: center; color: transparent; }
.tt-check:hover { border-color: ${T.success}; color: ${T.success}; }
.tt-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.tt-ghost { background: none; border: 0; border-radius: 8px; color: ${T.textSecondary}; font-size: 13px !important; padding: 6px 8px; min-height: 32px; }
.tt-ghost:hover:not(:disabled) { background: ${T.borderSoft}; color: ${T.textPrimary}; }
.tt-go { color: ${T.accent}; font-weight: 600; }
.tt-trash { margin-left: auto; display: grid; place-items: center; }
.tt-person { display: inline-flex; align-items: center; background: ${T.audienceBg}; border-radius: 999px; font-size: 13px; max-width: 100%; }
.tt-person a { color: ${T.audienceText}; text-decoration: none; padding: 5px 0 5px 11px; font-weight: 600; overflow-wrap: anywhere; }
.tt-person button { background: none; border: 0; color: ${T.audienceText}; padding: 5px 10px 5px 7px; font-size: 15px; line-height: 1; }
.tt-which { background: ${T.qualifiedBg}; color: ${T.qualifiedText}; border: 0; border-radius: 999px; font-size: 13px !important; font-weight: 600; padding: 5px 11px; }
.tt-picker { background: ${T.bg}; border: 1px solid ${T.border}; border-radius: 12px; padding: 8px; display: flex; flex-direction: column; gap: 4px; margin-top: 4px; }
.tt-hit { background: none; border: 0; border-radius: 8px; text-align: left; padding: 8px 10px; display: flex; flex-direction: column; min-height: 44px; justify-content: center; color: ${T.textPrimary}; }
.tt-hit:hover:not(:disabled) { background: ${T.audienceBg}; }
.tt-hit b { font-weight: 600; } .tt-hit small, .tt-done small { color: ${T.textSecondary}; font-size: 12.5px; }
.tt-note { padding: 12px; color: ${T.textSecondary}; font-size: 13px; text-align: center; }
.tt-donehead { align-self: flex-start; margin-top: 10px; font-weight: 600; }
.tt-done { display: flex; justify-content: space-between; gap: 10px; align-items: center; padding: 6px 2px; border-bottom: 1px solid ${T.border}; }
.tt-done > div { display: flex; flex-direction: column; min-width: 0; } .tt-done s { color: ${T.textSecondary}; overflow-wrap: anywhere; }
.tt-error { background: ${T.dangerBg}; color: ${T.danger}; border-radius: 10px; padding: 10px 12px; font-size: 13px; }
.tt-toast { position: fixed; left: 50%; transform: translateX(-50%); bottom: calc(84px + env(safe-area-inset-bottom, 0px)); z-index: 60; background: ${T.textPrimary}; color: #fff; border-radius: 12px; padding: 10px 14px; display: flex; gap: 12px; align-items: center; width: max-content; max-width: calc(100% - 28px); font-size: 14px; }
.tt-toast button { background: none; color: #fff; border: 1px solid rgba(255,255,255,.4); border-radius: 8px; padding: 5px 10px; }
`
