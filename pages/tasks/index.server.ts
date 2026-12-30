import { defineHandler, type InferProps } from "void"
import { access } from "../../lib/access.ts"
import { today } from "../../lib/pages.ts"
import { findTask, myTasks, taskDetail } from "../../lib/tasks.ts"

export type Props = InferProps<typeof loader>

/** The caller's open tasks in every project; ?task= opens one in the side panel. */
export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { task: ["list", "read"] })
  const open = c.req.query("task")
  const [tasks, task] = await Promise.all([myTasks(m), open ? findTask(m, open) : undefined])
  return { today: today(c), tasks, task: task ? await taskDetail(m, task) : null, canUpdate: access.can(m.role, { task: ["update"] }) }
})
