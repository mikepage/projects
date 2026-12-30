// The assistant with a made-up model: what it may do, when it asks first, and
// what it keeps. No request leaves the machine.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createTestEnv, type TestEnv } from "void/testing"
import { type Ask, type Block, clearChat, converse, DAILY_LIMIT, type Input, type Message, readChat } from "../lib/assistant.ts"
import { createField } from "../lib/fields.ts"
import { createProject, listProjects, listSections } from "../lib/projects.ts"
import { addComment, createTask, findTask, listTasks, updateTask } from "../lib/tasks.ts"
import { saveAsTemplate } from "../lib/templates.ts"
import { forgetEndedSessions } from "../lib/users.ts"
import { parseText, type Progress } from "../src/assistant.ts"
import { addUser, call } from "./harness.ts"

let t: TestEnv
const ann = { userId: "ann", role: "owner" }
const bob = { userId: "bob", role: "member" }
const eve = { userId: "eve", role: "viewer" }
const DB = () => (t.env as { DB: D1Database }).DB

beforeAll(async () => {
  t = await createTestEnv()
})
beforeEach(async () => {
  await t.reset()
  for (const m of [ann, bob, eve]) await DB().prepare('INSERT INTO user (id, name, email, "emailVerified", "createdAt", "updatedAt", role) VALUES (?, ?, ?, 1, 0, 0, ?)').bind(m.userId, m.userId, `${m.userId}@example.com`, m.role).run()
})
afterAll(() => t?.dispose())

