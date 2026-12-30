import { defineHandler, type InferProps } from "void"
import { access } from "../lib/access.ts"
import { listInbox, mailChoice, markRead, setMailChoice } from "../lib/inbox.ts"
import { back, today } from "../lib/pages.ts"
import { InboxMail, InboxRead } from "../lib/schemas.ts"
import { findTask, taskDetail } from "../lib/tasks.ts"

export type Props = InferProps<typeof loader>

/** The caller's own notifications; ?task= opens one beside them. */
export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { task: ["list", "read"] })
  const open = c.req.query("task")
  const [items, mail, task] = await Promise.all([listInbox(m), mailChoice(m), open ? findTask(m, open) : undefined])
  return { today: today(c), items, mail, task: task ? await taskDetail(m, task) : null }
})

export const actions = {
  /** What is on one task, or everything. Only ever the caller's own. */
  read: defineHandler.withValidator({ body: InboxRead })(async (c, { body }) => {
    await markRead(await access.requireRole(c, { task: ["read"] }), body.taskId)
    return back(c, "/inbox")
  }),

  /** What the caller gets by mail. */
  mail: defineHandler.withValidator({ body: InboxMail })(async (c, { body }) => {
    await setMailChoice(await access.requireRole(c, { task: ["read"] }), body.mail)
    return back(c, "/inbox")
  }),
}
