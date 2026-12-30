// Tasks, subtasks and comments, for the JSON API and the pages alike.
// Every function takes the checked caller (access.requireRole).
import type * as z from "zod"
import { type SQL, and, asc, db, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "void/db"
import { comments, projects, sections as sectionsTable, tags, taskFieldValues, taskFollowers, taskTags, tasks } from "../db/schema.ts"
import { access } from "./access.ts"
import { listAttachments, withFiles } from "./attachments.ts"
import { accessError, errorCodes, notFound } from "./errors.ts"
import { nextRepeat } from "../src/dates.ts"
import { mentioned } from "../src/mentions.ts"
import { checkValues, listFields, setValues, typed, valuesOf, withOption } from "./fields.ts"
import { addFollowers, listFollowers } from "./followers.ts"
import { notify } from "./inbox.ts"
import { listPeople, personExists } from "./people.ts"
import { getProject, listSections } from "./projects.ts"
import type { Caller } from "./roles.ts"
import type { TaskCreate, TaskList, TaskMove, TaskUpdate } from "./schemas.ts"
import { listTags, setTags, tagsOf } from "./tags.ts"
import { hasOptions, type Color, type Priority } from "./values.ts"

export type Task = typeof tasks.$inferSelect
type Field = Awaited<ReturnType<typeof listFields>>[number]

const invalid = (error: string) => accessError(422, error, "INVALID_REFERENCE")
const titleLike = (q: string | undefined) => (q ? sql`${tasks.title} LIKE ${`%${q.replace(/[\\%_]/g, "\\$&")}%`} ESCAPE '\\'` : undefined)

/** Newest first, keyset paginated: `nextCursor` is the last row's (createdAt, id), so no OFFSET scans. */
export const listTasks = async (m: Caller, query: z.output<typeof TaskList>) => {
  const [at, id] = query.cursor?.split("_") ?? []
  const after = at && id ? new Date(Number(at)) : undefined
  const rows = await db
    .select()
    .from(tasks)
    .where(
      and(
        query.projectId ? eq(tasks.projectId, query.projectId) : sql`${tasks.projectId} NOT IN (SELECT id FROM projects WHERE template = 1)`,
        query.assignee ? eq(tasks.assigneeId, query.assignee === "me" ? m.userId : query.assignee) : undefined,
        query.done === "true" ? isNotNull(tasks.completedAt) : query.done === "false" ? isNull(tasks.completedAt) : undefined,
        titleLike(query.q),
        after && id ? or(lt(tasks.createdAt, after), and(eq(tasks.createdAt, after), lt(tasks.id, id))) : undefined,
      ),
    )
    .orderBy(desc(tasks.createdAt), desc(tasks.id))
    .limit(query.limit + 1)
  const items = rows.slice(0, query.limit)
  const last = items.at(-1)
  return { items, nextCursor: rows.length > query.limit && last ? `${last.createdAt.getTime()}_${last.id}` : null }
}

export const findTask = async (_m: Caller, id: string): Promise<Task | undefined> => (await db.select().from(tasks).where(eq(tasks.id, id)).limit(1))[0]

export const getTask = async (m: Caller, id: string) => {
  const row = await findTask(m, id)
  if (!row) throw notFound("No such task")
  return row
}

// What a row or card shows. The outer table is spelled out in the
// subqueries: Drizzle drops it from columns in a single-table select.
const summary = {
  id: tasks.id,
  title: tasks.title,
  sectionId: tasks.sectionId,
  dueOn: tasks.dueOn,
  priority: tasks.priority,
  repeat: tasks.repeat,
  assigneeId: tasks.assigneeId,
  movedAt: sql<number>`coalesce(tasks.moved_at, tasks.created_at)`,
  tags: sql<string>`(SELECT json_group_array(g.name) FROM task_tags k JOIN tags g ON g.id = k.tag_id WHERE k.task_id = tasks.id)`,
  /** The values of the fields shown on cards, as [field id, value]. */
  values: sql<string>`(SELECT json_group_array(json_array(v.field_id, v.value)) FROM task_field_values v JOIN custom_fields c ON c.id = v.field_id WHERE v.task_id = tasks.id AND c.on_card = 1)`,
  done: sql<number>`tasks.completed_at IS NOT NULL`,
  assignee: sql<string | null>`coalesce((SELECT name FROM user u WHERE u.id = tasks.assignee_id), tasks.assignee_name)`,
  subtasks: sql<number>`(SELECT count(*) FROM tasks s WHERE s.parent_id = tasks.id)`,
  subtasksDone: sql<number>`(SELECT count(*) FROM tasks s WHERE s.parent_id = tasks.id AND s.completed_at IS NOT NULL)`,
  comments: sql<number>`(SELECT count(*) FROM comments k WHERE k.task_id = tasks.id)`,
  files: sql<number>`(SELECT count(*) FROM attachments a WHERE a.task_id = tasks.id)`,
}
/** A field's value on a row or card; `text` is an option's name, or the value itself. */
export interface Chip {
  field: string
  kind: Field["kind"]
  text: string
  color: Color | null
}
const chipsOf = (fields: Field[], values: [string, string][]) =>
  fields.flatMap((f): Chip[] => {
    const own = values.filter(([id]) => id === f.id).map(([, value]) => value)
    if (!hasOptions(f.kind)) return own.map((text) => ({ field: f.name, kind: f.kind, text, color: null }))
    return f.options.filter((o) => own.includes(o.id)).map((o) => ({ field: f.name, kind: f.kind, text: o.name, color: o.color }))
  })

const summaries = async (where: SQL | undefined, fields: Field[]) =>
  (await db.select(summary).from(tasks).where(where).orderBy(asc(tasks.position), asc(tasks.id))).map(({ values, ...t }) => ({
    ...t,
    done: Boolean(t.done),
    tags: (JSON.parse(t.tags) as string[]).sort((a, b) => a.localeCompare(b)),
    chips: chipsOf(fields, JSON.parse(values) as [string, string][]),
  }))
export type TaskSummary = Awaited<ReturnType<typeof summaries>>[number]

/** On a kanban board finished tasks stay in view this long. */
const KANBAN_DONE_DAYS = 14

/**
 * A project's sections, each with its tasks in order. `open` counts all its
 * open tasks, also those a filter hides, for a column's limit. `recentDone`
 * (kanban) adds what was finished lately in the columns that finish tasks.
 */
export const projectBoard = async (m: Caller, projectId: string, filter: { q?: string; assignee?: string; tag?: string; field?: string; done?: boolean; recentDone?: boolean } = {}) => {
  const fields = await listFields(m, projectId)
  const [fieldId, optionId] = filter.field?.split(":") ?? []
  const recent = new Date(Date.now() - KANBAN_DONE_DAYS * 86_400_000)
  const [sections, counts, rows] = await Promise.all([
    listSections(m, projectId),
    db.select({ id: tasks.sectionId, open: sql<number>`count(*)` }).from(tasks).where(and(eq(tasks.projectId, projectId), isNull(tasks.parentId), isNull(tasks.completedAt))).groupBy(tasks.sectionId),
    summaries(
      and(
        eq(tasks.projectId, projectId),
        isNull(tasks.parentId),
        filter.done
          ? undefined
          : filter.recentDone
            ? or(isNull(tasks.completedAt), and(gte(tasks.completedAt, recent), inArray(tasks.sectionId, db.select({ id: sectionsTable.id }).from(sectionsTable).where(and(eq(sectionsTable.projectId, projectId), eq(sectionsTable.isDone, true))))))
            : isNull(tasks.completedAt),
        filter.tag ? inArray(tasks.id, db.select({ id: taskTags.taskId }).from(taskTags).innerJoin(tags, eq(tags.id, taskTags.tagId)).where(eq(tags.name, filter.tag))) : undefined,
        fieldId && optionId ? inArray(tasks.id, withOption(fieldId, optionId)) : undefined,
        filter.assignee === "none" ? isNull(tasks.assigneeId) : filter.assignee ? eq(tasks.assigneeId, filter.assignee === "me" ? m.userId : filter.assignee) : undefined,
        titleLike(filter.q),
      ),
      fields,
    ),
  ])
  return sections.map((s) => ({ id: s.id, name: s.name, wipLimit: s.wipLimit, isDone: s.isDone, open: counts.find((k) => k.id === s.id)?.open ?? 0, tasks: rows.filter((t) => t.sectionId === s.id) }))
}

/** For the assistant: across projects, subtasks too, the soonest due first. Archived projects only when asked for by id. */
export const searchTasks = async (
  m: Caller,
  q: { text?: string; projectId?: string; assignee?: string; status: "open" | "done" | "any"; dueFrom?: string; dueTo?: string; tag?: string; option?: { fieldId: string; optionId: string }; priority?: Priority; limit: number },
) => {
  const like = `%${(q.text ?? "").replace(/[\\%_]/g, "\\$&")}%`
  const rows = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      projectId: tasks.projectId,
      project: projects.name,
      section: sectionsTable.name,
      parentId: tasks.parentId,
      assignee: summary.assignee,
      priority: tasks.priority,
      startOn: tasks.startOn,
      dueOn: tasks.dueOn,
      done: summary.done,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(sectionsTable, eq(sectionsTable.id, tasks.sectionId))
    .where(
      and(
        q.projectId ? eq(tasks.projectId, q.projectId) : and(isNull(projects.archivedAt), eq(projects.template, false)),
        q.text ? sql`(${tasks.title} LIKE ${like} ESCAPE '\\' OR ${tasks.notes} LIKE ${like} ESCAPE '\\')` : undefined,
        q.assignee === "none" ? isNull(tasks.assigneeId) : q.assignee ? eq(tasks.assigneeId, q.assignee === "me" ? m.userId : q.assignee) : undefined,
        q.status === "open" ? isNull(tasks.completedAt) : q.status === "done" ? isNotNull(tasks.completedAt) : undefined,
        q.dueFrom ? gte(tasks.dueOn, q.dueFrom) : undefined,
        q.dueTo ? lte(tasks.dueOn, q.dueTo) : undefined,
        q.tag ? inArray(tasks.id, db.select({ id: taskTags.taskId }).from(taskTags).innerJoin(tags, eq(tags.id, taskTags.tagId)).where(sql`${tags.name} = ${q.tag} COLLATE NOCASE`)) : undefined,
        q.option ? inArray(tasks.id, withOption(q.option.fieldId, q.option.optionId)) : undefined,
        q.priority ? eq(tasks.priority, q.priority) : undefined,
      ),
    )
    .orderBy(sql`${tasks.dueOn} IS NULL`, asc(tasks.dueOn), asc(tasks.createdAt))
    .limit(q.limit + 1)
  return { tasks: rows.slice(0, q.limit).map((t) => ({ ...t, done: Boolean(t.done) })), more: rows.length > q.limit }
}

/** The caller's open tasks in projects that aren't archived, the soonest due first. */
export const myTasks = async (m: Caller) => {
  const rows = await db
    .select({ id: tasks.id, title: tasks.title, dueOn: tasks.dueOn, priority: tasks.priority, project: projects.name, color: projects.color })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(eq(tasks.assigneeId, m.userId), isNull(tasks.completedAt), isNull(projects.archivedAt), eq(projects.template, false)))
    .orderBy(sql`${tasks.dueOn} IS NULL`, asc(tasks.dueOn), asc(tasks.createdAt))
  return rows
}

