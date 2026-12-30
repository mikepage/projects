// POST   /api/assistant  {text, taskId?} or {confirm, yes}: server-sent events, a `Progress` (src/assistant.ts) each
// DELETE /api/assistant  a new conversation
//
// Viewers may use it (middleware/02.viewers.ts lets them through): the tools
// they get only look.
import { defineHandler } from "void"
import { getSession } from "void/auth"
import { eventStream } from "void/sse"
import { access } from "../../lib/access.ts"
import { AssistantError, clearChat, converse } from "../../lib/assistant.ts"
import { accessError } from "../../lib/errors.ts"
import { ask, connected } from "../../lib/model.ts"
import { AssistantInput } from "../../lib/schemas.ts"
import { findTask } from "../../lib/tasks.ts"
import type { Progress } from "../../src/assistant.ts"
import { timeZoneOf, todayIn } from "../../src/dates.ts"

export const POST = defineHandler.withValidator({ body: AssistantInput })(async (c, { body }) => {
  const m = await access.requireRole(c, { task: ["list", "read"] })
  if (!connected()) throw accessError(503, "The assistant isn't connected here", "ASSISTANT_OFF")
  const task = "taskId" in body && body.taskId ? await findTask(m, body.taskId) : null
  const about = { today: todayIn(timeZoneOf(c.req.header("cookie"))), name: getSession()?.user.name ?? "", task }
  return eventStream(async (stream) => {
    // Whoever left the page still gets the answer when they come back.
    const tell = (p: Progress) => void stream.send({ data: JSON.stringify(p) }).catch(() => {})
    try {
      await converse(m, body, about, ask, tell)
    } catch (e) {
      if (!(e instanceof AssistantError)) console.error("assistant failed", e)
      tell({ error: e instanceof AssistantError ? e.message : "model" })
    }
  })
})

export const DELETE = defineHandler(async (c) => {
  await clearChat(await access.requireRole(c, { task: ["read"] }))
  return new Response(null, { status: 204 })
})
