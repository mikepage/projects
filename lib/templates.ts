// Templates: projects made to be copied. Saving a project as a template and
// starting one from a template are the same copy: its settings, sections,
// fields and tasks with their subtasks, tags and values, all open. Comments,
// files and links to other apps stay behind.
import type * as z from "zod"
import { asc, db, eq, inArray } from "void/db"
import { customFields, projects, sections, taskFieldValues, taskFollowers, taskTags, tasks } from "../db/schema.ts"
import { addDays } from "../src/dates.ts"
import { accessError } from "./errors.ts"
import { insert } from "./import.ts"
import { notify } from "./inbox.ts"
import { listPeople } from "./people.ts"
import { getProject } from "./projects.ts"
import type { Caller } from "./roles.ts"
import type { TemplateSave, TemplateUse } from "./schemas.ts"

type Task = typeof tasks.$inferSelect

const earliest = (all: Pick<Task, "startOn" | "dueOn">[]) => all.flatMap((t) => [t.startOn, t.dueOn]).filter((d) => d !== null).sort()[0] ?? null

/** A project's tasks to copy, parents first: not the finished rounds of a task that still repeats. */
const tasksOf = async (projectId: string) => {
  const all = await db.select().from(tasks).where(eq(tasks.projectId, projectId)).orderBy(asc(tasks.position), asc(tasks.id))
  const place = (t: Task) => JSON.stringify([t.parentId, t.title])
  const repeating = new Set(all.filter((t) => t.repeat !== "none" && !t.completedAt).map(place))
  const under = Map.groupBy(all.filter((t) => !(t.completedAt && repeating.has(place(t)))), (t) => t.parentId)
  const out = [...(under.get(null) ?? [])]
  for (const t of out) out.push(...(under.get(t.id) ?? []))
  return out
}

/** Whether its tasks have dates and people, for starting a project from it, and how many a copy has. */
export const templateFacts = async (_m: Caller, id: string) => {
  const all = await tasksOf(id)
  return { tasks: all.length, dates: earliest(all) !== null, assignees: all.some((t) => t.assigneeId) }
}

interface Copy {
  name: string
  template: boolean
  assignees: boolean
  /** Dates as they are, or moved so that the first is on this day, or none. */
  dates: "keep" | { from: string } | "none"
}

const copyProject = async (m: Caller, id: string, { name, template, assignees, dates }: Copy) => {
  const source = await getProject(m, id)
  const ofProject = inArray(taskTags.taskId, db.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, id)))
  const [cols, fields, all, tags, values, people] = await Promise.all([
    db.select().from(sections).where(eq(sections.projectId, id)).orderBy(asc(sections.position), asc(sections.id)),
    db.select().from(customFields).where(eq(customFields.projectId, id)),
    tasksOf(id),
    db.select().from(taskTags).where(ofProject),
    db.select().from(taskFieldValues).where(inArray(taskFieldValues.fieldId, db.select({ id: customFields.id }).from(customFields).where(eq(customFields.projectId, id)))),
    listPeople(),
  ])
  const now = Date.now()
  const projectId = crypto.randomUUID()
  const sectionIds = new Map(cols.map((s) => [s.id, crypto.randomUUID()]))
  const fieldIds = new Map(fields.map((f) => [f.id, crypto.randomUUID()]))
  const taskIds = new Map(all.map((t) => [t.id, crypto.randomUUID()]))
  const known = new Set(people.map((p) => p.id))

  const first = earliest(all)
  const shift = typeof dates === "object" && first ? (Date.parse(dates.from) - Date.parse(first)) / 86_400_000 : 0
  const moved = (day: string | null) => (day === null || dates === "none" ? null : addDays(day, shift))

  // On a kanban board an open task has no place in a column that finishes tasks.
  const open = source.kanban ? cols.find((s) => !s.isDone) : undefined
  const closed = new Set(open ? cols.filter((s) => s.isDone).map((s) => s.id) : [])
  let end = Math.max(-1, ...all.filter((t) => t.sectionId === open?.id).map((t) => t.position))

  const newTasks = all.map((t) => {
    const away = t.sectionId !== null && closed.has(t.sectionId)
    const assigneeId = assignees && t.assigneeId && known.has(t.assigneeId) ? t.assigneeId : null
    const dueOn = moved(t.dueOn)
    return {
      id: taskIds.get(t.id)!,
      project_id: projectId,
      section_id: t.sectionId && sectionIds.get(away ? open!.id : t.sectionId)!,
      parent_id: t.parentId && taskIds.get(t.parentId)!,
      user_id: m.userId,
      assignee_id: assigneeId,
      assignee_name: assignees ? t.assigneeName : null,
      assignee_email: assignees ? t.assigneeEmail : null,
      title: t.title,
      notes: t.notes,
      priority: t.priority,
      start_on: moved(t.startOn),
      due_on: dueOn,
      repeat: dueOn ? t.repeat : "none",
      position: away ? ++end : t.position,
      created_at: now,
      updated_at: now,
    }
  })
  const dateFields = new Set(fields.filter((f) => f.kind === "date").map((f) => f.id))
  const newValues = values.flatMap((v) => {
    const task = taskIds.get(v.taskId)
    const value = dateFields.has(v.fieldId) ? moved(v.value) : v.value
    return task && value !== null ? [{ task_id: task, field_id: fieldIds.get(v.fieldId)!, value }] : []
  })
  const followers = template ? [] : newTasks.flatMap((t) => [...new Set([m.userId, t.assignee_id])].filter(Boolean).map((user) => ({ task_id: t.id, user_id: user })))

  await db.batch([
    db.insert(projects).values({ id: projectId, userId: m.userId, name, template, description: source.description, color: source.color, teamId: source.teamId, kanban: source.kanban, swimlanes: source.swimlanes }),
    ...insert(sections, cols.map((s) => ({ id: sectionIds.get(s.id)!, project_id: projectId, name: s.name, wip_limit: s.wipLimit, is_done: Number(s.isDone), position: s.position }))),
    ...insert(customFields, fields.map((f) => ({ id: fieldIds.get(f.id)!, project_id: projectId, name: f.name, kind: f.kind, options: JSON.stringify(f.options), on_card: Number(f.onCard), position: f.position }))),
    ...insert(tasks, newTasks),
    ...insert(taskTags, tags.flatMap((k) => (taskIds.has(k.taskId) ? [{ task_id: taskIds.get(k.taskId)!, tag_id: k.tagId }] : []))),
    ...insert(taskFieldValues, newValues),
    ...insert(taskFollowers, followers),
  ])

  if (!template) {
    // Each person hears once, not once per task.
    const theirs = new Map<string, string>()
    for (const t of newTasks) if (t.assignee_id && !theirs.has(t.assignee_id)) theirs.set(t.assignee_id, t.id)
    for (const [user, task] of theirs) await notify(m, "project", task, [user])
  }
  return projectId
}

/** The project stays as it is. */
export const saveAsTemplate = (m: Caller, id: string, { name }: z.output<typeof TemplateSave>) => copyProject(m, id, { name, template: true, assignees: true, dates: "keep" })

export const useTemplate = async (m: Caller, id: string, { name, startOn, assignees }: z.output<typeof TemplateUse>) => {
  if (!(await getProject(m, id)).template) throw accessError(409, "This is not a template", "NOT_A_TEMPLATE")
  return copyProject(m, id, { name, template: false, assignees, dates: startOn ? { from: startOn } : "none" })
}
