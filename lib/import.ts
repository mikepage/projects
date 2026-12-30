// Saves what lib/asana.ts read, all of it or nothing (one D1 batch).
//
// Importing a project again adds what is new and leaves what is here alone:
// rows are matched on their Asana id, so work done here isn't overwritten.
// A field that is new here gets its values on all tasks, also those already here.
// People are matched by email; without an account here their name is kept.
import { HTTPException } from "hono/http-exception"
import { and, asc, db, eq, gt, inArray, sql } from "void/db"
import { attachments, comments, customFields, projects, sections, tags, taskFieldValues, taskFollowers, taskTags, tasks } from "../db/schema.ts"
import { type AsanaOptions, type ImportedPerson, type ImportedProject, mapLimit, openAsanaFile } from "./asana.ts"
import { fileName, storeImported } from "./attachments.ts"
import type { ErrorBody } from "./errors.ts"
import { idsByEmail } from "./people.ts"
import { tagIds } from "./tags.ts"
import { hasOptions } from "./values.ts"
import type { Caller } from "./roles.ts"

export interface ImportResult {
  projectId: string
  name: string
  tasks: number
  comments: number
  /** Tasks that were here already. */
  skipped: number
  /** Assignees without an account here. */
  unmatched: string[]
}

/** Rows as JSON strings under D1's 2 MB per value: one bound value each, so a big project stays a few statements. */
const chunks = (rows: object[], max = 400_000) => {
  const out: string[] = []
  let part: string[] = []
  let size = 0
  for (const row of rows) {
    const json = JSON.stringify(row)
    if (part.length && size + json.length > max) {
      out.push(`[${part.join(",")}]`)
      part = []
      size = 0
    }
    part.push(json)
    size += json.length
  }
  if (part.length) out.push(`[${part.join(",")}]`)
  return out
}

/** A table's columns in the schema's order, which is Drizzle's for INSERT … SELECT. Void doesn't export getTableColumns. */
const columnNames = (table: object) => Object.values(table).flatMap((c) => (c && typeof c === "object" && "columnType" in c ? [(c as unknown as { name: string }).name] : []))

/** INSERT … SELECT from JSON rows keyed by column name; a column a row lacks is null. */
export const insert = (table: typeof sections | typeof tasks | typeof comments | typeof attachments | typeof tags | typeof taskTags | typeof customFields | typeof taskFieldValues | typeof taskFollowers, rows: object[]) =>
  chunks(rows).map((json) => {
    const values = columnNames(table).map((name) => sql.raw(`value->>'$.${name}'`))
    return db.insert(table).select(sql`SELECT ${sql.join(values, sql.raw(", "))} FROM json_each(${json})`)
  })

