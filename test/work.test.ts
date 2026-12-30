// Kanban, teams, the inbox, repeating tasks and tags, through the built Worker.
import { describe, expect, it } from "vitest"
import { addUser, call, owner, project, rows, task, visible } from "./harness.ts"

type By = { cookie: string }
const patch = (by: By, path: string, json: object) => call(path, { method: "PATCH", json, cookie: by.cookie })
const act = (by: By, path: string, json: object) => call(path, { method: "POST", json, cookie: by.cookie })
const board = async (by: By, id: string) => (await call(`/api/projects/${id}`, { cookie: by.cookie })).body.sections as { id: string; name: string; isDone: boolean; wipLimit: number | null; open: number; tasks: any[] }[]

describe("full kanban", () => {
  it("is off until switched on, then the last column finishes tasks and leaving it reopens them", async () => {
    const ann = await owner()
    const p = await project(ann, "Plain")
    const a = await task(ann, p.id, "A")
    const move = (sectionId: string) => act(ann, `/tasks/${a.id}?move`, { sectionId })
    const one = async () => (await call(`/api/tasks/${a.id}`, { cookie: ann.cookie })).body
    await move(p.sections[2].id)
    expect((await one()).completedAt).toBeNull()

    await move(p.sections[0].id)
    expect((await patch(ann, `/api/projects/${p.id}`, { kanban: true })).body.kanban).toBe(true)
    expect((await board(ann, p.id)).map((s) => s.isDone)).toEqual([false, false, true])
    await move(p.sections[2].id)
    expect((await one()).completedAt).not.toBeNull()
    await move(p.sections[1].id)
    expect((await one()).completedAt).toBeNull()

    // The tick moves it too, and back.
    await patch(ann, `/api/tasks/${a.id}`, { done: true })
    expect((await one()).sectionId).toBe(p.sections[2].id)
    await patch(ann, `/api/tasks/${a.id}`, { done: false })
    expect((await one()).sectionId).toBe(p.sections[0].id)
  })

  it("warns over a column's limit, also when a filter hides the tasks, and shows lanes and what was just finished", async () => {
    const ann = await owner()
    const p = await project(ann, "Busy")
    await patch(ann, `/api/projects/${p.id}`, { kanban: true, swimlanes: "priority" })
    expect((await act(ann, `/projects/${p.id}?updateSection`, { id: p.sections[0].id, name: "Queue", wipLimit: 1, isDone: false })).status).toBe(303)
    const one = await task(ann, p.id, "One", { priority: "high" })
    await task(ann, p.id, "Two")
    const page = async (q = "") => visible((await call(`/projects/${p.id}?view=board${q}`, { cookie: ann.cookie })).text)
    expect(await page()).toMatch(/Queue\s+2\/1\s*, Over the limit of 1/)
    expect(await page("&q=One")).toContain("2/1")
    for (const lane of ["High", "Medium", "Low"]) expect(await page()).toContain(lane)

    // Dropped in another lane: the priority goes with it. Finished stays in view.
    await act(ann, `/tasks/${one.id}?move`, { sectionId: p.sections[2].id, priority: "low" })
    expect((await call(`/api/tasks/${one.id}`, { cookie: ann.cookie })).body).toMatchObject({ priority: "low" })
    expect(await page()).toContain("One")
    // A limit of 0 is refused.
    await act(ann, `/projects/${p.id}?updateSection`, { id: p.sections[0].id, name: "Queue", wipLimit: 0 })
    expect((await board(ann, p.id))[0]!.wipLimit).toBe(1)
  })
})

describe("teams", () => {
  it("choose the sidebar's projects, without closing any project", async () => {
    const ann = await owner()
    const tim = await addUser("team-tim@example.com", "member")
    const viewer = await addUser("team-viewer@example.com", "viewer")
    expect((await act(viewer, "/teams?create", { name: "X", members: [] })).status).toBe(403)

    await act(ann, "/teams?create", { name: "Design", members: [tim.id, "nobody"] })
    await act(ann, "/teams?create", { name: "Sales", members: [ann.id] })
    const text = visible((await call("/teams", { cookie: tim.cookie })).text)
    expect(text).toContain("Design")
    const teams = JSON.stringify((await call("/teams", { cookie: ann.cookie })).text)
    const id = (name: string) => new RegExp(`([0-9a-f-]{36})[^{}]{0,40}${name}`).exec(teams)?.[1]
    const sales = id("Sales")!
    const design = id("Design")!
    expect(sales && design).toBeTruthy()

    const secret = await project(ann, "Pipeline")
    expect((await patch(ann, `/api/projects/${secret.id}`, { teamId: "nope" })).status).toBe(422)
    expect((await patch(ann, `/api/projects/${secret.id}`, { teamId: sales })).status).toBe(200)
    const sidebar = async (by: By) => (await call("/import", { cookie: by.cookie })).text
    expect(await sidebar(ann)).toContain(`href="/projects/${secret.id}"`)
    expect(await sidebar(tim)).not.toContain(`href="/projects/${secret.id}"`)
    expect((await call(`/projects/${secret.id}`, { cookie: tim.cookie })).status).toBe(200)

    // A member can't delete someone else's team; without the team the project stays.
    expect((await act(tim, "/teams?delete", { id: sales })).status).toBe(403)
    expect((await act(ann, "/teams?delete", { id: sales })).status).toBe(303)
    expect((await call(`/api/projects/${secret.id}`, { cookie: ann.cookie })).body.teamId).toBeNull()
  })
})

