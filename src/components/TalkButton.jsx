"use client"
import { useCallback, useEffect, useRef, useState } from "react"
import { T } from "@/lib/pipelineTheme"

// A button that starts a spoken conversation about one item on the screen.
//   <TalkButton topic="purchasing" id={assignmentId} label="Talk about this" who="Purchasing Manager" opening="..." onChanged={reload} />
// It listens, waits for a real pause, answers out loud, and listens again until Dalen or the AI ends it.
// Listening and speaking use the browser's own voice features, which cost nothing. Only the thinking uses AI.
// Topics live in src/lib/talkTopics.js. Every conversation is saved (see /api/talk).

const PAUSE = 2800          // quiet this long means Dalen is done
const PAUSE_MID = 6000      // longer when the last word says more is coming
const IDLE = 60000          // stop the microphone after a minute of nothing
const MORE_COMING = /(?:\b(?:and|but|or|so|because|the|a|an|to|of|for|with|that|like|if|is|i|my|it's|um|uh|well|okay|actually|maybe|with a)|,)$/i

const STATUS = {
  listening: "Listening", thinking: "Thinking", speaking: "Speaking", paused: "Paused", error: "Something went wrong",
}

function bestVoice() {
  const all = window.speechSynthesis.getVoices().filter(function (v) { return /^en[-_]US/i.test(v.lang) })
  const score = function (v) {
    return (/premium/i.test(v.name) ? 8 : 0) + (/enhanced|natural|siri/i.test(v.name) ? 6 : 0) + (/^(ava|zoe|samantha|google us)/i.test(v.name) ? 3 : 0) + (v.default ? 1 : 0)
  }
  return all.sort(function (a, b) { return score(b) - score(a) })[0] || null
}

export default function TalkButton({ topic, id, label = "Talk", who = "Claude", opening = "What would you like to change?", onChanged }) {
  const [phase, setPhase] = useState("off")     // off, listening, thinking, speaking, paused, error, typing
  const [lines, setLines] = useState([])        // { me, text }
  const [heard, setHeard] = useState("")
  const [note, setNote] = useState("")
  const [typed, setTyped] = useState("")
  const live = useRef(null)                     // the conversation in progress; null when there is none
  const logRef = useRef(null)
  const changedRef = useRef(onChanged)
  changedRef.current = onChanged

  useEffect(function () {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [lines, heard, phase])

  const stopMic = useCallback(function (s) {
    clearTimeout(s.timer)
    const rec = s.rec
    s.rec = null
    if (rec) { rec.onresult = rec.onend = rec.onerror = null; try { rec.abort() } catch (e) {} }
  }, [])

  const end = useCallback(function () {
    const s = live.current
    if (!s) return
    live.current = null
    stopMic(s)
    clearTimeout(s.speakTimer)
    if (window.speechSynthesis) window.speechSynthesis.cancel()
    if (s.said) fetch("/api/talk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ talk: s.talk, end: true }), keepalive: true }).catch(function () {})
    setPhase("off"); setHeard("")
  }, [stopMic])

  // Leaving the page or closing the task ends the conversation and turns the microphone off.
  useEffect(function () {
    window.addEventListener("pagehide", end)
    return function () { window.removeEventListener("pagehide", end); end() }
  }, [end])

  function canListen() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition) }

  function listen(s) {
    if (live.current !== s) return
    if (s.typing) { setPhase("typing"); return }
    stopMic(s)
    setPhase("listening"); setHeard("")
    let before = "", now = ""
    const words = function () { return (before + " " + now).replace(/\s+/g, " ").trim() }
    const finish = function () {
      if (live.current !== s) return
      const text = words()
      stopMic(s)
      if (text) send(s, text, true)
      else setPhase("paused")
    }
    const wait = function () {
      clearTimeout(s.timer)
      const text = words()
      s.timer = setTimeout(finish, !text ? IDLE : MORE_COMING.test(text) ? PAUSE_MID : PAUSE)
    }
    s.finish = finish
    const open = function () {
      const rec = new (window.SpeechRecognition || window.webkitSpeechRecognition)()
      rec.continuous = true; rec.interimResults = true; rec.lang = "en-US"
      rec.onresult = function (e) {
        now = Array.from(e.results).map(function (r) { return r[0].transcript }).join(" ")
        setHeard(words()); wait()
      }
      rec.onerror = function (e) {
        if (e.error === "not-allowed" || e.error === "service-not-allowed" || e.error === "audio-capture") {
          stopMic(s); s.typing = true
          setNote("The microphone is blocked. Allow it for peerchair.com in your browser, then start again. You can type here for now.")
          setPhase("typing")
        } else if (e.error === "network") {
          stopMic(s); setNote("Your browser couldn't turn speech into words. Tap to try again."); setPhase("error")
        }
      }
      // Browsers stop listening by themselves now and then. Keep the words so far and carry on.
      rec.onend = function () {
        if (live.current !== s || s.rec !== rec) return
        before = words(); now = ""
        setTimeout(function () { if (live.current === s && s.rec === rec) open() }, 250)
      }
      s.rec = rec
      try { rec.start() } catch (e) { stopMic(s); setNote("The microphone didn't start. Tap to try again."); setPhase("error") }
    }
    open(); wait()
  }

  function speak(s, text, then) {
    const synth = window.speechSynthesis
    let done = false
    const next = function () { if (done) return; done = true; clearTimeout(s.speakTimer); s.skip = null; if (live.current === s) then() }
    if (!synth || s.typing) { next(); return }
    setPhase("speaking")
    synth.cancel()
    const u = new SpeechSynthesisUtterance(text)
    const v = bestVoice()
    if (v) u.voice = v
    u.lang = "en-US"
    u.onend = next; u.onerror = next
    s.utterance = u                                // keeps the browser from dropping it midway
    s.skip = function () { synth.cancel(); next() }
    s.speakTimer = setTimeout(next, 5000 + text.length * 110)   // in case the browser never says it finished
    synth.speak(u)
  }

  async function send(s, text, spoken) {
    setPhase("thinking"); setHeard(""); setNote("")
    setLines(function (l) { return l.concat({ me: true, text }) })
    const first = !s.said
    s.said = true
    try {
      const r = await fetch("/api/talk", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic, id, talk: s.talk, text, spoken, opening: first ? opening : "" }),
      })
      const d = await r.json().catch(function () { return {} })
      if (!r.ok || !d.say) throw new Error(d.error || "")
      if (d.changed && changedRef.current) changedRef.current()
      if (live.current !== s) return
      setLines(function (l) { return l.concat({ me: false, text: d.say }) })
      speak(s, d.say, function () { if (d.done) end(); else listen(s) })
    } catch (e) {
      if (live.current !== s) return
      setNote("I couldn't answer just now. Your words are above. Tap to try again."); setPhase("error")
    }
  }

  function start() {
    if (live.current) return
    const s = { talk: crypto.randomUUID(), said: false, typing: !canListen() }
    live.current = s
    setLines([{ me: false, text: opening }]); setTyped("")
    setNote(s.typing ? "This browser can't listen. Use Chrome or Safari to talk, or type here." : "")
    speak(s, opening, function () { listen(s) })
  }

  // The big button does the one thing that makes sense right now.
  function tap() {
    const s = live.current
    if (!s) return
    if (phase === "listening" && s.finish) s.finish()
    else if (phase === "speaking" && s.skip) s.skip()
    else if (phase === "paused" || phase === "error") { setNote(""); listen(s) }
  }

  const main = { font: "inherit", fontSize: 15, fontWeight: 600, borderRadius: 999, padding: "10px 20px", cursor: "pointer", border: "1px solid " + T.accent, background: T.accent, color: "#fff" }
  const plain = { ...main, background: T.cardBg, color: T.textPrimary, borderColor: T.border }

  if (phase === "off") return (
    <div>
      <button type="button" onClick={start} style={main}>{label}</button>
      {lines.length > 1 ? <p style={{ margin: "8px 0 0", color: T.textSecondary }}>{lines[lines.length - 1].text}</p> : null}
    </div>
  )

  const action = { listening: "I'm done talking", speaking: "Stop and let me talk", paused: "Keep talking", error: "Try again" }[phase]
  return (
    <div style={{ border: "1px solid " + T.accent, borderRadius: 10, padding: 14, background: T.cardBg }}>
      <div role="status" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, fontWeight: 600 }}>
        <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 999, background: phase === "listening" ? T.danger : phase === "speaking" ? T.accent : T.textTertiary }} />
        {phase === "typing" ? "Type instead" : STATUS[phase]}
      </div>
      <div ref={logRef} style={{ maxHeight: 220, overflowY: "auto", margin: "10px 0", display: "grid", gap: 8, fontSize: 14 }}>
        {lines.map(function (l, i) {
          return <div key={i}><span style={{ color: T.textSecondary }}>{l.me ? "You: " : who + ": "}</span>{l.text}</div>
        })}
        {heard ? <div><span style={{ color: T.textSecondary }}>You: </span>{heard}</div> : null}
      </div>
      {note ? <p role="alert" style={{ margin: "0 0 10px" }}>{note}</p> : null}
      {phase === "typing" ? (
        <form onSubmit={function (e) { e.preventDefault(); const t = typed.trim(); if (t && live.current) { setTyped(""); send(live.current, t, false) } }} style={{ marginBottom: 10 }}>
          <input value={typed} onChange={function (e) { setTyped(e.target.value) }} aria-label="Your message" style={{ font: "inherit", fontSize: 15, width: "100%", boxSizing: "border-box", padding: "9px 12px", borderRadius: 8, border: "1px solid " + T.border }} />
        </form>
      ) : null}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {action ? <button type="button" onClick={tap} style={main}>{action}</button> : null}
        <button type="button" onClick={end} style={plain}>End</button>
      </div>
    </div>
  )
}
