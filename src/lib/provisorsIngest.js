import { serverClient } from "@/lib/supabaseServer"

// Shared ProVisors ingest logic — the SINGLE source of truth used by the public
// /api/provisors/ingest endpoint, the review-queue Approve action, and (later) the
// email cron + Chrome extension. Encodes the rules validated on the VDAM/MMAG rosters.
//
// Rules: dedupe email -> name+company; create-or-update; list supersedes title/company/
// phone/location; firmographics fill gaps only; provisors_member=true; NEVER sets roles;
// group links go only to groups that already exist (unknown groups skipped, never created).

async function findGroupId(sb, name, cache) {
  if (!name) return null
  const key = name.trim()
  if (key in cache) return cache[key]
  const { data } = await sb.from("provisors_groups").select("id").ilike("name", key).limit(1)
  cache[key] = (data && data.length) ? data[0].id : null
  return cache[key]
}

// Resolve an existing person by email, then name+company. Returns the row or null.
const FIRMO_SOURCE_KEY = "_sources"

export async function matchPerson(sb, { full_name, email, company, linkedin_url }) {
  // Delegates to the find_existing_person SQL matcher (single source of truth):
  // normalized URL slug -> email -> normalized name+company. Normalization strips
  // middle initials, punctuation, www/trailing-slash, and company suffixes.
  // This is what prevents the Claudia N Castro / Claudia Castro class of duplicate.
  const { data: pid, error } = await sb.rpc("find_existing_person", {
    p_linkedin_url: linkedin_url || null,
    p_email: email || null,
    p_full_name: full_name || null,
    p_company: company || null,
  })
  if (error || !pid) return null
  const { data } = await sb.from("people")
    .select("id, email, firmographics, headline, full_name, company, linkedin_url, is_owner")
    .eq("id", pid).maybeSingle()
  return data || null
}

export async function ingestProvisors(sb, { meetingGroup, source, people } = {}) {
  if (!Array.isArray(people)) throw new Error("people array required")
  const src = source || "photo_list"
  const groupCache = {}
  const created = [], updated = [], skipped = []

  for (const p of people) {
    const fullName = (p.full_name || "").trim()
    if (!fullName) { skipped.push({ reason: "no name", row: p }); continue }
    const email = (p.email || "").trim().toLowerCase()
    const company = (p.company || "").trim()
    const linkedin_url = (p.linkedin_url || "").trim()

    const existing = await matchPerson(sb, { full_name: fullName, email, company, linkedin_url })

    // A roster lists everyone in the room, which includes Dalen. Importing him
    // either duplicates him or overwrites his own record with roster data.
    // This check sits AFTER the live match on purpose: p._status/_match come
    // from a payload frozen at parse time, so a batch staged before he was
    // identified still carries "stranger". The live match is the truth.
    if (p._status === "self" || (p._match && p._match.is_owner) || (existing && existing.is_owner)) {
      skipped.push({ reason: "owner — never imported from a roster", row: { full_name: fullName } })
      continue
    }

    const fg = Object.assign({}, (existing && existing.firmographics) || {})
    // Gap-fill only, and stamp where it came from. A figure with no provenance
    // is indistinguishable from one someone told you — record the roster.
    const fgSrc = Object.assign({}, fg[FIRMO_SOURCE_KEY] || {})
    const stampedAt = new Date().toISOString()
    for (const [k, v] of [["industry", p.industry], ["website", p.website], ["address", p.address], ["zip", p.zip]]) {
      if ((fg[k] === undefined || fg[k] === null || fg[k] === "") && v) {
        fg[k] = v
        if (k === "industry" || k === "website") fgSrc[k] = { source: "provisors_roster", at: stampedAt }
      }
    }
    if (Object.keys(fgSrc).length) fg[FIRMO_SOURCE_KEY] = fgSrc

    let personId
    if (existing) {
      const patch = { provisors_member: true, firmographics: fg, updated_at: new Date().toISOString() }
      // The list wins, except for a value Dalen has already turned down for this person.
      const { data: kept, error: keptError } = await sb.rpc("contact_kept_values", { p_person: existing.id })
      if (keptError) console.error("provisors ingest, kept values:", keptError.message)
      const refused = (field, value) => (kept || []).some((k) => k.field === field && k.refused.trim().toLowerCase() === String(value).trim().toLowerCase())
      for (const [field, value] of [["title", p.title], ["company", company], ["phone", p.phone], ["location", p.location]]) {
        if (value && !refused(field, value)) patch[field] = value
      }
      if (email && !existing.email) patch.email = email
      if (linkedin_url && !existing.linkedin_url) patch.linkedin_url = linkedin_url
      if (p.headline && (!existing.headline || existing.headline === "")) patch.headline = p.headline
      const { error } = await sb.from("people").update(patch).eq("id", existing.id)
      if (error) { skipped.push({ reason: error.message, name: fullName }); continue }
      personId = existing.id
      // A list can carry a second address: keep it beside the one on file, unless it is someone else's.
      if (email && existing.email && email !== existing.email.toLowerCase()) {
        const { error: mailError } = await sb.from("person_emails").upsert({ person_id: personId, email, label: "alternate", is_primary: false, source: "provisors_list" }, { onConflict: "email", ignoreDuplicates: true })
        if (mailError) console.error("provisors ingest, second address:", mailError.message)
      }
      updated.push({ id: personId, name: fullName })
    } else {
      const ins = { full_name: fullName, provisors_member: true, firmographics: fg, source: src }
      if (p.title) ins.title = p.title
      if (company) ins.company = company
      if (email) ins.email = email
      if (linkedin_url) ins.linkedin_url = linkedin_url
      if (p.phone) ins.phone = p.phone
      if (p.location) ins.location = p.location
      if (p.headline) ins.headline = p.headline
      const { data: row, error } = await sb.from("people").insert(ins).select("id").single()
      if (error || !row) { skipped.push({ reason: error ? error.message : "insert failed", name: fullName }); continue }
      personId = row.id
      created.push({ id: personId, name: fullName })
    }

    const names = []
    if (meetingGroup) names.push(meetingGroup)
    for (const gn of (p.groups || [])) names.push(gn)
    for (const gn of names) {
      const gid = await findGroupId(sb, gn, groupCache)
      if (gid) {
        await sb.from("person_provisors_groups")
          .upsert({ person_id: personId, group_id: gid, source: src }, { onConflict: "person_id,group_id", ignoreDuplicates: true })
      }
    }
  }

  return { created, updated, skipped, created_count: created.length, updated_count: updated.length, skipped_count: skipped.length }
}
