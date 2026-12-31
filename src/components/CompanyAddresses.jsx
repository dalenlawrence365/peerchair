import { T } from "@/lib/pipelineTheme"

// A company's email addresses: what each is called, how much it sends, and what the inbox rules do with it.
const day = (s) => new Date(s).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric" })

function ruleText(r) {
  const what = r.place === "deleted" ? "Deleted" : "Archived"
  const only = r.subjects?.length ? ` when the subject has “${r.subjects.join("” or “")}”` : ""
  return `${what} by a rule${only}${r.label ? ": " + r.label : ""}`
}

export default function CompanyAddresses({ list }) {
  return list.map((a) => (
    <div key={a.address} style={{ padding: "10px 0", borderTop: "1px solid " + T.border, overflowWrap: "anywhere" }}>
      <div style={{ fontWeight: 600 }}>{a.address}</div>
      <div style={{ fontSize: 13, color: T.textSecondary }}>
        {a.name ? a.name + ". " : ""}{a.emails} {a.emails === 1 ? "email" : "emails"}{a.last ? ", last " + day(a.last) : ""}
      </div>
      {a.rules.map((r, i) => <div key={i} style={{ fontSize: 13, color: r.place === "deleted" ? "#b91c1c" : "#0f3d6e" }}>{ruleText(r)}</div>)}
    </div>
  ))
}