/** Everything the task panel shows (src/components/TaskDetail.tsx). */
export const taskDetail = async (m: Caller, task: Task) => {
  const fields = await listFields(m, task.projectId)
  const [project, sections, people, subtasks, talk, parent, ownTags, allTags, values, files, followers] = await Promise.all([
    getProject(m, task.projectId),
    listSections(m, task.projectId),
    listPeople(),
    summaries(eq(tasks.parentId, task.id), fields),
    db.select().from(comments).where(eq(comments.taskId, task.id)).orderBy(asc(comments.createdAt), asc(comments.id)),
    task.parentId ? findTask(m, task.parentId) : undefined,
    tagsOf(task.id),
    listTags(),
    valuesOf(task.id),
    listAttachments(m, task.id),
    listFollowers(task.id),
  ])
  const names = new Map(people.map((p) => [p.id, p.name]))
  return {
    // The ids are for the actions' URLs and the selects; the page never shows them.
    id: task.id,
    title: task.title,
    notes: task.notes,
    done: Boolean(task.completedAt),
    completedAt: task.completedAt?.getTime() ?? null,
    priority: task.priority,
    startOn: task.startOn,
    dueOn: task.dueOn,
    repeat: task.repeat,
    tags: ownTags,
    allTags,
    fields: fields.map(({ id, name, kind, options }) => ({ id, name, kind, options, value: typed(kind, values.get(id)) })),
    sectionId: task.sectionId,
    assigneeId: task.assigneeId && names.has(task.assigneeId) ? task.assigneeId : null,
    /** An imported assignee without an account here. */
    importedAssignee: task.assigneeId ? null : task.assigneeName,
    author: names.get(task.userId) ?? null,
    createdAt: task.createdAt.getTime(),
    project: { id: project.id, name: project.name, color: project.color },
    parent: parent ? { id: parent.id, title: parent.title } : null,
    sections: sections.map(({ id, name }) => ({ id, name })),
    people,
    subtasks,
    files,
    followers: followers.map((p) => p.name),
    following: followers.some((p) => p.id === m.userId),
    comments: talk.map((k) => ({
      id: k.id,
      author: (k.userId && names.get(k.userId)) || k.authorName,
      body: k.body,
      createdAt: k.createdAt.getTime(),
      deletable: canDeleteComment(m, k),
    })),
    can: { update: access.can(m.role, { task: ["update"] }), delete: canDelete(m, task) },
  }
}
export type TaskDetail = Awaited<ReturnType<typeof taskDetail>>

