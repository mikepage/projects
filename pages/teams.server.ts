import { defineHandler, type InferProps } from "void"
import { access } from "../lib/access.ts"
import { seeOther } from "../lib/pages.ts"
import { listPeople } from "../lib/people.ts"
import { IdBody, TeamSave, TeamUpdate } from "../lib/schemas.ts"
import { createTeam, deleteTeam, listTeams, updateTeam } from "../lib/teams.ts"

export type Props = InferProps<typeof loader>

export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { team: ["list", "read"] })
  return { teams: await listTeams(m), people: await listPeople(), me: m.userId, can: { create: access.can(m.role, { team: ["create"] }), update: access.can(m.role, { team: ["update"] }) } }
})

export const actions = {
  create: defineHandler.withValidator({ body: TeamSave })(async (c, { body }) => {
    await createTeam(await access.requireRole(c, { team: ["create"] }), body)
    return seeOther("/teams")
  }),

  update: defineHandler.withValidator({ body: TeamUpdate })(async (c, { body }) => {
    await updateTeam(await access.requireRole(c, { team: ["update"] }), body.id, body)
    return seeOther("/teams")
  }),

  // Members may delete a team they made; owners and admins any (lib/teams.ts).
  delete: defineHandler.withValidator({ body: IdBody })(async (c, { body }) => {
    await deleteTeam(await access.requireRole(c, { team: ["read"] }), body.id)
    return seeOther("/teams")
  }),
}
