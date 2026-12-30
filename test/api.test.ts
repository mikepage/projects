// The JSON API on the built Worker: Void's routing, validation and auth, and
// the app's roles. The role check itself: test/roles.test.ts.
import { describe, expect, it } from "vitest"
import { addUser, call, owner, password, project, task } from "./harness.ts"

describe("the API", () => {
  it("makes the first user the owner and closes sign-up after", async () => {
    const ann = await owner()
    expect((await call("/api/me", { cookie: ann.cookie })).body.user).toMatchObject({ email: "owner@example.com", role: "owner" })
    const late = await call("/api/auth/sign-up/email", { method: "POST", json: { email: "late@example.com", password, name: "late" } })
    expect(late.status).toBe(403)
    expect(late.body.code).toBe("SIGN_UP_CLOSED")
  })

  it("works with projects, tasks, subtasks and comments", async () => {
    const ann = await owner()
    const p = await project(ann)
    expect(p.sections.map((x: { name: string }) => x.name)).toEqual(["To do", "Doing", "Done"])

    const created = await call("/api/tasks", { method: "POST", json: { title: "First", projectId: p.id, assigneeId: ann.id }, cookie: ann.cookie })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ title: "First", sectionId: p.sections[0].id, userId: ann.id, completedAt: null })
    const url = `/api/tasks/${created.body.id}`

    const done = await call(url, { method: "PATCH", json: { done: true }, cookie: ann.cookie })
    expect(done.body.completedAt).toBeTruthy()
    // Finishing it again keeps the first moment.
    expect((await call(url, { method: "PATCH", json: { done: true }, cookie: ann.cookie })).body.completedAt).toBe(done.body.completedAt)
    expect((await call(url, { method: "PATCH", json: { done: false }, cookie: ann.cookie })).body.completedAt).toBeNull()

    const sub = await call("/api/tasks", { method: "POST", json: { title: "Part", projectId: p.id, parentId: created.body.id }, cookie: ann.cookie })
    expect(sub.body).toMatchObject({ parentId: created.body.id, sectionId: null })
    expect((await call(`${url}/comments`, { method: "POST", json: { body: "Looks good" }, cookie: ann.cookie })).status).toBe(201)
    const board = (await call(`/api/projects/${p.id}`, { cookie: ann.cookie })).body
    expect(board.sections[0].tasks).toMatchObject([{ title: "First", assignee: "owner", subtasks: 1, subtasksDone: 0, comments: 1 }])

    // Its subtasks go with it.
    expect((await call(url, { method: "DELETE", cookie: ann.cookie })).status).toBe(204)
    expect((await call(url, { cookie: ann.cookie })).status).toBe(404)
    expect((await call(`/api/tasks/${sub.body.id}`, { cookie: ann.cookie })).status).toBe(404)
  })

  it("refuses sections, parents and assignees that don't belong", async () => {
    const ann = await owner()
    const [one, two] = [await project(ann), await project(ann)]
    const other = await task(ann, two.id, "Elsewhere")
    for (const wrong of [{ sectionId: two.sections[0].id }, { parentId: other.id }, { assigneeId: "nobody" }])
      expect((await call("/api/tasks", { method: "POST", json: { title: "x", projectId: one.id, ...wrong }, cookie: ann.cookie })).status, JSON.stringify(wrong)).toBe(422)
    expect((await call("/api/tasks", { method: "POST", json: { title: "x", projectId: "gone" }, cookie: ann.cookie })).status).toBe(404)
  })

  it("lists newest first, filters, searches and pages", async () => {
    const dan = await owner()
    const p = await project(dan)
    for (const title of ["Buy milk", "Call 100% of leads", "Write report", "Ship"]) await task(dan, p.id, title)
    const list = async (query: string) => (await call(`/api/tasks?projectId=${p.id}&${query}`, { cookie: dan.cookie })).body
    const titles = (body: { items: { title: string }[] }) => body.items.map((t) => t.title)

    const first = await list("limit=2")
    expect(titles(first)).toEqual(["Ship", "Write report"])
    const second = await list(`limit=2&cursor=${first.nextCursor}`)
    expect(titles(second)).toEqual(["Call 100% of leads", "Buy milk"])
    expect(second.nextCursor).toBeNull()
    expect(titles(await list("q=100%25"))).toEqual(["Call 100% of leads"])
    expect(titles(await list("done=true"))).toEqual([])
    expect(titles(await list("assignee=me"))).toEqual([])
  })

  it("validates input with Void's validator", async () => {
    const eve = await owner()
    const res = await call("/api/tasks", { method: "POST", json: { title: " ", dueOn: "2026-02-31", projectId: "p" }, cookie: eve.cookie })
    expect(res.status).toBe(400)
    expect(res.body.issues[0].issues.map((i: { path: string }) => i.path)).toEqual(["title", "dueOn"])
    expect((await call("/api/tasks?limit=1000", { cookie: eve.cookie })).status).toBe(400)
  })

  it("checks roles from Better Auth's access control", async () => {
    const ivy = await owner()
    const mem = await addUser("jon@example.com", "member")
    const viewer = await addUser("kim@example.com", "viewer")
    const p = await project(ivy)
    const own = await project(mem)
    const ivys = await task(ivy, p.id, "Owner's")
    // userId in the body is not an input: the task is the caller's.
    const mine = await call("/api/tasks", { method: "POST", json: { title: "Member's", projectId: p.id, userId: ivy.id }, cookie: mem.cookie })
    expect(mine.body.userId).toBe(mem.id)

    // A viewer reads but doesn't write.
    expect((await call("/api/tasks?q=Member", { cookie: viewer.cookie })).body.items).toHaveLength(1)
    const refused = await call("/api/projects", { method: "POST", json: { name: "No" }, cookie: viewer.cookie })
    expect(refused.status).toBe(403)
    expect(refused.body.code).toBe("VIEWER_READ_ONLY") // middleware/02.viewers.ts, before the route
    expect((await call(`/api/tasks/${mine.body.id}`, { method: "DELETE", cookie: viewer.cookie })).status).toBe(403)

    // A member deletes their own tasks and projects, not others'; the owner deletes any.
    expect((await call(`/api/tasks/${ivys.id}`, { method: "DELETE", cookie: mem.cookie })).status).toBe(403)
    expect((await call(`/api/projects/${p.id}`, { method: "DELETE", cookie: mem.cookie })).status).toBe(403)
    expect((await call(`/api/tasks/${mine.body.id}`, { method: "DELETE", cookie: mem.cookie })).status).toBe(204)
    expect((await call(`/api/projects/${own.id}`, { method: "DELETE", cookie: mem.cookie })).status).toBe(204)
    expect((await call(`/api/projects/${p.id}`, { method: "DELETE", cookie: ivy.cookie })).status).toBe(204)
    expect((await call(`/api/tasks/${ivys.id}`, { cookie: ivy.cookie })).status).toBe(404)
  })

  it("lets owners and admins add users and change roles, nobody else", async () => {
    const admin = await addUser("lea@example.com", "admin")
    const mem = await addUser("max@example.com", "member", admin)
    expect((await call("/api/projects", { method: "POST", json: { name: "x" }, cookie: mem.cookie })).status).toBe(201)

    // A member can't add users or change roles, their own included.
    expect((await call("/api/auth/admin/create-user", { method: "POST", json: { email: "nia@example.com", name: "nia", role: "owner", password }, cookie: mem.cookie })).status).toBe(403)
    expect((await call("/api/auth/admin/set-role", { method: "POST", json: { userId: mem.id, role: "owner" }, cookie: mem.cookie })).status).toBe(403)

    // An admin makes them a viewer, which counts on the next request.
    expect((await call("/api/auth/admin/set-role", { method: "POST", json: { userId: mem.id, role: "viewer" }, cookie: admin.cookie })).status).toBe(200)
    expect((await call("/api/projects", { method: "POST", json: { name: "y" }, cookie: mem.cookie })).body.code).toBe("VIEWER_READ_ONLY")
  })

  it("answers with stable error codes", async () => {
    expect((await call("/api/tasks")).body).toEqual({ error: "Unauthorized", code: "UNAUTHORIZED" })
  })

  it("refuses anonymous requests", async () => {
    expect((await call("/api/me")).status).toBe(401)
    expect((await call("/api/tasks")).status).toBe(401)
    expect((await call("/api/tasks", { method: "POST", json: { title: "x", projectId: "p" } })).status).toBe(401)
    expect((await call("/api/projects")).status).toBe(401)
  })
})
