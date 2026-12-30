// Claude, for the assistant: through Cloudflare's AI Gateway on the Worker's
// `AI` binding, so there is no key of our own.
// What someone asks and what the assistant looks up goes to Cloudflare and
// Anthropic. The gateway doesn't log it (`collectLog`), and this model has
// zero data retention in Cloudflare's catalog; check that before changing it.
import { env as bindings } from "cloudflare:workers"
import { env } from "void/env"
import type { Ask, Reply } from "./assistant.ts"

const MODEL = "anthropic/claude-opus-5.5"
const GATEWAY = "default"
const TIMEOUT = 120_000

interface Binding {
  run(model: string, input: object, options: object): Promise<unknown>
}
const binding = () => (bindings as { AI?: Binding }).AI

/** Whether there is a model to ask; not in a plain `pnpm dev`. */
export const connected = () => Boolean(env.AI_API_URL || binding())

const send = async (input: object): Promise<unknown> => {
  if (env.AI_API_URL) return (await fetch(env.AI_API_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: MODEL, ...input }) })).json()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The model took too long")), TIMEOUT)
  })
  try {
    return await Promise.race([binding()!.run(MODEL, input, { gateway: { id: GATEWAY, collectLog: false } }), late])
  } finally {
    clearTimeout(timer)
  }
}

export const ask: Ask = async ({ system, tools, messages }) => {
  const cache = { cache_control: { type: "ephemeral" } }
  // Cached up to the end: the next step sends all of this again.
  const sent = messages.map((m, i) => (i === messages.length - 1 ? { ...m, content: m.content.map((b, k) => (k === m.content.length - 1 ? { ...b, ...cache } : b)) } : m))
  const answer = (await send({ max_tokens: 16_000, output_config: { effort: "medium" }, system: [{ type: "text", text: system, ...cache }], tools, messages: sent })) as { result?: unknown } | null
  const reply = (answer?.result ?? answer) as Partial<Reply> | null
  if (!Array.isArray(reply?.content) || typeof reply.stop_reason !== "string") throw new Error("Not an answer in the Messages format")
  return { content: reply.content, stop_reason: reply.stop_reason }
}