let n = 0
const use = (name: string, input: object): Block => ({ type: "tool_use", id: `call_${++n}`, name, input })
const say = (text: string): Block => ({ type: "text", text })
type Asked = Parameters<Ask>[0]
/** Answers one after another; what it was asked is in `asked`. */
const model = (...turns: (Block[] | ((q: Asked) => Block[]))[]) => {
  const asked: Asked[] = []
  const ask: Ask = async (q) => {
    asked.push(structuredClone(q))
    const turn = turns.shift()
    if (!turn) throw new Error("no more answers")
    const content = typeof turn === "function" ? turn(q) : turn
    return { content, stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn" }
  }
  return { ask, asked }
}
const talk = (m: typeof ann, input: Input, ask: Ask, told: Progress[] = []) => t.run(() => converse(m, input, { today: "2026-12-25", name: m.userId }, ask, (p) => told.push(p)))
const chat = (m = ann) => t.run(() => readChat(m))
const results = (q: Asked) => q.messages.at(-1)!.content.filter((b) => b.type === "tool_result")
const setup = (titles: string[] = []) =>
  t.run(async () => {
    const p = await createProject(ann, { name: "Website" })
    const tasks = []
    for (const title of titles) tasks.push(await createTask(ann, { projectId: p.id, title }))
    return { p, tasks, sections: await listSections(ann, p.id) }
  })
const all = (projectId: string) => t.run(async () => (await listTasks(ann, { projectId, limit: 100 })).items)

describe("the assistant", () => {
  it("reads and fills in a project's own fields, and names them when it asks", async () => {
    const { p, tasks } = await setup(["1", "2", "3", "4", "5", "6"])
    const f = await t.run(() => createField(ann, p.id, { name: "Status", kind: "select", onCard: true, options: [{ name: "Open", color: "blue" }] }))
    const option = f.options[0]!
    const { ask } = model(
      [use("read_project", { id: p.id })],
      (q) => {
        expect(JSON.parse(String(results(q)[0]!["content"])).fields).toEqual([{ id: f.id, name: "Status", kind: "select", options: [{ id: option.id, name: "Open" }] }])
        return [use("update_tasks", { changes: tasks.map((x) => ({ id: x.id, fields: { [f.id]: option.id } })) })]
      },
      [say("Done")],
    )
    await talk(ann, { text: "Set them all to open" }, ask)
    expect((await chat()).confirm!.items[0]!.changes).toEqual({ fields: "Status: Open" })
  })

  it("looks things up, changes them as the user, and only adds to the conversation", async () => {
    const { p, tasks: [a], sections } = await setup(["Write the text"])
    const told: Progress[] = []
    const { ask, asked } = model(
      [{ type: "thinking", thinking: "", signature: "s" }, use("search_tasks", { text: "text", assignee: "none" })],
      (q) => {
        const found = JSON.parse(String(results(q)[0]!["content"]))
        expect(found).toMatchObject({ more: false, tasks: [{ id: a!.id, project: "Website", section: "To do", done: false }] })
        return [use("update_tasks", { changes: [{ id: a!.id, dueOn: "2026-12-31", assigneeId: "bob", sectionId: sections[1]!.id }] })]
      },
      [say(`Done: [Write the text](/tasks/${a!.id})`)],
    )
    await talk(ann, { text: "Plan the text for Bob" }, ask, told)
    expect(told).toEqual([{ tool: "search_tasks" }, { tool: "update_tasks" }])
    expect(await t.run(() => findTask(ann, a!.id))).toMatchObject({ dueOn: "2026-12-31", assigneeId: "bob", sectionId: sections[1]!.id, projectId: p.id })
    for (let i = 1; i < asked.length; i++) expect(asked[i]!.messages.slice(0, asked[i - 1]!.messages.length)).toEqual(asked[i - 1]!.messages)
    const { entries, confirm } = await chat()
    expect(confirm).toBeNull()
    expect(entries).toEqual([
      { kind: "user", text: "Plan the text for Bob" },
      { kind: "did", tool: "update_tasks", items: [{ title: "Write the text", href: `/tasks/${a!.id}`, failed: false }] },
      { kind: "assistant", text: `Done: [Write the text](/tasks/${a!.id})` },
    ])
    expect((await chat(bob)).entries).toEqual([])
  })

  it("asks before deleting, and does nothing on a no or on anything else", async () => {
    const { p, tasks: [a] } = await setup(["Old", "Keep"])
    const del = () => [use("delete_tasks", { ids: [a!.id] })]
    const { ask, asked } = model(del(), [say("Fine")], del(), [say("Something else")], del(), [say("Gone")])
    await talk(ann, { text: "Delete the old one" }, ask)
    const first = (await chat()).confirm!
    expect(first.items).toEqual([{ kind: "delete", title: "Old", changes: {}, refused: false }])
    expect(await all(p.id)).toHaveLength(2)

    await talk(ann, { confirm: first.id, yes: false }, ask)
    expect((await chat()).entries.map((e) => e.kind)).toEqual(["user", "declined", "assistant"])

    await talk(ann, { text: "Do delete it" }, ask)
    // A yes to the earlier question doesn't go to this one.
    await expect(talk(ann, { confirm: first.id, yes: true }, ask)).rejects.toThrow("stale")
    await talk(ann, { text: "Wait, what is it about?" }, ask)
    expect(results(asked[3]!)[0]).toMatchObject({ is_error: true })
    expect(await all(p.id)).toHaveLength(2)

    await talk(ann, { text: "OK, delete" }, ask)
    const { id } = (await chat()).confirm!
    await talk(ann, { confirm: id, yes: true }, ask)
    expect((await all(p.id)).map((x) => x.title)).toEqual(["Keep"])
    await expect(talk(ann, { confirm: id, yes: true }, ask)).rejects.toThrow("stale")
  })

  it("asks before the sixth change of one question, however they are spread", async () => {
    const { p, tasks } = await setup(["1", "2", "3", "4", "5", "6"])
    const high = (from: number, to: number) => [use("update_tasks", { changes: tasks.slice(from, to).map((x) => ({ id: x.id, priority: "high" })) })]
    const { ask } = model(high(0, 3), high(3, 6), [say("Done")])
    await talk(ann, { text: "All high" }, ask)
    expect((await all(p.id)).filter((x) => x.priority === "high")).toHaveLength(3)
    const { confirm } = await chat()
    expect(confirm!.items).toHaveLength(3)
    expect(confirm!.items[0]).toEqual({ kind: "update", title: "4", changes: { priority: "high" } })
    await talk(ann, { confirm: confirm!.id, yes: true }, ask)
    expect((await all(p.id)).filter((x) => x.priority === "high")).toHaveLength(6)
  })

  it("counts subtasks, and shows a plan with names instead of ids", async () => {
    const { p, sections } = await setup()
    const { ask } = model([use("create_tasks", { tasks: [{ projectId: p.id, sectionId: sections[1]!.id, title: "Launch", assigneeId: "bob", dueOn: "2027-01-10", subtasks: ["a", "b", "c", "d", "e"] }] })], [say("Made")])
    await talk(ann, { text: "Plan the launch" }, ask)
    const { confirm } = await chat()
    expect(confirm!.items).toEqual([{ kind: "create", title: "Launch", changes: { project: "Website", assignee: "bob", section: "Doing", due: "2027-01-10", subtasks: "a, b, c, d, e" } }])
    await talk(ann, { confirm: confirm!.id, yes: true }, ask)
    expect(await all(p.id)).toHaveLength(6)
  })

  it("starts a project from a template, and asks first when it has many tasks", async () => {
    const { p } = await setup(["1", "2", "3", "4", "5"])
    const small = await t.run(() => saveAsTemplate(ann, p.id, { name: "Small" }))
    await t.run(() => createTask(ann, { projectId: p.id, title: "6", assigneeId: "bob", dueOn: "2026-01-05" }))
    const big = await t.run(() => saveAsTemplate(ann, p.id, { name: "Big" }))
    const from = (templateId: string, name: string, more = {}) => [use("create_project_from_template", { templateId, name, ...more })]
    const { ask, asked } = model(
      [use("list_workspace", {}), use("read_project", { id: big })],
      (q) => {
        const [space, read] = results(q).map((r) => JSON.parse(String(r["content"])))
        expect(space.projects.map((x: { name: string }) => x.name)).toEqual(["Website"])
        expect(space.templates).toEqual([{ id: big, name: "Big", team: null }, { id: small, name: "Small", team: null }])
        expect(read.template).toEqual({ tasks: 6, dates: true, assignees: true })
        return from(small, "Five")
      },
      from(big, "Six", { startOn: "2027-01-04" }),
      [say("Made")],
      from(p.id, "Wrong"),
      [use("save_project_as_template", { projectId: p.id, name: "Third" })],
      [say("Saved")],
    )
    await talk(ann, { text: "Start both" }, ask)
    expect((await chat()).entries.find((e) => e.kind === "did")).toMatchObject({ tool: "create_project_from_template", items: [{ title: "Five", failed: false }] })
    const { confirm } = await chat()
    expect(confirm!.items).toEqual([{ kind: "project", title: "Six", changes: { template: "Big", tasks: "6", start: "2027-01-04", assignees: true }, refused: false }])
    await talk(ann, { confirm: confirm!.id, yes: true }, ask)
    const six = (await t.run(() => listProjects(ann))).find((x) => x.name === "Six")!
    expect((await all(six.id)).find((x) => x.title === "6")).toMatchObject({ dueOn: "2027-01-04", assigneeId: "bob" })
    expect(await DB().prepare("SELECT count(*) AS n FROM notifications WHERE kind = 'project' AND mailed_at IS NULL").first("n")).toBe(0)

    // Only a template will do, and it says so; saving one works.
    await talk(ann, { text: "From the project, then save it" }, ask)
    const waiting = (await chat()).confirm!
    expect(waiting.items[0]!.refused).toBe(true)
    await talk(ann, { confirm: waiting.id, yes: true }, ask)
    expect(results(asked.at(-2)!)[0]).toMatchObject({ is_error: true, content: "This is not a template" })
    expect((await t.run(() => listProjects(ann, { template: true }))).map((x) => x.name)).toEqual(["Big", "Small", "Third"])
  })

  it("gives a viewer only tools that look, and a member no one else's tasks to delete", async () => {
    const { p, tasks: [a] } = await setup(["Ann's"])
    const looking = model([use("update_tasks", { changes: [{ id: a!.id, title: "Hacked" }] }), use("delete_tasks", { ids: [a!.id] })], [say("I can't")])
    await talk(eve, { text: "Rename it" }, looking.ask)
    expect((looking.asked[0]!.tools as { name: string }[]).map((x) => x.name)).toEqual(["list_workspace", "read_project", "search_tasks", "read_task"])
    expect(results(looking.asked[1]!).every((r) => r["is_error"])).toBe(true)

    const deleting = model([use("delete_tasks", { ids: [a!.id] })], [say("Not yours")])
    await talk(bob, { text: "Delete it" }, deleting.ask)
    const { confirm } = await chat(bob)
    expect(confirm!.items[0]!.refused).toBe(true)
    await talk(bob, { confirm: confirm!.id, yes: true }, deleting.ask)
    expect(await all(p.id)).toMatchObject([{ title: "Ann's" }])
    expect((await chat(bob)).entries.find((e) => e.kind === "did")).toMatchObject({ items: [{ failed: true }] })
  })

  it("tells the model what was wrong instead of stopping, and reads comments", async () => {
    const { tasks: [a, b] } = await setup(["One", "Two"])
    await t.run(() => addComment(bob, a!.id, "Call the printer"))
    const { ask, asked } = model([use("update_tasks", { changes: [{ id: a!.id, dueOn: "tomorrow" }] }), use("nonsense", {}), use("read_task", { id: a!.id })], [use("update_tasks", { changes: [{ id: "gone", done: true }, { id: b!.id, done: true }] })], [say("Half")])
    await talk(ann, { text: "Go" }, ask)
    const [wrong, unknown, read] = results(asked[1]!)
    expect(wrong).toMatchObject({ is_error: true })
    expect(unknown).toMatchObject({ is_error: true })
    expect(String(read!["content"])).toContain("Call the printer")
    expect(JSON.parse(String(results(asked[2]!)[0]!["content"])).done).toEqual([{ title: "gone", error: "No such task" }, { id: b!.id, title: "Two" }])
  })

  it("keeps a message when the model fails, runs one at a time and stops at the day's limit", async () => {
    await setup()
    await expect(talk(ann, { text: "Hello" }, model().ask)).rejects.toThrow("model")
    let release = () => {}
    const slow: Ask = () => new Promise((r) => (release = () => r({ content: [say("Hi")], stop_reason: "end_turn" })))
    const first = talk(ann, { text: "Again" }, slow)
    await expect.poll(async () => (await chat()).entries.length).toBe(2)
    await expect(talk(ann, { text: "Second tab" }, model([say("x")]).ask)).rejects.toThrow("busy")
    await t.run(() => clearChat(ann))
    release()
    await first
    expect((await chat()).entries).toHaveLength(3)

    // A cut-off or refused answer is not kept, and its tool calls don't run.
    for (const [stop_reason, reason] of [["max_tokens", "model"], ["refusal", "refusal"]] as const)
      await expect(talk(ann, { text: "Long" }, async () => ({ content: [use("delete_tasks", { ids: ["x"] })], stop_reason }))).rejects.toThrow(reason)

    await DB().prepare("UPDATE assistant_chats SET used = ?").bind(DAILY_LIMIT).run()
    await t.run(() => clearChat(ann))
    expect((await chat()).entries).toEqual([])
    await expect(talk(ann, { text: "More" }, model([say("x")]).ask)).rejects.toThrow("limit")
  })

  it("says so when it was cut off halfway through a change", async () => {
    const { tasks: [a] } = await setup(["One"])
    const cut: Message[] = [{ role: "user", content: [say("Go")] }, { role: "assistant", content: [use("update_tasks", { changes: [{ id: a!.id, done: true }] })] }]
    await t.run(() => updateTask(ann, a!.id, { done: true }))
    await DB().prepare("INSERT INTO assistant_chats (user_id, messages, state) VALUES ('ann', ?, 'running')").bind(JSON.stringify(cut)).run()
    const { ask, asked } = model([say("I'll check")])
    await talk(ann, { text: "And?" }, ask)
    expect(String(results(asked[0]!)[0]!["content"])).toContain("may be partly done")
  })
})

it("forgets ended sessions only", async () => {
  const add = (id: string, ends: number) => DB().prepare('INSERT INTO session (id, "expiresAt", token, "createdAt", "updatedAt", "userId") VALUES (?, ?, ?, 0, 0, ?)').bind(id, ends, id, "ann").run()
  await add("old", 1000)
  await add("new", 3000)
  await t.run(() => forgetEndedSessions(new Date(2000)))
  expect((await DB().prepare("SELECT id FROM session").all()).results).toEqual([{ id: "new" }])
})

it("links only to this app's own tasks and projects", () => {
  expect(parseText("- **Now**: [A](/tasks/a-1)\n\nSee [site](https://evil.example) [b](//evil.example) [c](/api/x)")).toEqual([
    { bullet: true, parts: [{ text: "Now", bold: true }, { text: ": " }, { text: "A", href: "/tasks/a-1" }] },
    { bullet: false, parts: [{ text: "See " }, { text: "site" }, { text: " " }, { text: "b" }, { text: " " }, { text: "c" }] },
  ])
})

it("needs a sign-in, and says when there is no model", async () => {
  expect((await call("/api/assistant", { method: "POST", json: { text: "Hi" } })).status).toBe(401)
  expect((await call("/api/assistant", { method: "DELETE" })).status).toBe(401)
  const viewer = await addUser("assistant-viewer@example.com", "viewer")
  expect((await call("/api/assistant", { method: "POST", json: { text: "Hi" }, cookie: viewer.cookie })).status).toBe(503)
  expect((await call("/api/assistant", { method: "DELETE", cookie: viewer.cookie })).status).toBe(204)
  const page = await call("/assistant", { cookie: viewer.cookie })
  expect(page.status).toBe(200)
  expect(page.text).toContain("The assistant isn&#x27;t connected here")
})