export const saveImport = async (m: Caller, source: ImportedProject): Promise<ImportResult> => {
  const now = Date.now()
  const existing = source.gid ? (await db.select().from(projects).where(eq(projects.asanaGid, source.gid)).limit(1))[0] : undefined
  const projectId = existing?.id ?? crypto.randomUUID()
  const users = await idsByEmail()
  const userId = (p: ImportedPerson | null) => (p?.email ? (users.get(p.email.toLowerCase()) ?? null) : null)

  // What an earlier import left here.
  const oldSections = existing ? await db.select().from(sections).where(eq(sections.projectId, projectId)) : []
  const oldTasks = existing ? await db.select({ id: tasks.id, gid: tasks.asanaGid, sectionId: tasks.sectionId, position: tasks.position }).from(tasks).where(eq(tasks.projectId, projectId)) : []
  const oldComments = existing
    ? await db.select({ gid: comments.asanaGid }).from(comments).innerJoin(tasks, eq(tasks.id, comments.taskId)).where(eq(tasks.projectId, projectId))
    : []

  const oldFiles = existing ? await db.select({ gid: attachments.asanaGid }).from(attachments).innerJoin(tasks, eq(tasks.id, attachments.taskId)).where(eq(tasks.projectId, projectId)) : []

  const oldFields = existing ? await db.select().from(customFields).where(eq(customFields.projectId, projectId)) : []
  let fieldEnd = Math.max(-1, ...oldFields.map((f) => f.position))
  const newFields: object[] = []
  const moreOptions: { id: string; options: (typeof oldFields)[number]["options"] }[] = []
  const fields = new Map<string, { id: string; fresh: boolean; takes: (value: string) => boolean }>()
  for (const f of source.fields) {
    const old = f.gid ? oldFields.find((o) => o.asanaGid === f.gid) : undefined
    // Made into another kind in Asana since: its values don't fit the one here.
    if (old && old.kind !== f.kind) continue
    const id = old?.id ?? crypto.randomUUID()
    const added = old ? f.options.filter((o) => !old.options.some((x) => x.id === o.id)) : f.options
    const options = [...(old?.options ?? []), ...added]
    if (!old) newFields.push({ id, project_id: projectId, name: f.name.trim().slice(0, 100) || "—", kind: f.kind, options: JSON.stringify(options), on_card: hasOptions(f.kind) ? 1 : 0, position: ++fieldEnd, asana_gid: f.gid })
    else if (added.length) moreOptions.push({ id, options })
    const ids = new Set(options.map((o) => o.id))
    fields.set(f.key, { id, fresh: !old, takes: (value) => !hasOptions(f.kind) || ids.has(value) })
  }
  const newValues: object[] = []

  let sectionEnd = Math.max(-1, ...oldSections.map((s) => s.position))
  const newSections: object[] = []
  const sectionIds = source.sections.map((s) => {
    const old = oldSections.find((o) => (s.gid && o.asanaGid === s.gid) || o.name === s.name)
    if (old) return old.id
    const id = crypto.randomUUID()
    newSections.push({ id, project_id: projectId, name: s.name.slice(0, 200), position: ++sectionEnd, asana_gid: s.gid, wip_limit: null, is_done: 0 })
    return id
  })

  const byGid = new Map(oldTasks.filter((t) => t.gid).map((t) => [t.gid!, t.id]))
  const ends = new Map<string, number>()
  for (const t of oldTasks) if (t.sectionId) ends.set(t.sectionId, Math.max(ends.get(t.sectionId) ?? -1, t.position))
  const seenComments = new Set(oldComments.map((k) => k.gid))
  const seenFiles = new Set(oldFiles.map((f) => f.gid))
  const newFiles: object[] = []
  const ids = new Map<string, string>()
  const unmatched = new Set<string>()
  const newTasks: object[] = []
  const newComments: object[] = []
  const knownTags = await tagIds()
  const newTags: object[] = []
  const newTaskTags: object[] = []
  const newFollowers: object[] = []
  let skipped = 0

  for (const t of source.tasks) {
    const old = t.gid ? byGid.get(t.gid) : undefined
    const id = old ?? crypto.randomUUID()
    ids.set(t.key, id)
    if (old) skipped++
    else {
      const parentId = (t.parent && ids.get(t.parent)) || null
      const sectionId = parentId ? null : sectionIds[t.section]!
      // Subtasks added by a later import go after those already here.
      const group = parentId ?? sectionId!
      const position = (ends.get(group) ?? (parentId && existing ? oldTasks.length : -1)) + 1
      ends.set(group, position)
      const assigneeId = userId(t.assignee)
      if (t.assignee && !assigneeId) unmatched.add(t.assignee.name)
      newTasks.push({
        id,
        project_id: projectId,
        section_id: sectionId,
        parent_id: parentId,
        user_id: m.userId,
        assignee_id: assigneeId,
        assignee_name: assigneeId ? null : (t.assignee?.name ?? null),
        assignee_email: assigneeId ? null : (t.assignee?.email?.toLowerCase() ?? null),
        title: t.title.trim() || "—",
        notes: t.notes,
        priority: "none",
        repeat: "none",
        start_on: t.startOn,
        due_on: t.dueOn,
        completed_at: t.completedAt,
        position,
        asana_gid: t.gid,
        created_at: t.createdAt ?? now,
        updated_at: now,
      })
      // Not whoever imports it: they would hear about every comment.
      const followers = new Set([t.assignee, ...t.followers, ...t.comments.map((k) => k.author)].map(userId))
      for (const user of followers) if (user) newFollowers.push({ task_id: id, user_id: user })
      for (const [key, name] of new Map(t.tags.map((n) => [n.toLowerCase(), n]))) {
        let tag = knownTags.get(key)
        if (!tag) {
          tag = crypto.randomUUID()
          knownTags.set(key, tag)
          newTags.push({ id: tag, name })
        }
        newTaskTags.push({ task_id: id, tag_id: tag })
      }
    }
    for (const [key, values] of t.fields) {
      const field = fields.get(key)
      if (!field || (old && !field.fresh)) continue
      for (const value of values) if (field.takes(value)) newValues.push({ task_id: id, field_id: field.id, value })
    }
    for (const f of t.files) {
      if (seenFiles.has(f.gid)) continue
      newFiles.push({ id: crypto.randomUUID(), task_id: id, name: fileName(f.name), type: "application/octet-stream", size: f.size, status: f.link ? "link" : "pending", url: f.url, asana_gid: f.gid, created_at: f.createdAt ?? now })
    }
    for (const k of t.comments) {
      if (seenComments.has(k.gid)) continue
      newComments.push({ id: crypto.randomUUID(), task_id: id, user_id: userId(k.author), author_name: k.author.name, body: k.body, asana_gid: k.gid, created_at: k.createdAt })
    }
  }

  const statements = [...insert(sections, newSections), ...insert(tasks, newTasks), ...insert(comments, newComments), ...insert(attachments, newFiles), ...insert(tags, newTags), ...insert(taskTags, newTaskTags), ...insert(customFields, newFields), ...insert(taskFieldValues, newValues), ...insert(taskFollowers, newFollowers)]
  const optionUpdates = moreOptions.map(({ id, options }) => db.update(customFields).set({ options }).where(eq(customFields.id, id)))
  const project = existing
    ? db.update(projects).set({ updatedAt: new Date(now) }).where(eq(projects.id, projectId))
    : db.insert(projects).values({ id: projectId, userId: m.userId, name: source.name.slice(0, 200), description: source.description, color: source.color, asanaGid: source.gid })
  await db.batch([project, ...statements, ...optionUpdates])

  return { projectId, name: existing?.name ?? source.name, tasks: newTasks.length, comments: newComments.length, skipped, unmatched: [...unmatched].sort() }
}

