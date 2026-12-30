import { defineHandler, type InferProps } from "void"
import { access } from "../../lib/access.ts"
import { seeOther } from "../../lib/pages.ts"
import { createProject, listProjects } from "../../lib/projects.ts"
import { ProjectNew } from "../../lib/schemas.ts"
import { teamNames } from "../../lib/teams.ts"
import { i18n } from "../../src/messages.ts"

export type Props = InferProps<typeof loader>

export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { project: ["list"] })
  const archived = c.req.query("archived") === "1"
  const template = !archived && c.req.query("templates") === "1"
  return { archived, template, items: await listProjects(m, { archived, template }), teams: await teamNames(), canCreate: access.can(m.role, { project: ["create"] }) }
})

export const actions = {
  create: defineHandler.withValidator({ body: ProjectNew })(async (c, { body }) => {
    const names = i18n.locale(c) === "nl" ? ["Te doen", "Bezig", "Klaar"] : undefined
    const project = await createProject(await access.requireRole(c, { project: ["create"] }), body, names)
    return seeOther(`/projects/${project.id}`)
  }),
}
