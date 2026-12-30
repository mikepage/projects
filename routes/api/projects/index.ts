// GET  /api/projects   those not archived, by name
// POST /api/projects   201 with the project
import { defineHandler } from "void"
import { access } from "../../../lib/access.ts"
import { createProject, listProjects } from "../../../lib/projects.ts"
import { ProjectCreate } from "../../../lib/schemas.ts"

export const GET = defineHandler(async (c) => ({ items: await listProjects(await access.requireRole(c, { project: ["list"] })) }))

export const POST = defineHandler.withValidator({ body: ProjectCreate })(async (c, { body }) => {
  return c.json(await createProject(await access.requireRole(c, { project: ["create"] }), body), 201)
})