describe("the inbox", () => {
  it("tells people about tasks given to them and comments, never about their own doing", async () => {
    const ann = await owner()
    const bob = await addUser("inbox-bob@example.com", "member")
    const cat = await addUser("inbox-cat@example.com", "member")
    const p = await project(ann, "Inbox project")
    const a = await task(ann, p.id, "Answer the mail", { assigneeId: bob.id })
    await task(ann, p.id, "My own", { assigneeId: ann.id })
    await call(`/api/tasks/${a.id}/comments`, { method: "POST", json: { body: "Done soon" }, cookie: bob.cookie })
    const inbox = async (by: By) => visible((await call("/inbox", { cookie: by.cookie })).text)

    expect(await inbox(bob)).toMatch(/owner gave you a task\s+Answer the mail/)
    expect(await inbox(bob)).not.toContain("commented")
    expect(await inbox(ann)).toMatch(/inbox-bob commented\s+Answer the mail/)
    expect(await inbox(ann)).not.toContain("My own")
    expect(await inbox(cat)).toContain("Nothing new")

    // Reading is per person.
    await act(cat, "/inbox?read", {})
    expect(await inbox(bob)).toContain("Mark all as read")
    await act(bob, "/inbox?read", { taskId: a.id })
    expect(await inbox(bob)).not.toContain("Mark all as read")
    expect(await inbox(ann)).toContain("Mark all as read")
  })
})

describe("mentions and mail choices over HTTP", () => {
  it("lets a viewer read their inbox and choose their mail, but not follow", async () => {
    const ann = await owner()
    const vic = await addUser("vic@example.com", "viewer")
    const p = await project(ann, "Mentions")
    const a = await task(ann, p.id, "Look here")
    await call(`/api/tasks/${a.id}/comments`, { method: "POST", json: { body: "Hi @vic" }, cookie: ann.cookie })
    expect(visible((await call("/inbox", { cookie: vic.cookie })).text)).toMatch(/owner mentioned you\s+Look here\s+Hi @vic/)
    expect((await act(vic, "/inbox?mail", { mail: "none" })).status).toBe(303)
    await act(vic, "/inbox?mail", { mail: "everything" })
    expect(await rows("SELECT mail, locale FROM preferences WHERE user_id = ?", vic.id)).toEqual([{ mail: "none", locale: "en" }])
    expect((await act(vic, "/inbox?read", {})).status).toBe(303)
    expect((await act(vic, `/tasks/${a.id}?follow`, { following: true })).status).toBe(403)
    expect((await act(ann, `/tasks/${a.id}?follow`, { following: false })).status).toBe(303)
    expect(await rows("SELECT user_id FROM task_followers WHERE task_id = ?", a.id)).toEqual([{ user_id: vic.id }])
  })
})

describe("repeating tasks and tags", () => {
  it("make the next one once, with its subtasks and tags", async () => {
    const ann = await owner()
    const p = await project(ann, "Routine")
    const a = await task(ann, p.id, "Send the newsletter", { dueOn: "2090-01-31", startOn: "2090-01-30", repeat: "monthly", tags: ["Mail", "mail", "Marketing"] })
    await task(ann, p.id, "Write it", { parentId: a.id })
    for (const done of [true, false, true]) await patch(ann, `/api/tasks/${a.id}`, { done })
    const rows = (await board(ann, p.id))[0]!.tasks
    expect(rows).toHaveLength(2)
    const next = rows.find((t) => !t.done)
    expect(next).toMatchObject({ title: "Send the newsletter", dueOn: "2090-02-28", repeat: "monthly", subtasks: 1, subtasksDone: 0 })
    expect(next.tags).toEqual(["Mail", "Marketing"])
    expect(visible((await call(`/projects/${p.id}?tag=Marketing`, { cookie: ann.cookie })).text)).toContain("Send the newsletter")
    expect(visible((await call(`/projects/${p.id}?tag=Other`, { cookie: ann.cookie })).text)).toContain("No tasks match these filters")
  })

  it("does nothing for a task that doesn't repeat", async () => {
    const ann = await owner()
    const p = await project(ann, "Once")
    const a = await task(ann, p.id, "Once", { dueOn: "2090-01-31" })
    await patch(ann, `/api/tasks/${a.id}`, { done: true })
    expect((await board(ann, p.id))[0]!.tasks).toHaveLength(1)
  })
})