/** Files per request, so a project full of them stays within what one request may do and the page shows progress. */
const FILES_AT_ONCE = 10

/**
 * Copies the next few of a project's files from Asana. Call again with the
 * `next` it returns until that is null. One that can't be copied stays a link
 * to Asana, and is tried again when the project is imported again.
 */
export const copyFiles = async (_m: Caller, { token, projectId, after }: { token: string; projectId: string; after: string | null }, options: AsanaOptions = {}) => {
  const rows = await db
    .select({ id: attachments.id, name: attachments.name, gid: attachments.asanaGid })
    .from(attachments)
    .where(and(eq(attachments.status, "pending"), inArray(attachments.taskId, db.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, projectId))), after ? gt(attachments.id, after) : undefined))
    .orderBy(asc(attachments.id))
    .limit(FILES_AT_ONCE)
  const copied = await mapLimit(
    rows,
    async (row) => {
      try {
        const file = await openAsanaFile(token, row.gid!, options)
        if (!file) return false
        // R2 streams only a body it knows the length of.
        await storeImported(row, file.headers.get("content-type"), file.headers.has("content-length") ? file.body! : await file.arrayBuffer())
        return true
      } catch (e) {
        if (e instanceof HTTPException && (e.cause as ErrorBody).code === "ASANA_TOKEN") throw e
        console.error("A file from Asana wasn't copied:", (e as Error).message)
        return false
      }
    },
    3,
  )
  return { copied: copied.filter(Boolean).length, failed: copied.filter((ok) => !ok).length, next: rows.length === FILES_AT_ONCE ? rows.at(-1)!.id : null }
}
