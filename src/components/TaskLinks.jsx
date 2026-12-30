"use client"
import { useEffect, useState } from "react"
import { T } from "@/lib/pipelineTheme"

// Products Dalen found and likes, saved on one task. Add them one at a time.
// Saving a link starts no search; the talk button and the next search read the list.
export default function TaskLinks({ id, liked, onChanged }) {
  const [list, setList] = useState(liked || [])
  const [url, setUrl] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const fresh = JSON.stringify(liked || [])
  useEffect(function () { setList(JSON.parse(fresh)) }, [fresh])

  async function save(action, link) {
    setBusy(true)
    setError("")
    try {
      const r = await fetch("/api/agents/links", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, id, url: link }),
      })
      const d = await r.json()
      if (r.ok) { setList(d.liked); if (action === "add") setUrl(""); if (onChanged) onChanged() }
      else setError(d.error || "That didn't save. Try again.")
    } catch { setError("That didn't save. Try again.") }
    setBusy(false)
  }

  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ fontWeight: 600 }}>Links you like</div>
      {list.length ? (
        <ul style={{ listStyle: "none", margin: "6px 0 0", padding: 0 }}>
          {list.map(function (l) {
            const name = l.name || shortLink(l.url)
            return (
              <li key={l.url} style={{ display: "flex", gap: 12, alignItems: "baseline", padding: "5px 0" }}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  {/^https?:\/\//i.test(l.url) ? <a href={l.url} target="_blank" rel="noopener noreferrer" style={{ color: T.accent, textUnderlineOffset: 3 }}>{name}</a> : name}
                  {l.price_usd != null ? ", $" + Number(l.price_usd).toFixed(2) : ""}
                </span>
                <button type="button" disabled={busy} onClick={function () { save("remove", l.url) }} aria-label={"Remove " + name}
                  style={{ font: "inherit", color: T.textSecondary, background: "none", border: 0, padding: 0, cursor: "pointer", textDecoration: "underline" }}>Remove</button>
              </li>
            )
          })}
        </ul>
      ) : null}
      <form onSubmit={function (e) { e.preventDefault(); if (url.trim() && !busy) save("add", url) }} style={{ display: "flex", gap: 8, marginTop: 6 }}>
        <input value={url} onChange={function (e) { setUrl(e.target.value) }} aria-label="Link to a product you like" placeholder="Paste a product link"
          style={{ font: "inherit", flex: 1, minWidth: 0, padding: "8px 10px", border: "1px solid " + T.border, borderRadius: 6, color: T.textPrimary, background: T.cardBg }} />
        <button type="submit" disabled={busy || !url.trim()}
          style={{ font: "inherit", fontWeight: 600, padding: "8px 14px", borderRadius: 6, border: "1px solid " + T.border, background: T.cardBg, color: T.textPrimary, cursor: busy || !url.trim() ? "default" : "pointer", opacity: busy || !url.trim() ? 0.55 : 1 }}>Add link</button>
      </form>
      {error ? <div role="alert" style={{ marginTop: 6, color: T.danger }}>{error}</div> : null}
    </div>
  )
}

// "amazon.com: Huuger Standing Desk" from the address, until the real name is known.
function shortLink(u) {
  try {
    const x = new URL(u)
    const words = x.pathname.split("/").filter(function (s) { return s.includes("-") }).sort(function (a, b) { return b.length - a.length })[0]
    let text = words || ""
    try { text = decodeURIComponent(text) } catch {}
    return x.hostname.replace(/^www\./, "") + (text ? ": " + text.replace(/\.html?$/, "").replace(/-+/g, " ").slice(0, 80) : "")
  } catch { return u }
}
