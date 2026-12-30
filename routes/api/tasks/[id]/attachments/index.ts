// GET / POST /api/tasks/:id/attachments. A POST's body is the file itself,
// with `?name=` and its content type, so it streams to R2 without being held
// in memory.
import { defineHandler } from "void"
import { access } from "../../../../../lib/access.ts"
import { addFile, listAttachments } from "../../../../../lib/attachments.ts"
import { accessError } from "../../../../../lib/errors.ts"
import { FileName, IdParams } from "../../../../../lib/schemas.ts"
import { getTask } from "../../../../../lib/tasks.ts"

export const GET = defineHandler.withValidator({ params: IdParams })(async (c, { params }) => {
  const m = await access.requireRole(c, { task: ["read"] })
  return listAttachments(m, (await getTask(m, params.id)).id)
})

export const POST = defineHandler.withValidator({ params: IdParams, query: FileName })(async (c, { params, query }) => {
  const m = await access.requireRole(c, { task: ["update"] })
  const task = await getTask(m, params.id)
  const length = c.req.header("content-length")
  if (!length || !/^\d+$/.test(length)) throw accessError(411, "Say how long the file is (Content-Length)", "LENGTH_REQUIRED")
  const row = await addFile(m, task.id, { name: query.name, type: c.req.header("content-type"), size: Number(length), body: c.req.raw.body ?? "" })
  return c.json({ id: row.id, name: row.name, size: row.size }, 201)
})
