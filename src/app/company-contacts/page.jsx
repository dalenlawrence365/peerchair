"use client"
import { useEffect, useMemo, useState } from "react"
import AppSidebar from "@/components/AppSidebar"
import CompanyAddresses from "@/components/CompanyAddresses"
import { REPORT_CSS } from "@/lib/reportStyles"
import { T } from "@/lib/pipelineTheme"

// Companies that email Dalen, with every address they use. People are contacts instead; see /contacts-check.
const CSS = `
.co-find { width: 100%; box-sizing: border-box; font: inherit; font-size: 16px; padding: 12px 14px; border: 1px solid ${T.border}; border-radius: 10px; background: ${T.cardBg}; color: inherit; margin: 0 0 16px; }
.co-head { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; margin-bottom: 8px; }
.co-head a { color: inherit; font-size: 17px; font-weight: 600; }
.co-head span { font-size: 13px; color: ${T.textSecondary}; white-space: nowrap; }
`

export default function CompanyContactsPage() {
  const [all, setAll] = useState(null)
  const [error, setError] = useState("")
  const [q, setQ] = useState("")

  useEffect(() => {
    setQ(new URLSearchParams(window.location.search).get("q") || "")
    fetch("/api/company-contacts", { cache: "no-store" })
      .then((res) => {
        if (res.status === 401) { window.location.href = "/?next=/company-contacts"; return }
        return res.json().then((d) => { if (res.ok) setAll(d.addresses); else setError(d.error) })
      })
      .catch(() => setError("The list didn’t load. Check your connection and refresh."))
  }, [])

  const { companies, loose, shown } = useMemo(() => {
    const t = q.trim().toLowerCase()
    const hit = (all || []).filter((a) => !t || [a.company, a.address, a.name].some((x) => (x || "").toLowerCase().includes(t)))
    const by = new Map()
    for (const a of hit) if (a.company_id) by.set(a.company_id, [...(by.get(a.company_id) || []), a])
    return { companies: [...by.values()], loose: hit.filter((a) => !a.company_id), shown: hit.length }
  }, [all, q])

  return (
    <div className="mc-shell">
      <style dangerouslySetInnerHTML={{ __html: REPORT_CSS + CSS }} />
      <div className="mc-side"><AppSidebar /></div>
      <main className="mc">
        <a className="mc-back" href="/m">‹ PeerChair</a>
        <h1>Company contacts</h1>
        <p className="mc-date">Companies that email you, and every address they use. New ones are added within a few minutes of their email arriving. People are in your contacts instead.</p>
        {error ? <p className="neg">{error}</p> : null}
        {!all ? (error ? null : <p className="mc-date">Loading…</p>) : <>
          <input className="co-find" type="search" aria-label="Search company contacts" placeholder="Search by company, address or sender" value={q} onChange={(e) => setQ(e.target.value)} />
          <p className="mc-sub mc-gap">{shown} {shown === 1 ? "address" : "addresses"}, {companies.length} {companies.length === 1 ? "company" : "companies"}</p>
          {companies.map((list) => (
            <section className="mc-card" key={list[0].company_id}>
              <div className="co-head">
                <a href={"/companies/" + list[0].company_id}>{list[0].company}</a>
                <span>{list.reduce((n, a) => n + a.emails, 0)} emails</span>
              </div>
              <CompanyAddresses list={list} />
            </section>
          ))}
          {loose.length ? <section className="mc-card">
            <h2>Not filed under a company</h2>
            <p className="mc-sub">Senders you ignored, bounced mail, and addresses that don’t say who they belong to.</p>
            <CompanyAddresses list={loose} />
          </section> : null}
          {!shown ? <p>Nothing matches “{q}”.</p> : null}
        </>}
      </main>
    </div>
  )
}
