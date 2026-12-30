// Files with a task, in R2 (STORAGE, a private bucket) at attachments/<id>:
// a row per file here, the file only through the app's own route
// (routes/api/tasks/[id]/attachments/). An imported one can also be a link,
// to Google Drive and the like, or to Asana until it is copied (lib/import.ts).
import { and, asc, db, eq, sql } from "void/db"
import { storage } from "void/storage"
import { attachments } from "../db/schema.ts"
import { access } from "./access.ts"
import { accessError, errorCodes, notFound } from "./errors.ts"
import type { Caller } from "./roles.ts"
import { MAX_FILE_BYTES } from "./values.ts"

const MAX_FILES = 200
type Attachment = typeof attachments.$inferSelect
type Body = ReadableStream | ArrayBuffer | string

const keyOf = (id: string) => `attachments/${id}`

/** What a browser may show by itself; anything else is only ever a download, so an uploaded page or SVG can't run here. */
const SHOWN: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", pdf: "application/pdf" }
const shownTypes = new Set(Object.values(SHOWN))
const PREVIEW_BYTES = 10_000_000

const typeOf = (name: string, type: string | null | undefined) => {
  const given = (type ?? "").split(";")[0]!.trim().toLowerCase().slice(0, 100)
  if (given && !given.endsWith("/octet-stream")) return given
  return SHOWN[/\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ""] ?? "application/octet-stream"
}
/** No path separators or control characters in what becomes a download's name. */
export const fileName = (name: string) => [...name.trim()].map((ch) => (ch === "/" || ch === "\\" || ch < " " || ch === "\x7f" ? "_" : ch)).slice(0, 200).join("") || "file"

/** Your own files; owners and admins any. */
const canDeleteFile = (m: Caller, file: Attachment) => access.can(m.role, { task: ["delete"] }) || (file.userId === m.userId && access.can(m.role, { task: ["update"] }))

/** A task's files as the panel and the API show them. */
export const listAttachments = async (m: Caller, taskId: string) => {
  const rows = await db.select().from(attachments).where(eq(attachments.taskId, taskId)).orderBy(asc(attachments.createdAt), asc(attachments.id))
  const people = new Map((await db.all<{ id: string; name: string }>(sql`SELECT id, name FROM user WHERE id IN (SELECT user_id FROM attachments WHERE task_id = ${taskId})`)).map((u) => [u.id, u.name]))
  return rows.map((a) => ({
    id: a.id,
    name: a.name,
    size: a.size,
    /** Elsewhere: a link, not a file here. */
    link: a.status !== "stored",
    href: a.status === "stored" ? `/api/tasks/${taskId}/attachments/${a.id}` : a.url!,
    preview: a.status === "stored" && a.type.startsWith("image/") && shownTypes.has(a.type) && (a.size ?? 0) <= PREVIEW_BYTES,
    author: (a.userId && people.get(a.userId)) || null,
    createdAt: a.createdAt.getTime(),
    deletable: canDeleteFile(m, a),
  }))
}

/** `size` is what the request says it sends; R2 refuses a body of another length. */
export const addFile = async (m: Caller, taskId: string, file: { name: string; type: string | null | undefined; size: number; body: Body }) => {
  if (file.size > MAX_FILE_BYTES) throw accessError(413, "This file is over 100 MB", "FILE_TOO_BIG")
  const [count] = await db.select({ n: sql<number>`count(*)` }).from(attachments).where(eq(attachments.taskId, taskId))
  if (count!.n >= MAX_FILES) throw accessError(409, `A task has at most ${MAX_FILES} files`, "TOO_MANY_FILES")
  const id = crypto.randomUUID()
  const object = await storage.put(keyOf(id), file.body)
  try {
    const name = fileName(file.name)
    const [row] = await db.insert(attachments).values({ id, taskId, userId: m.userId, name, type: typeOf(name, file.type), size: object!.size }).returning()
    return row!
  } catch (e) {
    // The task went while the file came in.
    await storage.delete(keyOf(id))
    throw e
  }
}

/** Puts the file of an imported row in its place; the link to Asana goes. */
export const storeImported = async (row: Pick<Attachment, "id" | "name">, type: string | null, body: Body) => {
  const object = await storage.put(keyOf(row.id), body)
  const done = await db.update(attachments).set({ status: "stored", url: null, size: object!.size, type: typeOf(row.name, type) }).where(eq(attachments.id, row.id)).returning({ id: attachments.id })
  if (!done.length) await storage.delete(keyOf(row.id))
}

const getFile = async (taskId: string, id: string) => {
  const [row] = await db.select().from(attachments).where(and(eq(attachments.id, id), eq(attachments.taskId, taskId))).limit(1)
  if (!row) throw notFound("No such file")
  return row
}

export const fileResponse = async (_m: Caller, taskId: string, id: string) => {
  const row = await getFile(taskId, id)
  const object = row.status === "stored" ? await storage.get(keyOf(id)) : null
  if (!object) throw notFound("No such file")
  const shown = shownTypes.has(row.type)
  const ascii = row.name.replace(/[^\x20-\x7e]|["\\%]/g, "_")
  const utf8 = encodeURIComponent(row.name.toWellFormed()).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
  return new Response(object.body, {
    headers: {
      "content-type": shown ? row.type : "application/octet-stream",
      "content-disposition": `${shown ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${utf8}`,
      "content-length": String(object.size),
      "x-content-type-options": "nosniff",
      // A sandboxed PDF doesn't open in Chrome; its viewer keeps it apart already.
      ...(row.type === "application/pdf" ? {} : { "content-security-policy": "default-src 'none'; sandbox" }),
      // A file never changes under its id.
      "cache-control": "private, max-age=3600",
    },
  })
}

export const deleteFile = async (m: Caller, taskId: string, id: string) => {
  const row = await getFile(taskId, id)
  if (!canDeleteFile(m, row)) throw accessError(403, "Forbidden", errorCodes.forbidden)
  await db.delete(attachments).where(eq(attachments.id, id))
  await storage.delete(keyOf(id))
}

/**
 * Deletes a task (with its subtasks) or a project through `remove`, then its
 * files: the rows go with the task, but nothing else would clear the bucket.
 */
export const withFiles = async (of: { taskId: string } | { projectId: string }, remove: () => Promise<unknown>) => {
  const rows = await db.all<{ id: string }>(
    "taskId" in of
      ? sql`WITH RECURSIVE t(id) AS (SELECT ${of.taskId} UNION SELECT s.id FROM tasks s JOIN t ON s.parent_id = t.id) SELECT id FROM attachments WHERE status = 'stored' AND task_id IN (SELECT id FROM t)`
      : sql`SELECT a.id FROM attachments a JOIN tasks t ON t.id = a.task_id WHERE a.status = 'stored' AND t.project_id = ${of.projectId}`,
  )
  await remove()
  // R2 takes a thousand at a time.
  for (let i = 0; i < rows.length; i += 1000) await storage.delete(rows.slice(i, i + 1000).map((r) => keyOf(r.id)))
}
