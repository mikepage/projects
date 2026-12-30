// Templates on a local D1: what a copy takes along, and where templates don't show.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createTestEnv, type TestEnv } from "void/testing"
import { createField } from "../lib/fields.ts"
import { listInbox } from "../lib/inbox.ts"
import { createProject, getProject, listProjects, listSections, updateSection } from "../lib/projects.ts"
import { addComment, createTask, findTask, listTasks, myTasks, projectBoard, searchTasks, taskDetail, updateTask } from "../lib/tasks.ts"
import { saveAsTemplate, templateFacts, useTemplate } from "../lib/templates.ts"
import { addUser, call, owner, project, rows, task } from "./harness.ts"

let t: TestEnv
const ann = { userId: "ann", role: "owner" }
const bob = { userId: "bob", role: "member" }

beforeAll(async () => {
  t = await createTestEnv()
})
beforeEach(async () => {
  await t.reset()
  for (const id of ["ann", "bob"]) await (t.env as { DB: D1Database }).DB.prepare('INSERT INTO user (id, name, email, "emailVerified", "createdAt", "updatedAt", role) VALUES (?, ?, ?, 1, 0, 0, ?)').bind(id, id, `${id}@example.com`, "member").run()
})
afterAll(() => t?.dispose())

const board = (id: string) => t.run(() => projectBoard(ann, id, { done: true }))
const detail = (id: string) => t.run(async () => taskDetail(ann, (await findTask(ann, id))!))

/** A project with a bit of everything, saved as a template. */
const setup = () =>
  t.run(async () => {
    const p = await createProject(ann, { name: "Launch", color: "pink", description: "How we launch" })
    const status = await createField(ann, p.id, { name: "Status", kind: "select", onCard: true, options: [{ name: "Open", color: "blue" }] })
    const live = await createField(ann, p.id, { name: "Live on", kind: "date", onCard: true, options: [] })
    const sections = await listSections(ann, p.id)
    const a = await createTask(ann, { projectId: p.id, title: "Plan", notes: "Read this", startOn: "2026-01-05", dueOn: "2026-01-07", assigneeId: "bob", tags: ["Urgent"], priority: "high", fields: { [status.id]: status.options[0]!.id, [live.id]: "2026-02-01" } })
    const sub = await createTask(ann, { projectId: p.id, title: "Ask around", parentId: a.id, assigneeId: "bob" })
    await createTask(ann, { projectId: p.id, title: "Deep", parentId: sub.id })
    const b = await createTask(ann, { projectId: p.id, title: "Check", sectionId: sections[1]!.id, dueOn: "2026-01-12", repeat: "weekly", assigneeId: "ann" })
    await updateTask(ann, a.id, { done: true })
    await addComment(ann, a.id, "Went well")
    // Makes the next round, so there are two.
    await updateTask(ann, b.id, { done: true })
    const template = await saveAsTemplate(ann, p.id, { name: "Launch template" })
    return { p, template, b }
  })

