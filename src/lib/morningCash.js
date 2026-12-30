// The sums behind /cash (Morning cash report). Same rules as Dalen's original report in Claude.
// Input: one day's saved QuickBooks numbers, the settings (accounts, recurring payments) and what
// Dalen marked as seen. This repository is public: account numbers, payees and amounts live in the
// database (morning_cash_settings), never here.

const BOOKS = ["LBA", "Personal"]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

const num = (v) => Number(v || 0)
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0)
const clean = (n) => String(n).replace(/\s+-\s+\d+$/, "").replace(/®/g, "").replace(/\s+/g, " ").trim()
const mmdd = (iso) => iso.slice(5).replace("-", "/")

// Plain calendar dates, kept in UTC so the server's own time zone never shifts a day.
const parse = (iso) => new Date(iso + "T00:00:00Z")
const iso = (d) => d.toISOString().slice(0, 10)
const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d) }

export function buildReport(data, config, seen) {
  const today = data.date
  const checking = config.checking
  const accounts = data.accounts.map((a) => ({
    ...a, name: clean(a.name), balance: num(a.balance),
    bank: a.bank_balance == null ? null : num(a.bank_balance),
  }))

  const cash = accounts.filter((a) => checking[a.book].includes(a.id)).map((a) => ({
    id: a.id, book: a.book, account: (config.names && config.names[a.book + ":" + a.id]) || a.name,
    at_bank: a.bank == null ? a.balance : a.bank, in_books: a.balance,
  }))
  const byBook = (rows, keys) => Object.fromEntries([...BOOKS, "Combined"].map((b) => {
    const list = rows.filter((r) => b === "Combined" || r.book === b)
    return [b, Object.fromEntries(keys.map((k) => [k, sum(list, (r) => r[k])]))]
  }))
  const cashSum = byBook(cash, ["at_bank", "in_books"])

  const prev = Object.fromEntries(data.cards_prev.map((c) => [c.book + ":" + c.id, num(c.prev)]))
  const cards = accounts.filter((a) => a.type === "Credit Card").map((a) => {
    const owed = a.bank == null ? -a.balance : a.bank
    const p = prev[a.book + ":" + a.id] || 0
    return { id: a.id, book: a.book, card: a.name, owed, prev: p, change: owed - p }
  }).sort((x, y) => y.owed - x.owed)
  const cardSum = byBook(cards, ["owed", "prev", "change"])

  const flow = monthlyFlow(data.pl)
  const full = flow.filter((m) => !m.partial)
  const last3 = full.slice(-3), prev3 = full.slice(-6, -3)
  const avg = (list, k) => (list.length ? sum(list, (m) => m[k]) / list.length : null)
  const last = full[full.length - 1] || {}
  const lastPositive = [...full].reverse().find((m) => m.LBA > 0)
  const flowSum = {
    last_month: last.month || null, lba_last: last.LBA, hh_last: last.household,
    lba_avg3: avg(last3, "LBA"), lba_prev3: avg(prev3, "LBA"),
    hh_avg3: avg(last3, "household"), hh_prev3: avg(prev3, "household"),
    lba_last_positive: lastPositive ? lastPositive.month : null,
  }

  const days = sum(last3, (m) => m.days)
  const perDay = days ? -sum(last3, (m) => m.household) / days : null
  const cashTotal = cashSum.Combined.at_bank
  const burn = { cash_total: cashTotal, per_day: perDay, days_left: perDay > 0 ? Math.floor(cashTotal / perDay) : null }

  const items = feedItems(data, seen)
  const due = dueLists(data, config, items, cashSum, today)
  const plan = transferCheck(due, cash, config)

  const feeds = data.feeds.map((f) => ({
    book: f.book, account: clean(f.name), waiting: num(f.waiting), last_updated: f.last_updated,
    broken: !!f.needs_attention,
    reconnect_url: f.needs_attention && /^https:\/\//.test(f.reconnect_url || "") ? f.reconnect_url : null,
  }))

  return {
    date: today, cash, cashSum, cards, cardSum, flow, flowSum, burn, due, plan, feeds,
    activity: items.filter((r) => r.waiting || !r.seen), notes: config.notes,
  }
}