const checkAssignee = async (id: string | null | undefined) => {
  if (id && !(await personExists(id))) throw invalid("No such assignee")
}

const endOf = async (where: SQL) => {
  const [row] = await db.select({ position: sql<number | null>`max(position)` }).from(tasks).where(where)
  return (row?.position ?? -1) + 1
}

/** Someone it was given to follows it from then on. In a template it isn't their work yet. */
const give = async (m: Caller, projectId: string, taskId: string, assigneeId: string | null | undefined) => {
  if (!assigneeId || (await getProject(m, projectId)).template) return
  await addFollowers(taskId, [assigneeId])
  await notify(m, "assigned", taskId, [assigneeId])
}

/** Tells whoever the text mentions and `before` didn't. */
const tellMentioned = async (m: Caller, taskId: string, text: string, before = "", except?: string | null) => {
  if (!text.includes("@")) return
  const people = await listPeople()
  const old = new Set(mentioned(before, people))
  const fresh = mentioned(text, people).filter((id) => !old.has(id))
  await addFollowers(taskId, fresh)
  await notify(m, "mentioned", taskId, fresh.filter((id) => id !== except))
}

/** The task is the caller's, whatever the input says, and goes to the end of its section or parent. */
export const createTask = async (m: Caller, { projectId, sectionId, parentId, tags: names, fields, ...body }: z.output<typeof TaskCreate>) => {
  const project = await getProject(m, projectId)
  await checkAssignee(body.assigneeId)
  const values = await checkValues(m, projectId, fields)
  let place: Pick<Task, "sectionId" | "parentId" | "position"> & { completedAt?: Date }
  if (parentId) {
    const parent = await findTask(m, parentId)
    if (parent?.projectId !== projectId) throw invalid("No such parent task in this project")
    place = { parentId, sectionId: null, position: await endOf(eq(tasks.parentId, parentId)) }
  } else {
    const sections = await listSections(m, projectId)
    const section = sectionId ? sections.find((s) => s.id === sectionId) : sections[0]
    if (!section) throw invalid("No such section in this project")
    place = { parentId: null, sectionId: section.id, position: await endOf(eq(tasks.sectionId, section.id)), ...(project.kanban && section.isDone ? { completedAt: new Date() } : {}) }
  }
  const [row] = await db.insert(tasks).values({ ...body, ...place, projectId, userId: m.userId }).returning()
  if (names?.length) await setTags(row!.id, names)
  await setValues(row!.id, values)
  await addFollowers(row!.id, [m.userId])
  await give(m, projectId, row!.id, row!.assigneeId)
  // Another app's text is not the caller's: a customer's mail mentions nobody.
  await tellMentioned(m, row!.id, row!.notes, "", row!.assigneeId)
  return row!
}

