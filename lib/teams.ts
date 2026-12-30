// Teams: people and projects that belong together.
// Every function takes the checked caller (access.requireRole).
import type * as z from "zod"
import { db, eq, sql } from "void/db"
import { projects, teamMembers, teams } from "../db/schema.ts"
import { access } from "./access.ts"
import { accessError, errorCodes, notFound } from "./errors.ts"
import { listPeople } from "./people.ts"
import type { Caller } from "./roles.ts"
import type { TeamSave } from "./schemas.ts"

export const teamNames = () => db.select({ id: teams.id, name: teams.name }).from(teams).orderBy(sql`name COLLATE NOCASE`)

const canDelete = (m: Caller, team: { userId: string }) => access.can(m.role, { team: ["delete"] }) || (team.userId === m.userId && access.can(m.role, { team: ["update"] }))

/** Every team with its people and its projects that aren't archived. */
export const listTeams = async (m: Caller) => {
  const [all, members, people, work] = await Promise.all([
    db.select().from(teams).orderBy(sql`name COLLATE NOCASE`),
    db.select().from(teamMembers),
    listPeople(),
    db.select({ id: projects.id, name: projects.name, color: projects.color, teamId: projects.teamId }).from(projects).where(sql`archived_at IS NULL AND template = 0 AND team_id IS NOT NULL`).orderBy(sql`name COLLATE NOCASE`),
  ])
  return all.map((team) => {
    const ids = new Set(members.filter((k) => k.teamId === team.id).map((k) => k.userId))
    return {
      id: team.id,
      name: team.name,
      mine: ids.has(m.userId),
      members: people.filter((p) => ids.has(p.id)),
      projects: work.filter((p) => p.teamId === team.id).map(({ id, name, color }) => ({ id, name, color })),
      deletable: canDelete(m, team),
    }
  })
}

const getTeam = async (id: string) => {
  const [team] = await db.select().from(teams).where(eq(teams.id, id)).limit(1)
  if (!team) throw notFound("No such team")
  return team
}

export const checkTeam = async (id: string | null | undefined) => {
  if (id && !(await db.select({ id: teams.id }).from(teams).where(eq(teams.id, id)).limit(1)).length) throw accessError(422, "No such team", "INVALID_REFERENCE")
}

/** Members who are users here; anyone else is dropped. */
const memberRows = async (teamId: string, ids: string[]) => {
  const known = new Set((await listPeople()).map((p) => p.id))
  return [...new Set(ids)].filter((id) => known.has(id)).map((userId) => db.insert(teamMembers).values({ teamId, userId }))
}

export const createTeam = async (m: Caller, { name, members }: z.output<typeof TeamSave>) => {
  const id = crypto.randomUUID()
  await db.batch([db.insert(teams).values({ id, name, userId: m.userId }), ...(await memberRows(id, members))])
  return id
}

export const updateTeam = async (_m: Caller, id: string, { name, members }: z.output<typeof TeamSave>) => {
  await getTeam(id)
  await db.batch([db.update(teams).set({ name }).where(eq(teams.id, id)), db.delete(teamMembers).where(eq(teamMembers.teamId, id)), ...(await memberRows(id, members))])
}

/** Its projects stay, without a team. */
export const deleteTeam = async (m: Caller, id: string) => {
  if (!canDelete(m, await getTeam(id))) throw accessError(403, "Forbidden", errorCodes.forbidden)
  await db.batch([db.update(projects).set({ teamId: null }).where(eq(projects.teamId, id)), db.delete(teams).where(eq(teams.id, id))])
}