// Income minus spending, leaving out savings withdrawals and write-offs of dues paid earlier.
function monthlyFlow(pl) {
  return pl.LBA.months.map((month, i) => {
    const net = (b) => num(pl[b].net[i]) - num(pl[b].left_out_income[i]) + num(pl[b].left_out_expenses[i])
    const partial = month.includes(",")   // "Dec 1-29, 2026"
    const m = MONTHS.indexOf(month.slice(0, 3)), y = Number(month.slice(-4))
    const upTo = month.match(/(\d+),/)
    const days = partial && upTo ? Number(upTo[1]) : new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
    const LBA = net("LBA"), Personal = net("Personal")
    return { month, partial, days, LBA, Personal, household: LBA + Personal }
  })
}

function feedItems(data, seen) {
  const ids = new Set((seen && seen.ids) || [])
  const before = (seen && seen.seen_before) || ""
  const names = Object.fromEntries(data.feeds.map((f) => [f.book + ":" + f.id, clean(f.name)]))
  const oneMatch = (t) => t.action === "Match" && t.match && num(t.match_count) === 1
  return data.feed_items.map((t) => {
    const id = t.book + ":" + t.account_id + "-" + t.id
    const waiting = t.state === "Pending"
    const category = t.category ? t.category.split(":").pop() : ""
    let status, note
    if (!waiting) {
      status = t.mode === "Matched" ? "Matched" : t.rule ? "Posted by rule" : "Posted"
      note = status + (category ? " to " + category : "")
    } else if (oneMatch(t)) {
      status = "Matched, waiting to post"
      note = status + ". Matches the " + (t.match.type || "entry").toLowerCase() + " of " + t.match.amount + " already in the books on " + t.match.date
    } else {
      status = "Needs approval"
      note = status + ". " + (t.action === "Match" && t.match ? "Match to existing " + (t.match.type || "entry") + " of " + t.match.amount + " on " + t.match.date
        : t.category ? "Suggested: " + t.category : "No suggestion")
    }
    return {
      id, book: t.book, account_id: t.account_id, account: names[t.book + ":" + t.account_id] || "", date: t.date,
      what: t.payee || t.description || "", amount: num(t.amount), waiting, approve: status === "Needs approval", note,
      seen: ids.has(id) || (!waiting && !!before && t.date < before),
    }
  }).sort((a, b) => BOOKS.indexOf(a.book) - BOOKS.indexOf(b.book) || Number(b.approve) - Number(a.approve) || b.date.localeCompare(a.date))
}

