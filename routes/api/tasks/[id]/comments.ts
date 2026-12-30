// POST /api/tasks/:id/comments: 201 with the comment.
import { defineHandler } from "void"
import { access } from "../../../../lib/access.ts"
import { CommentCreate, IdParams } from "../../../../lib/schemas.ts"
import { addComment } from "../../../../lib/tasks.ts"

export const POST = defineHandler.withValidator({ params: IdParams, body: CommentCreate })(async (c, { params, body }) => {
  return c.json(await addComment(await access.requireRole(c, { task: ["update"] }), params.id, body.body), 201)
})
