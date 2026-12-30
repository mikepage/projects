// GET  /api/tasks  ?q=&projectId=&assignee=me&done=&limit=&cursor=   newest first, keyset paginated
// POST /api/tasks                                                     201 with the task
import { defineHandler } from "void"
import { access } from "../../../lib/access.ts"
import { TaskCreate, TaskList } from "../../../lib/schemas.ts"
import { createTask, listTasks } from "../../../lib/tasks.ts"

export const GET = defineHandler.withValidator({ query: TaskList })(async (c, { query }) => {
  return listTasks(await access.requireRole(c, { task: ["list"] }), query)
})

export const POST = defineHandler.withValidator({ body: TaskCreate })(async (c, { body }) => {
  return c.json(await createTask(await access.requireRole(c, { task: ["create"] }), body), 201)
})