/** The next one of a repeating task that was just finished, with its open subtasks, tags, fields and followers. */
const repeatTask = async (task: Task, sectionId: string | null) => {
  const dueOn = task.dueOn && nextRepeat(task.dueOn, task.repeat, new Date().toISOString().slice(0, 10))
  if (!dueOn) return
  const id = crypto.randomUUID()
  const shift = Date.parse(dueOn) - Date.parse(task.dueOn!)
  const startOn = task.startOn && new Date(Date.parse(task.startOn) + shift).toISOString().slice(0, 10)
  const [subtasks, own, values, followers] = await Promise.all([
    db.select().from(tasks).where(eq(tasks.parentId, task.id)).orderBy(asc(tasks.position)),
    db.select().from(taskTags).where(eq(taskTags.taskId, task.id)),
    db.select().from(taskFieldValues).where(eq(taskFieldValues.taskId, task.id)),
    db.select().from(taskFollowers).where(eq(taskFollowers.taskId, task.id)),
  ])
  const position = await endOf(sectionId ? eq(tasks.sectionId, sectionId) : eq(tasks.parentId, task.parentId!))
  const { userId, projectId, assigneeId, assigneeName, assigneeEmail, title, notes, priority, repeat, parentId } = task
  await db.batch([
    db.insert(tasks).values({ id, userId, projectId, assigneeId, assigneeName, assigneeEmail, title, notes, priority, repeat, parentId, sectionId, startOn, dueOn, position }),
    // The finished one stays as it is, also when it is reopened and finished again.
    db.update(tasks).set({ repeat: "none" }).where(eq(tasks.id, task.id)),
    ...subtasks.map((s, i) => db.insert(tasks).values({ userId: s.userId, projectId, parentId: id, assigneeId: s.assigneeId, assigneeName: s.assigneeName, assigneeEmail: s.assigneeEmail, title: s.title, notes: s.notes, priority: s.priority, position: i })),
    ...own.map((k) => db.insert(taskTags).values({ taskId: id, tagId: k.tagId })),
    ...values.map((v) => db.insert(taskFieldValues).values({ ...v, taskId: id })),
    ...followers.map((f) => db.insert(taskFollowers).values({ ...f, taskId: id })),
  ])
}

