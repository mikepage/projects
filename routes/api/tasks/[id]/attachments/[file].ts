// GET / DELETE /api/tasks/:id/attachments/:file: the file itself. Images and
// PDFs open in the browser, everything else is a download.
import { defineHandler } from "void"
import { access } from "../../../../../lib/access.ts"
import { deleteFile, fileResponse } from "../../../../../lib/attachments.ts"
import { FileParams } from "../../../../../lib/schemas.ts"

export const GET = defineHandler.withValidator({ params: FileParams })(async (c, { params }) => {
  return fileResponse(await access.requireRole(c, { task: ["read"] }), params.id, params.file)
})

// Your own files; roles with task:delete (owner, admin) any.
export const DELETE = defineHandler.withValidator({ params: FileParams })(async (c, { params }) => {
  await deleteFile(await access.requireRole(c, { task: ["read"] }), params.id, params.file)
  return null
})
