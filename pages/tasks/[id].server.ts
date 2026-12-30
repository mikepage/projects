import { defineHandler, type InferProps } from "void"
import { access } from "../../lib/access.ts"
import { deleteFile } from "../../lib/attachments.ts"
import { setFollowing } from "../../lib/followers.ts"
import { back, today } from "../../lib/pages.ts"
import { CommentCreate, Follow, IdBody, TaskFields, TaskMove, TaskUpdate } from "../../lib/schemas.ts"
import { addComment, createTask, deleteComment, deleteTask, getTask, moveTask, taskDetail, updateTask } from "../../lib/tasks.ts"

export type Props = InferProps<typeof loader>

type Ctx = Parameters<typeof back>[0] & { req: { param(name: "id"): string } }
const id = (c: Ctx) => c.req.param("id")
const page = (c: Ctx) => back(c, `/tasks/${id(c)}`)

export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { task: ["read"] })
  const task = await getTask(m, id(c))
  return { today: today(c), task: await taskDetail(m, task) }
})

// Sent from this page and from every page with the task panel; each goes back there.
export const actions = {
  update: defineHandler.withValidator({ body: TaskUpdate })(async (c, { body }) => {
    await updateTask(await access.requireRole(c, { task: ["update"] }), id(c), body)
    return page(c)
  }),

  move: defineHandler.withValidator({ body: TaskMove })(async (c, { body }) => {
    await moveTask(await access.requireRole(c, { task: ["update"] }), id(c), body)
    return page(c)
  }),

  subtask: defineHandler.withValidator({ body: TaskFields })(async (c, { body }) => {
    const m = await access.requireRole(c, { task: ["create"] })
    await createTask(m, { ...body, projectId: (await getTask(m, id(c))).projectId, parentId: id(c) })
    return page(c)
  }),

  comment: defineHandler.withValidator({ body: CommentCreate })(async (c, { body }) => {
    await addComment(await access.requireRole(c, { task: ["update"] }), id(c), body.body)
    return page(c)
  }),

  follow: defineHandler.withValidator({ body: Follow })(async (c, { body }) => {
    const m = await access.requireRole(c, { task: ["update"] })
    await setFollowing(m, (await getTask(m, id(c))).id, body.following)
    return page(c)
  }),

  deleteComment: defineHandler.withValidator({ body: IdBody })(async (c, { body }) => {
    await deleteComment(await access.requireRole(c, { task: ["read"] }), id(c), body.id)
    return page(c)
  }),

  // Adding one is a POST to /api/tasks/:id/attachments: an action's body is JSON.
  deleteFile: defineHandler.withValidator({ body: IdBody })(async (c, { body }) => {
    await deleteFile(await access.requireRole(c, { task: ["read"] }), id(c), body.id)
    return page(c)
  }),

  delete: defineHandler(async (c) => {
    const task = await deleteTask(await access.requireRole(c, { task: ["read"] }), id(c))
    return back(c, `/projects/${task.projectId}`, { closeTask: true })
  }),
}