/** On a kanban board, where a task goes when it is finished or reopened; null to stay. */
const kanbanPlace = async (m: Caller, task: Task, done: boolean) => {
  if (task.parentId || !(await getProject(m, task.projectId)).kanban) return null
  const all = await listSections(m, task.projectId)
  if (all.find((s) => s.id === task.sectionId)?.isDone === done) return null
  const to = all.find((s) => s.isDone === done)
  return to ? { sectionId: to.id, position: await endOf(eq(tasks.sectionId, to.id)), movedAt: new Date() } : null
}

/** Where the next one of a repeating task starts: its own section, or the first open one on a kanban board. */
const repeatSection = async (m: Caller, task: Task) => {
  const all = task.sectionId && (await getProject(m, task.projectId)).kanban ? await listSections(m, task.projectId) : []
  return all.find((s) => s.id === task.sectionId)?.isDone ? (all.find((s) => !s.isDone)?.id ?? task.sectionId) : task.sectionId
}

export const updateTask = async (m: Caller, id: string, { done, tags: names, fields, ...body }: z.output<typeof TaskUpdate>) => {
  const task = await getTask(m, id)
  await checkAssignee(body.assigneeId)
  const values = await checkValues(m, task.projectId, fields)
  const changed = done !== undefined && done !== Boolean(task.completedAt)
  const place = changed ? await kanbanPlace(m, task, done) : null
  const [row] = await db
    .update(tasks)
    .set({
      ...body,
      ...place,
      // Choosing someone (or no one) replaces an imported name.
      ...(body.assigneeId === undefined ? {} : { assigneeName: null, assigneeEmail: null }),
      ...(changed ? { completedAt: done ? new Date() : null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(tasks.id, id))
    .returning()
  if (names) await setTags(id, names)
  await setValues(id, values)
  const given = body.assigneeId !== task.assigneeId ? body.assigneeId : null
  await give(m, task.projectId, id, given)
  if (body.notes !== undefined && body.notes !== task.notes) await tellMentioned(m, id, body.notes, task.notes, given)
  if (changed && done) await repeatTask({ ...row!, sectionId: task.sectionId }, await repeatSection(m, task))
  return row!
}

/** To a section of the same project, before `beforeId` or at the end. On a kanban board the column may finish or reopen it. */
export const moveTask = async (m: Caller, id: string, { sectionId, beforeId, ...lane }: z.output<typeof TaskMove>) => {
  const task = await getTask(m, id)
  if (task.parentId) throw invalid("A subtask has no section")
  const [project, all] = await Promise.all([getProject(m, task.projectId), listSections(m, task.projectId)])
  const to = all.find((s) => s.id === sectionId)
  if (!to) throw invalid("No such section in this project")
  if (beforeId === id) return
  await checkAssignee(lane.assigneeId)
  const siblings = (await db.select({ id: tasks.id, position: tasks.position }).from(tasks).where(eq(tasks.sectionId, sectionId)).orderBy(asc(tasks.position), asc(tasks.id))).filter((t) => t.id !== id)
  const at = beforeId ? siblings.findIndex((t) => t.id === beforeId) : siblings.length
  if (at < 0) throw invalid("No such task in this section")
  const before = siblings[at - 1]?.position
  const next = siblings[at]?.position
  const position = next === undefined ? (before ?? -1) + 1 : before === undefined ? next - 1 : (before + next) / 2

  const other = sectionId !== task.sectionId
  const finish = project.kanban && other && to.isDone && !task.completedAt
  const reopen = project.kanban && other && !to.isDone && Boolean(task.completedAt)
  const change = {
    ...laneChange(lane),
    ...(other ? { movedAt: new Date() } : {}),
    ...(finish ? { completedAt: new Date() } : reopen ? { completedAt: null } : {}),
    updatedAt: new Date(),
  }
  const place = (to: number) => db.update(tasks).set({ sectionId, position: to, ...change }).where(eq(tasks.id, id))
  if ((before === undefined || position > before) && (next === undefined || position < next)) await place(position)
  // No room left between the two (or equal positions): number the section again.
  else await db.batch([place(at), ...siblings.map((t, i) => db.update(tasks).set({ position: i < at ? i : i + 1 }).where(eq(tasks.id, t.id)))])

  if (lane.assigneeId && lane.assigneeId !== task.assigneeId) await give(m, task.projectId, id, lane.assigneeId)
  if (finish) await repeatTask({ ...task, ...laneChange(lane) }, await repeatSection(m, task))
}

const laneChange = ({ assigneeId, priority }: { assigneeId?: string | null; priority?: Priority }) => ({
  ...(assigneeId === undefined ? {} : { assigneeId, assigneeName: null, assigneeEmail: null }),
  ...(priority === undefined ? {} : { priority }),
})

/** Members may delete their own tasks; roles with task:delete (owner, admin) any. */
export const canDelete = (m: Caller, task: Pick<Task, "userId">) =>
  access.can(m.role, { task: ["delete"] }) || (task.userId === m.userId && access.can(m.role, { task: ["update"] }))

/** Its subtasks, comments and files go with it. */
export const deleteTask = async (m: Caller, id: string) => {
  const task = await getTask(m, id)
  if (!canDelete(m, task)) throw accessError(403, "Forbidden", errorCodes.forbidden)
  await withFiles({ taskId: id }, () => db.delete(tasks).where(eq(tasks.id, id)))
  return task
}

export const addComment = async (m: Caller, taskId: string, body: string) => {
  await getTask(m, taskId)
  const authorName = (await db.get<{ name: string } | undefined>(sql`SELECT name FROM user WHERE id = ${m.userId}`))?.name ?? ""
  const [row] = await db.insert(comments).values({ taskId, userId: m.userId, authorName, body }).returning()
  const people = await listPeople()
  const named = mentioned(body, people)
  const followers = (await listFollowers(taskId)).map((p) => p.id)
  await addFollowers(taskId, [m.userId, ...named])
  await notify(m, "mentioned", taskId, named, row!.id)
  await notify(m, "comment", taskId, followers.filter((id) => !named.includes(id)), row!.id)
  return row!
}

/** Your own comments; owners and admins any. */
const canDeleteComment = (m: Caller, comment: { userId: string | null }) =>
  access.can(m.role, { task: ["delete"] }) || (comment.userId === m.userId && access.can(m.role, { task: ["update"] }))

export const deleteComment = async (m: Caller, taskId: string, id: string) => {
  const [comment] = await db.select().from(comments).where(and(eq(comments.id, id), eq(comments.taskId, taskId))).limit(1)
  if (!comment) throw notFound("No such comment")
  if (!canDeleteComment(m, comment)) throw accessError(403, "Forbidden", errorCodes.forbidden)
  await db.delete(comments).where(eq(comments.id, id))
}
