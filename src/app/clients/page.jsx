"use client"
import { useEffect, useState } from "react"
import Link from "next/link"
import { T } from "@/lib/pipelineTheme"
import PersonBadges from "@/components/PersonBadges"

export default function ClientsPage() {
  const [people, setPeople] = useState(null)
  const [error, setError] = useState(null)

  useEffect(function(){
    fetch("/api/clients", { cache: "no-store" }).then(r => r.json()).then(function(d){
      if (d.error) setError(d.error); else setPeople(d.people)
    }).catch(e => setError(e.message || String(e)))
  }, [])

  return (
    <main style={{ padding: "26px 32px 64px", maxWidth: 1080 }}>
      <h1 style={{ fontSize: 26, fontWeight: 600, letterSpacing: -0.4, margin: 0 }}>Clients{people ? " (" + people.length + ")" : ""}</h1>
      <p style={{ color: T.textSecondary, fontSize: 13, marginTop: 6, marginBottom: 22 }}>
        People you work for directly, or are trying to, through Stalliant or Lawrence Strategic Partners. To add someone, open their profile, press Edit and check Client.
      </p>
      {error && <div style={{ color: T.danger }}>⚠ {error}</div>}
      {!error && !people && <div style={{ color: T.textTertiary }}>Loading…</div>}
      {people && (
        <div style={{ background: T.cardBg, border: "1px solid " + T.border, borderRadius: 12, overflow: "hidden" }}>
          {people.length === 0 && <div style={{ padding: 24, color: T.textTertiary, fontSize: 13 }}>No clients yet.</div>}
          {people.map(function(p, i){
            return (
              <div key={p.id} style={{ padding: "12px 16px", borderTop: i ? "1px solid " + T.borderSoft : "none", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <Link href={"/people/" + p.id} style={{ fontSize: 14, fontWeight: 500, color: T.textPrimary, textDecoration: "none" }}>{p.full_name || "(no name)"}</Link>
                  <div style={{ fontSize: 12, color: T.textTertiary }}>{[p.title, p.company].filter(Boolean).join(" · ") || "—"}</div>
                </div>
                <PersonBadges person={p} />
              </div>
            )
          })}
        </div>
      )}
    </main>
  )
}
