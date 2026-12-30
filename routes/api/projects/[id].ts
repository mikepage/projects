// GET / PATCH / DELETE /api/projects/:id. GET has the sections with their tasks, finished ones too, and its own fields.
import { defineHandler } from "void"
import { access } from "../../../lib/access.ts"
import { listFields } from "../../../lib/fields.ts"
import { deleteProject, getProject, updateProject } from "../../../lib/projects.ts"
import { IdParams, ProjectUpdate } from "../../../lib/schemas.ts"
import { projectBoard } from "../../../lib/tasks.ts"

export const GET = defineHandler.withValidator({ params: IdParams })(async (c, { params }) => {
  const m = await access.requireRole(c, { project: ["read"], task: ["list"] })
  return { ...(await getProject(m, params.id)), fields: await listFields(m, params.id), sections: await projectBoard(m, params.id, { done: true }) }
})

export const PATCH = defineHandler.withValidator({ params: IdParams, body: ProjectUpdate })(async (c, { params, body }) => {
  return updateProject(await access.requireRole(c, { project: ["update"] }), params.id, body)
})

// Members may delete their own projects; roles with project:delete (owner, admin) any.
export const DELETE = defineHandler.withValidator({ params: IdParams })(async (c, { params }) => {
  await deleteProject(await access.requireRole(c, { project: ["read"] }), params.id)
  return null
})