describe("a template", () => {
  it("has everything of the project but comments, with the tasks open", async () => {
    const { p, template } = await setup()
    expect(await t.run(() => getProject(ann, template))).toMatchObject({ name: "Launch template", color: "pink", description: "How we launch", template: true })
    const cols = await board(template)
    expect(cols.map((s) => [s.name, s.tasks.map((x) => x.title)])).toEqual([["To do", ["Plan"]], ["Doing", ["Check"]], ["Done", []]])
    const plan = await detail(cols[0]!.tasks[0]!.id)
    expect(plan).toMatchObject({ done: false, notes: "Read this", startOn: "2026-01-05", dueOn: "2026-01-07", assigneeId: "bob", tags: ["Urgent"], priority: "high", comments: [], followers: [] })
    expect(plan.fields.map((f) => [f.name, f.kind === "select" ? f.options.find((o) => o.id === f.value)?.name : f.value])).toEqual([["Status", "Open"], ["Live on", "2026-02-01"]])
    expect(plan.subtasks).toMatchObject([{ title: "Ask around", subtasks: 1 }])
    // The project itself is untouched.
    expect((await board(p.id))[0]!.tasks).toMatchObject([{ title: "Plan", done: true, comments: 1 }])
  })

  it("is not among the projects, and its tasks are nobody's work", async () => {
    const { template, p } = await setup()
    expect((await t.run(() => listProjects(ann))).map((x) => x.id)).toEqual([p.id])
    expect((await t.run(() => listProjects(ann, { template: true }))).map((x) => x.id)).toEqual([template])
    const before = (await t.run(() => listInbox(bob))).length
    const extra = await t.run(() => createTask(ann, { projectId: template, title: "Extra", assigneeId: "bob" }))
    expect(await t.run(() => listInbox(bob))).toHaveLength(before)
    expect((await t.run(() => myTasks(bob))).map((x) => x.title)).not.toContain("Extra")
    expect((await t.run(() => listTasks(ann, { limit: 100 }))).items.map((x) => x.id)).not.toContain(extra.id)
    expect((await t.run(() => searchTasks(ann, { text: "Extra", status: "any", limit: 10 }))).tasks).toEqual([])
  })

  it("makes a project whose dates start on the day chosen, and tells each person once", async () => {
    const { template } = await setup()
    expect(await t.run(() => templateFacts(ann, template))).toEqual({ tasks: 4, dates: true, assignees: true })
    const before = (await t.run(() => listInbox(bob))).length
    const id = await t.run(() => useTemplate(ann, template, { name: "Spring", startOn: "2026-03-02", assignees: true }))
    const cols = await board(id)
    const plan = await detail(cols[0]!.tasks[0]!.id)
    expect(plan).toMatchObject({ startOn: "2026-03-02", dueOn: "2026-03-04", assigneeId: "bob", followers: ["ann", "bob"] })
    expect(plan.fields[1]!.value).toBe("2026-03-29")
    expect(cols[1]!.tasks).toMatchObject([{ title: "Check", repeat: "weekly" }])
    const news = await t.run(() => listInbox(bob))
    expect(news).toHaveLength(before + 1)
    expect(news[0]).toMatchObject({ kind: "project", project: "Spring" })
    expect((await t.run(() => listInbox(ann))).map((n) => n.kind)).not.toContain("project")
  })

  it("can start without dates and people", async () => {
    const { template } = await setup()
    const id = await t.run(() => useTemplate(ann, template, { name: "Bare", startOn: null, assignees: false }))
    expect(await t.run(() => templateFacts(ann, id))).toEqual({ tasks: 4, dates: false, assignees: false })
    const [todo, doing] = await board(id)
    expect((await detail(todo!.tasks[0]!.id)).fields.map((f) => f.value === null)).toEqual([false, true])
    expect(doing!.tasks[0]!.repeat).toBe("none")
  })

  it("puts finished kanban tasks back in the first open column", async () => {
    const id = await t.run(async () => {
      const p = await createProject(ann, { name: "Board", kanban: true })
      const [first] = await listSections(ann, p.id)
      await updateSection(ann, p.id, { id: first!.id, name: "Queue", wipLimit: 3 })
      await createTask(ann, { projectId: p.id, title: "One" })
      const two = await createTask(ann, { projectId: p.id, title: "Two" })
      await updateTask(ann, two.id, { done: true })
      return saveAsTemplate(ann, p.id, { name: "Board" })
    })
    expect(await board(id)).toMatchObject([{ name: "Queue", wipLimit: 3, tasks: [{ title: "One" }, { title: "Two", done: false }] }, { tasks: [] }, { isDone: true, tasks: [] }])
  })

  it("is only for templates", async () => {
    const { p } = await setup()
    await expect(t.run(() => useTemplate(ann, p.id, { name: "No", startOn: null, assignees: true }))).rejects.toMatchObject({ status: 409 })
  })
})

describe("on the pages", () => {
  it("members save and use templates, viewers don't", async () => {
    const by = await owner()
    const mem = await addUser("tpl-mem@example.com", "member")
    const vic = await addUser("tpl-vic@example.com", "viewer")
    const p = await project(by, "Onboarding")
    await task(by, p.id, "Laptop")
    const post = (who: { cookie: string }, path: string, json: object) => call(path, { method: "POST", json, cookie: who.cookie })
    expect((await post(vic, `/projects/${p.id}?saveAsTemplate`, { name: "T" })).status).toBe(403)
    expect((await post(mem, `/projects/${p.id}?saveAsTemplate`, { name: "Onboarding template" })).status).toBe(303)
    const [made] = await rows("SELECT id FROM projects WHERE template = 1")
    expect((await post(vic, `/projects/${made.id}?useTemplate`, { name: "N", startOn: null, assignees: true })).status).toBe(403)
    expect((await post(mem, `/projects/${made.id}?useTemplate`, { name: "New colleague", startOn: null, assignees: true })).status).toBe(303)
    expect(await rows("SELECT t.title FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.name = 'New colleague'")).toEqual([{ title: "Laptop" }])
    expect((await call("/projects", { cookie: mem.cookie })).text).not.toContain("Onboarding template")
    expect((await call("/projects?templates=1", { cookie: mem.cookie })).text).toContain("Onboarding template")
    // A template stays one: updating can't turn it into a project.
    await post(mem, `/projects/${made.id}?update`, { template: false })
    expect(await rows("SELECT template FROM projects WHERE id = ?", made.id)).toEqual([{ template: 1 }])
  })
})
