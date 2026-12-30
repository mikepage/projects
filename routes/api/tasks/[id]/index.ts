// GET / PATCH / DELETE /api/tasks/:id: a missing task is a 404.
import { defineHandler } from "void"
import { access } from "../../../../lib/access.ts"
import { taskValues } from "../../../../lib/fields.ts"
import { IdParams, TaskUpdate } from "../../../../lib/schemas.ts"
import { deleteTask, getTask, updateTask } from "../../../../lib/tasks.ts"

export const GET = defineHandler.withValidator({ params: IdParams })(async (c, { params }) => {
  const m = await access.requireRole(c, { task: ["read"] })
  const task = await getTask(m, params.id)
  return { ...task, fields: await taskValues(m, task) }
})

export const PATCH = defineHandler.withValidator({ params: IdParams, body: TaskUpdate })(async (c, { params, body }) => {
  return updateTask(await access.requireRole(c, { task: ["update"] }), params.id, body)
})

// Members may delete their own tasks; roles with task:delete (owner, admin) any.
export const DELETE = defineHandler.withValidator({ params: IdParams })(async (c, { params }) => {
  await deleteTask(await access.requireRole(c, { task: ["read"] }), params.id)
  return null
})