// Each recurring payment is looked for in what already posted, within a week of its usual date.
// Found: paid, left off. Late payment out: still counted. Late deposit: not counted until it lands.
function dueLists(data, config, feed, cashSum, today) {
  const until = addDays(today, 14)
  const used = new Set()
  const reg = data.register.map(([book, id, type, date, amount, contact]) => ({ book, id, type, date, amount: num(amount), contact: (contact || "").toLowerCase() }))
  const fits = (r, x) => {
    const m = r.match || {}
    return x.book === r.book && (!m.type || x.type === m.type) && (!m.contact || x.contact.includes(m.contact.toLowerCase()))
      && (r.dir === "in") === (x.type === "Deposit")
      && x.amount >= (m.min != null ? m.min : r.amount * 0.5) && x.amount <= (m.max != null ? m.max : r.amount * 2)
  }
  const money = (v) => "$" + v.toFixed(2)
  const [ty, tm] = [parse(today).getUTCFullYear(), parse(today).getUTCMonth()]
  const items = []

  for (const r of config.recurring) {
    const history = reg.filter((x) => fits(r, x)).sort((a, b) => b.date.localeCompare(a.date))
    const usual = history.length ? history[0].amount : r.amount
    for (const k of [-1, 0, 1]) {
      const d = usualDate(r.day, ty, tm + k)
      if (d > until || d < addDays(today, -20)) continue
      const hit = history.find((x) => !used.has(x.book + x.id) && x.date >= addDays(d, -7) && x.date <= addDays(d, 7))
      if (hit) { used.add(hit.book + hit.id); continue }
      const late = d < today, incoming = r.dir === "in"
      if (late && incoming && d < addDays(today, -10)) continue
      items.push({
        id: r.id + "-" + d, book: r.book, date: late ? today : d, payee: r.payee, incoming, flex: !!r.flex, late,
        amount: incoming ? usual : -usual, counted: !r.flex && !(late && incoming),
        basis: r.flex ? "Timing is flexible"
          : late ? (incoming ? "Expected " + mmdd(d) + ", hasn’t arrived. Not counted until it lands" : "Was due " + mmdd(d) + ", hasn’t cleared yet")
          : history.length ? "Last paid " + mmdd(history[0].date) + ", " + (incoming ? "received " : "") + money(usual) : "Usual amount",
      })
    }
  }

  return Object.fromEntries(BOOKS.map((book) => {
    const rows = items.filter((r) => r.book === book)
    const open = feed.filter((f) => f.book === book && f.approve && config.checking[book].includes(f.account_id))
    if (open.length) {
      const amount = sum(open, (f) => f.amount)
      rows.push({
        id: book + "-notentered", book, date: today, payee: "At the bank, not in the register yet (" + open.length + ")",
        incoming: amount >= 0, flex: false, late: false, amount, counted: true,
        basis: open.map((f) => f.what + " " + (f.amount < 0 ? "−" : "+") + money(Math.abs(f.amount))).join(", "),
      })
    }
    rows.sort((a, b) => a.date.localeCompare(b.date) || Number(b.incoming) - Number(a.incoming))
    const start = cashSum[book].in_books
    let balance = start
    for (const r of rows) { if (r.counted) balance += r.amount; r.balance = r.counted ? balance : null }
    const counted = rows.filter((r) => r.counted)
    const inn = sum(counted.filter((r) => r.amount > 0), (r) => r.amount)
    const out = -sum(counted.filter((r) => r.amount < 0), (r) => r.amount)
    return [book, { start, end: balance, until, rows, in: inn, out, net: inn - out }]
  }))
}

function usualDate(day, y, m) {
  if (day === "4thWed") {
    const first = new Date(Date.UTC(y, m, 1)).getUTCDay()
    return iso(new Date(Date.UTC(y, m, 1 + ((3 - first + 7) % 7) + 21)))
  }
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return iso(new Date(Date.UTC(y, m, Math.min(Number(day), last))))
}

// Does LBA's main account cover its next 14 days with a cushion, or does personal need to send some?
function transferCheck(due, cash, config) {
  const out = (book, flex) => -sum(due[book].rows.filter((r) => !r.incoming && (flex ? r.flex : r.counted)), (r) => r.amount)
  const inBooks = (id) => sum(cash.filter((c) => c.book === "LBA" && c.id === id), (c) => c.in_books)
  const main = inBooks(config.main), spare = inBooks(config.spare)
  const bizOut = out("LBA"), flexOut = out("LBA", true)
  const split = (total) => {
    const need = Math.max(0, total + config.cushion - main)
    const fromSpare = Math.min(spare, need)
    return { fromSpare, fromPersonal: need - fromSpare > 0 ? Math.ceil((need - fromSpare) / 100) * 100 : 0 }
  }
  const now = split(bizOut)
  const first = due.LBA.rows.filter((r) => !r.incoming && r.counted)[0]
  return {
    biz_out: bizOut, flex_out: flexOut, main, from_spare: now.fromSpare, from_personal: now.fromPersonal,
    with_flex: split(bizOut + flexOut).fromPersonal, first_due: first ? first.date : null,
    personal_after: due.Personal.end - now.fromPersonal,
  }
}
