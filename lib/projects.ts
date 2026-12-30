// Projects and their sections, for the JSON API and the pages alike.
// Every function takes the checked caller (access.requireRole).
import type * as z from "zod"
import { and, asc, db, eq, isNotNull, isNull, sql } from "void/db"
import { projects, sections, tasks, teams } from "../db/schema.ts"
import { access } from "./access.ts"
import { withFiles } from "./attachments.ts"
import { accessError, errorCodes, notFound } from "./errors.ts"
import type { Caller } from "./roles.ts"
import { checkTeam } from "./teams.ts"
import type { ProjectCreate, ProjectUpdate, SectionUpdate } from "./schemas.ts"

export type Project = typeof projects.$inferSelect

export const DEFAULT_SECTIONS = ["To do", "Doing", "Done"]

export const listProjects = (_m: Caller, { archived = false, template = false } = {}) =>
  db
    .select({
      id: projects.id,
      name: projects.name,
      description: projects.description,
      color: projects.color,
      team: teams.name,
      total: sql<number>`(SELECT count(*) FROM tasks t WHERE t.project_id = projects.id AND t.parent_id IS NULL)`,
      done: sql<number>`(SELECT count(*) FROM tasks t WHERE t.project_id = projects.id AND t.parent_id IS NULL AND t.completed_at IS NOT NULL)`,
    })
    .from(projects)
    .leftJoin(teams, eq(teams.id, projects.teamId))
    .where(and(eq(projects.template, template), archived ? isNotNull(projects.archivedAt) : isNull(projects.archivedAt)))
    .orderBy(sql`projects.name COLLATE NOCASE`)

export const getProject = async (_m: Caller, id: string) => {
  const [row] = await db.select().from(projects).where(eq(projects.id, id)).limit(1)
  if (!row) throw notFound("No such project")
  return row
}

export const listSections = (_m: Caller, projectId: string) =>
  db.select({ id: sections.id, name: sections.name, position: sections.position, wipLimit: sections.wipLimit, isDone: sections.isDone }).from(sections).where(eq(sections.projectId, projectId)).orderBy(asc(sections.position), asc(sections.id))

/** The project is the caller's, and starts with sections to put tasks in. */
export const createProject = async (m: Caller, body: z.output<typeof ProjectCreate> & { template?: boolean }, names: string[] = DEFAULT_SECTIONS) => {
  await checkTeam(body.teamId)
  const id = crypto.randomUUID()
  const [rows] = await db.batch([
    db.insert(projects).values({ ...body, id, userId: m.userId }).returning(),
    db.insert(sections).values(names.map((name, position) => ({ projectId: id, name, position, isDone: Boolean(body.kanban) && position === names.length - 1 }))),
  ])
  return rows[0]!
}

export const updateProject = async (m: Caller, id: string, { archived, ...body }: z.output<typeof ProjectUpdate>) => {
  const project = await getProject(m, id)
  await checkTeam(body.teamId)
  if (body.kanban && !project.kanban) {
    // Turned on: the last column finishes tasks, until someone picks another.
    const all = await listSections(m, id)
    if (all.length > 1 && !all.some((s) => s.isDone)) await db.update(sections).set({ isDone: true }).where(eq(sections.id, all.at(-1)!.id))
  }
  const [row] = await db
    .update(projects)
    .set({ ...body, ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }), updatedAt: new Date() })
    .where(eq(projects.id, id))
    .returning()
  return row!
}

/** Members may delete their own projects; roles with project:delete (owner, admin) any. */
export const canDeleteProject = (m: Caller, project: Pick<Project, "userId">) =>
  access.can(m.role, { project: ["delete"] }) || (project.userId === m.userId && access.can(m.role, { project: ["update"] }))

export const deleteProject = async (m: Caller, id: string) => {
  if (!canDeleteProject(m, await getProject(m, id))) throw accessError(403, "Forbidden", errorCodes.forbidden)
  await withFiles({ projectId: id }, () => db.delete(projects).where(eq(projects.id, id)))
}

const sectionOf = async (m: Caller, projectId: string, id: string) => {
  const all = await listSections(m, projectId)
  const at = all.findIndex((s) => s.id === id)
  if (at < 0) throw notFound("No such section")
  return { all, at }
}

export const createSection = async (m: Caller, projectId: string, name: string) => {
  await getProject(m, projectId)
  const last = (await listSections(m, projectId)).at(-1)
  const [row] = await db.insert(sections).values({ projectId, name, position: (last?.position ?? -1) + 1 }).returning()
  return row!
}

export const updateSection = async (m: Caller, projectId: string, { id, ...body }: z.output<typeof SectionUpdate>) => {
  await sectionOf(m, projectId, id)
  await db.update(sections).set(body).where(eq(sections.id, id))
}

/** One place to the left (-1) or right (1); at the edge nothing changes. */
export const moveSection = async (m: Caller, projectId: string, id: string, by: -1 | 1) => {
  const { all, at } = await sectionOf(m, projectId, id)
  const other = all[at + by]
  if (!other) return
  await db.batch([
    db.update(sections).set({ position: other.position }).where(eq(sections.id, id)),
    db.update(sections).set({ position: all[at]!.position }).where(eq(sections.id, other.id)),
  ])
}

/** Its tasks go to the end of the section before it (or after, for the first). The last one stays. */
export const deleteSection = async (m: Caller, projectId: string, id: string) => {
  const { all, at } = await sectionOf(m, projectId, id)
  const to = all[at - 1] ?? all[at + 1]
  if (!to) throw accessError(409, "A project needs at least one section", "LAST_SECTION")
  const [max] = await db.select({ position: sql<number | null>`max(position)` }).from(tasks).where(eq(tasks.sectionId, to.id))
  const [min] = await db.select({ position: sql<number | null>`min(position)` }).from(tasks).where(eq(tasks.sectionId, id))
  const shift = (max?.position ?? -1) + 1 - (min?.position ?? 0)
  await db.batch([
    db.update(tasks).set({ sectionId: to.id, position: sql`position + ${shift}` }).where(eq(tasks.sectionId, id)),
    db.delete(sections).where(and(eq(sections.id, id), eq(sections.projectId, projectId))),
  ])
}
