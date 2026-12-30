export const dynamic = "force-dynamic"
export const maxDuration = 60

import Anthropic from "@anthropic-ai/sdk"
import { serverClient } from "@/lib/supabaseServer"
import { TOPICS } from "@/lib/talkTopics"

// One turn of a spoken conversation (see src/components/TalkButton.jsx).
//
// POST { topic, talk, id, text, spoken, opening } -> { say, done, changed }
// POST { talk, end: true }                        -> {}
//
// The database function public.talk is the only way in to the private sections. It saves every
// word for the Librarian, refuses once the position's monthly AI limit is used up, and logs the cost.

const MODEL = "claude-sonnet-5-6"
const USD_PER_TOKEN = { input: 2 / 1e6, output: 10 / 1e6 }
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const LOST = "Sorry, I lost that. Say it again?"

async function db(action, p) {
  const { data, error } = await serverClient().rpc("talk", { p_action: action, p })
  if (error) throw new Error("talk " + action + ": " + error.message)
  return data || {}
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}))
  if (!UUID.test(body.talk || "")) return Response.json({ error: "talk required" }, { status: 400 })
  try {
    if (body.end) return Response.json(await db("end", { talk: body.talk }))

    const topic = Object.hasOwn(TOPICS, body.topic || "") ? TOPICS[body.topic] : null
    const text = (body.text || "").toString().trim()
    if (!topic || !UUID.test(body.id || "") || !text) return Response.json({ error: "topic, id and text required" }, { status: 400 })

    const heard = await db("hear", { talk: body.talk, id: body.id, text, spoken: !!body.spoken, opening: (body.opening || "").toString().slice(0, 300) })
    if (heard.error) return Response.json({ say: heard.error, done: true })

    const answer = await think(topic, heard)
    const saved = await db("say", { talk: body.talk, text: answer.say, model: answer.model, cost: answer.cost, input_tokens: answer.input, output_tokens: answer.output, ...answer.change })
    if (saved.error) return Response.json({ say: "I couldn't start the search. " + saved.error, done: false })
    return Response.json({ say: answer.say, done: answer.done, changed: !!answer.change.search })
  } catch (e) {
    console.error("talk_error", e.message || e)
    return Response.json({ error: "I couldn't answer just now." }, { status: 500 })
  }
}

async function think(topic, heard) {
  // The saved conversation is the only history. An opening line comes first, and the API needs
  // the first message to be Dalen's, so it goes into the instructions instead.
  const past = heard.messages.slice()
  const opening = past.length && !past[0].dalen ? past.shift().text : ""
  const client = new Anthropic({ timeout: 40000, maxRetries: 1 })
  const r = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 4000,
    output_config: { effort: "low" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: topic.system + (opening ? `\n\nYou opened with: "${opening}"` : "") + `\n\n<task>\n${JSON.stringify(heard.task)}\n</task>`,
    tools: topic.tools,
    tool_choice: { type: "auto", disable_parallel_tool_use: true },
    messages: past.map(m => ({ role: m.dalen ? "user" : "assistant", content: m.text })),
  })
  const u = r.usage || {}
  const input = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)
  const output = u.output_tokens || 0
  const out = { model: r.model, input, output, cost: Number((input * USD_PER_TOKEN.input + output * USD_PER_TOKEN.output).toFixed(6)), change: {}, done: false, say: LOST }

  const call = r.stop_reason === "tool_use" ? r.content.find(b => b.type === "tool_use") : null
  if (call) return { ...out, say: (call.input.say || "").trim() || "Okay.", done: true, change: topic.change(call) }
  if (r.stop_reason !== "end_turn") return out
  const said = r.content.filter(b => b.type === "text").map(b => b.text).join(" ").trim()
  return { ...out, say: said || LOST }
}
