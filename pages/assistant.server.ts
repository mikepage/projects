import { defineHandler, type InferProps } from "void"
import { access } from "../lib/access.ts"
import { readChat } from "../lib/assistant.ts"
import { connected } from "../lib/model.ts"
import { today } from "../lib/pages.ts"
import { findTask, taskDetail } from "../lib/tasks.ts"

export type Props = InferProps<typeof loader>

/** The caller's own conversation; ?task= opens a task beside it. Messages go to routes/api/assistant.ts. */
export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { task: ["list", "read"] })
  const open = c.req.query("task")
  const [chat, task] = await Promise.all([readChat(m), open ? findTask(m, open) : undefined])
  return { today: today(c), connected: connected(), canChange: access.can(m.role, { task: ["update"] }), ...chat, task: task ? await taskDetail(m, task) : null }
})
