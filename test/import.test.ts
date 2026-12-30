// The Asana import on a local D1: a made-up Asana behind `fetch`, and a CSV
// in the shape of Asana's export. No request leaves the machine.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createTestEnv, type TestEnv } from "void/testing"
import { asanaProjects, parseCsv, readAsanaCsv, readAsanaProject } from "../lib/asana.ts"
import { listAttachments } from "../lib/attachments.ts"
import { listFields } from "../lib/fields.ts"
import { copyFiles, saveImport } from "../lib/import.ts"
import { findTask, projectBoard, taskDetail, updateTask } from "../lib/tasks.ts"
import { claimImportedTasks } from "../lib/users.ts"

let t: TestEnv
const ann = { userId: "ann", role: "owner" }
const addUser = (id: string, name: string, email: string) =>
  (t.env as { DB: D1Database }).DB.prepare('INSERT INTO user (id, name, email, "emailVerified", "createdAt", "updatedAt", role) VALUES (?, ?, ?, 1, 0, 0, ?)').bind(id, name, email, "member").run()

beforeAll(async () => {
  t = await createTestEnv()
})
beforeEach(async () => {
  await t.reset()
  await addUser("ann", "Ann", "ann@example.com")
})
afterAll(() => t?.dispose())

const base = { completed: false, completed_at: null, created_at: "2026-01-02T10:00:00.000Z", start_on: null, due_on: null, assignee: null, notes: "", num_subtasks: 0 }
const inSection = (section: string) => ({ memberships: [{ project: { gid: "1" }, section: { gid: section } }] })

/** Asana's answers by path; lists come in pages of two. */
const fakeAsana = () => {
  const status = { gid: "70", resource_subtype: "enum" }
  const kinds = { gid: "71", resource_subtype: "multi_enum" }
  const settings: { gid: string; resource_subtype: string; name: string; enum_options?: { gid: string; name: string; color: string; enabled?: boolean }[] }[] = [
    { ...status, name: "Status", enum_options: [{ gid: "701", name: "Open", color: "yellow-orange", enabled: true }, { gid: "702", name: "Old", color: "red", enabled: false }, { gid: "703", name: "Gone", color: "red", enabled: false }] },
    { ...kinds, name: "Kind", enum_options: [{ gid: "711", name: "Web", color: "aqua" }, { gid: "712", name: "Mail", color: "none" }] },
    { gid: "72", resource_subtype: "number", name: "Hours" },
    { gid: "73", resource_subtype: "date", name: "Live on" },
    { gid: "74", resource_subtype: "people", name: "Reviewer" },
  ]
  const values = [
    { ...status, enum_value: { gid: "701" }, display_value: "Open" },
    { ...kinds, multi_enum_values: [{ gid: "712" }, { gid: "711" }], display_value: "Mail, Web" },
    { gid: "72", resource_subtype: "number", number_value: 1.5, display_value: "1.5" },
    { gid: "73", resource_subtype: "date", date_value: { date: "2026-04-01" }, display_value: "2026-04-01" },
    { gid: "74", resource_subtype: "people", display_value: "Ann A., Bob" },
    { gid: "99", resource_subtype: "text", text_value: "of another project" },
  ]
  const lists: Record<string, object[]> = {
    "/workspaces": [{ gid: "9", name: "Acme" }],
    "/projects": [{ gid: "1", name: "Website" }, { gid: "2", name: "Other" }, { gid: "3", name: "Third" }],
    "/projects/1/sections": [{ gid: "11", name: "Backlog" }, { gid: "12", name: "Live" }],
    "/projects/1/tasks": [
      { ...base, gid: "100", name: "Design", ...inSection("11"), due_on: "2026-03-01", tags: [{ name: "Urgent" }], assignee: { name: "Ann A.", email: "Ann@Example.com" }, followers: [{ name: "Cat", email: "cat@example.com" }, { name: "Bob", email: "bob@example.com" }], num_subtasks: 1, custom_fields: values },
      { ...base, gid: "101", name: "Build", ...inSection("11"), assignee: { name: "Bob", email: "bob@example.com" }, custom_fields: [{ ...status, enum_value: { gid: "702" } }] },
      { ...base, gid: "102", name: "Launch", ...inSection("12"), completed: true, completed_at: "2026-02-01T00:00:00.000Z" },
    ],
    "/tasks/100/subtasks": [{ ...base, gid: "110", name: "Logo", num_subtasks: 1 }],
    "/tasks/110/subtasks": [{ ...base, gid: "111", name: "Colours" }],
    "/attachments?parent=100": [
      { gid: "900", name: "logo.png", resource_subtype: "asana", size: 4, permanent_url: "https://app.asana.com/file/900", created_at: base.created_at },
      { gid: "901", name: "Plan", resource_subtype: "gdrive", view_url: "https://drive.google.com/plan" },
      { gid: "902", name: "Bad", resource_subtype: "external", view_url: "javascript:alert(1)" },
    ],
    "/attachments?parent=111": [{ gid: "903", name: "gone.txt", resource_subtype: "asana", size: 9, permanent_url: "https://app.asana.com/file/903" }],
    "/tasks/100/stories": [
      { gid: "500", type: "system", text: "Ann changed the due date", created_at: base.created_at, created_by: null },
      { gid: "501", type: "comment", text: "Nice", created_at: base.created_at, created_by: { name: "Bob", email: "bob@example.com" } },
    ],
  }
  const seen = { tokens: new Set<string>(), hosts: new Set<string>(), limited: 0, waits: [] as number[], downloads: [] as (string | null)[] }
  const gone = new Set(["903"])
  const fetch = async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input))
    const token = new Headers(init?.headers).get("authorization") ?? ""
    if (url.host === "files.example") {
      seen.downloads.push(token || null)
      return gone.has(url.pathname.slice(1)) ? new Response("no", { status: 403 }) : new Response("data", { headers: { "content-type": "binary/octet-stream" } })
    }
    seen.tokens.add(token)
    seen.hosts.add(url.host)
    if (token !== "Bearer good-token-123") return Response.json({}, { status: 401 })
    if (!seen.limited++) return Response.json({}, { status: 429, headers: { "retry-after": "7" } })
    const path = url.pathname.replace("/api/1.0", "")
    if (path === "/projects/1") return Response.json({ data: { name: "Website", notes: "The new site", color: "dark-pink", custom_field_settings: settings.map((custom_field) => ({ custom_field })) } })
    const file = /^\/attachments\/(\d+)$/.exec(path)
    if (file) return Response.json({ data: { download_url: `https://files.example/${file[1]}` } })
    const offset = Number(url.searchParams.get("offset") ?? 0)
    const list = lists[path === "/attachments" ? `${path}?parent=${url.searchParams.get("parent")}` : path] ?? []
    return Response.json({ data: list.slice(offset, offset + 2), next_page: offset + 2 < list.length ? { offset: String(offset + 2) } : null })
  }
  return { lists, settings, seen, gone, options: { fetch: fetch as typeof globalThis.fetch, sleep: async (ms: number) => seen.waits.push(ms) } }
}
const all = { completed: true, comments: true, files: true }
const token = "good-token-123"

describe("Asana's API", () => {
  it("lists projects by workspace, over pages, and waits when Asana says so", async () => {
    const asana = fakeAsana()
    expect(await asanaProjects(token, asana.options)).toEqual([{ name: "Acme", projects: [{ gid: "1", name: "Website" }, { gid: "2", name: "Other" }, { gid: "3", name: "Third" }] }])
    expect(asana.seen.waits).toEqual([7000])
    expect([...asana.seen.hosts]).toEqual(["app.asana.com"])
  })

  it("says when the token is wrong", async () => {
    await expect(asanaProjects("wrong-token-1", fakeAsana().options)).rejects.toMatchObject({ status: 422, message: "Asana refused this token" })
  })

  it("brings over sections, tasks, nested subtasks, people, dates and comments", async () => {
    const source = await readAsanaProject(token, "1", all, fakeAsana().options)
    const result = await t.run(() => saveImport(ann, source))
    expect(result).toMatchObject({ name: "Website", tasks: 5, comments: 1, skipped: 0, unmatched: ["Bob"] })

    const board = await t.run(() => projectBoard(ann, result.projectId, { done: true }))
    expect(board.map((s) => [s.name, s.tasks.map((x) => x.title)])).toEqual([["Backlog", ["Design", "Build"]], ["Live", ["Launch"]]])
    expect(board[0]!.tasks).toMatchObject([{ assignee: "Ann", dueOn: "2026-03-01", subtasks: 1, comments: 1 }, { assignee: "Bob" }])
    expect(board[1]!.tasks[0]!.done).toBe(true)

    const design = await t.run(async () => taskDetail(ann, (await findTask(ann, board[0]!.tasks[0]!.id))!))
    expect(design).toMatchObject({ assigneeId: "ann", project: { color: "pink" }, comments: [{ author: "Bob", body: "Nice", createdAt: Date.parse(base.created_at) }], subtasks: [{ title: "Logo", subtasks: 1 }] })
  })

  it("leaves out finished tasks and comments when not asked for", async () => {
    const source = await readAsanaProject(token, "1", { completed: false, comments: false, files: false }, fakeAsana().options)
    expect(source.tasks.map((x) => x.title)).toEqual(["Design", "Build", "Logo", "Colours"])
    expect(source.tasks.flatMap((x) => x.comments)).toEqual([])
  })

  it("adds only what is new the second time and keeps changes made here", async () => {
    const asana = fakeAsana()
    const first = await t.run(async () => saveImport(ann, await readAsanaProject(token, "1", all, asana.options)))
    await (t.env as { DB: D1Database }).DB.prepare("UPDATE tasks SET title = 'Design v2' WHERE asana_gid = '100'").run()
    asana.lists["/projects/1/tasks"]!.push({ ...base, gid: "103", name: "Test", ...inSection("11") })
    asana.lists["/tasks/101/stories"] = [{ gid: "502", type: "comment", text: "On it", created_at: base.created_at, created_by: null }]

    const again = await t.run(async () => saveImport(ann, await readAsanaProject(token, "1", all, asana.options)))
    expect(again).toMatchObject({ projectId: first.projectId, tasks: 1, comments: 1, skipped: 5 })
    const board = await t.run(() => projectBoard(ann, first.projectId, { done: true }))
    expect(board.map((s) => s.tasks.map((x) => x.title))).toEqual([["Design v2", "Build", "Test"], ["Launch"]])
  })

  it("brings over the project's custom fields, and later new ones and new options", async () => {
    const asana = fakeAsana()
    const run = () => t.run(async () => saveImport(ann, await readAsanaProject(token, "1", all, asana.options)))
    const { projectId } = await run()
    const shown = async () => (await t.run(() => projectBoard(ann, projectId, { done: true }))).flatMap((s) => s.tasks).map((x) => [x.title, x.chips.map((c) => `${c.field}: ${c.text}`)])
    expect((await t.run(() => listFields(ann, projectId))).map((f) => [f.name, f.kind, f.options.map((o) => `${o.name} ${o.color}`)])).toEqual([
      ["Status", "select", ["Open orange", "Old red"]],
      ["Kind", "multi", ["Web teal", "Mail gray"]],
      ["Hours", "number", []],
      ["Live on", "date", []],
      ["Reviewer", "text", []],
    ])
    expect(await shown()).toEqual([["Design", ["Status: Open", "Kind: Web", "Kind: Mail"]], ["Build", ["Status: Old"]], ["Launch", []]])
    const design = (await t.run(() => projectBoard(ann, projectId))).flatMap((s) => s.tasks)[0]!
    expect((await t.run(async () => taskDetail(ann, (await findTask(ann, design.id))!))).fields.map((f) => f.value)).toEqual(["701", ["711", "712"], 1.5, "2026-04-01", "Ann A., Bob"])

    // Emptied here stays empty; a new option and a new field come along.
    const [status] = await t.run(() => listFields(ann, projectId))
    await t.run(() => updateTask(ann, design.id, { fields: { [status!.id]: null } }))
    asana.settings[0]!.enum_options!.push({ gid: "704", name: "New", color: "green", enabled: true })
    asana.settings.push({ gid: "75", resource_subtype: "enum", name: "Size", enum_options: [{ gid: "751", name: "Big", color: "blue" }] })
    Object.assign(asana.lists["/projects/1/tasks"]![1]!, { custom_fields: [{ gid: "75", resource_subtype: "enum", enum_value: { gid: "751" } }] })
    asana.lists["/projects/1/tasks"]!.push({ ...base, gid: "103", name: "Test", ...inSection("11"), custom_fields: [{ gid: "70", resource_subtype: "enum", enum_value: { gid: "704" } }] })
    expect(await run()).toMatchObject({ tasks: 1, skipped: 5 })
    expect(await shown()).toEqual([["Design", ["Kind: Web", "Kind: Mail"]], ["Build", ["Status: Old", "Size: Big"]], ["Test", ["Status: New"]], ["Launch", []]])
  })

  it("copies the files after the tasks, and leaves a link for what can't be copied", async () => {
    const asana = fakeAsana()
    const { projectId } = await t.run(async () => saveImport(ann, await readAsanaProject(token, "1", all, asana.options)))
    const design = (await t.run(() => projectBoard(ann, projectId))).flatMap((s) => s.tasks)[0]!
    expect(design.files).toBe(2)
    const files = async () => (await t.run(() => listAttachments(ann, design.id))).map((f) => [f.name, f.link, f.preview, f.href.startsWith("/api/") || f.href])
    expect(await files()).toEqual([["logo.png", true, false, "https://app.asana.com/file/900"], ["Plan", true, false, "https://drive.google.com/plan"]])

    const copy = (key = token) => t.run(() => copyFiles(ann, { token: key, projectId, after: null }, asana.options))
    await expect(copy("wrong-token-1")).rejects.toMatchObject({ status: 422 })
    expect(await copy()).toEqual({ copied: 1, failed: 1, next: null })
    expect(await files()).toEqual([["logo.png", false, true, true], ["Plan", true, false, "https://drive.google.com/plan"]])
    // The token is for Asana's API, not for where the files are.
    expect(asana.seen.downloads).toEqual([null, null])

    // Again: nothing double, and what failed is tried once more.
    asana.gone.clear()
    await t.run(async () => saveImport(ann, await readAsanaProject(token, "1", all, asana.options)))
    expect(await copy()).toEqual({ copied: 1, failed: 0, next: null })
    expect((await files()).length).toBe(2)
  })

  it("gives someone their imported tasks once they have an account", async () => {
    const { projectId } = await t.run(async () => saveImport(ann, await readAsanaProject(token, "1", all, fakeAsana().options)))
    await addUser("bob", "Bob B.", "Bob@example.com")
    await t.run(() => claimImportedTasks({ id: "bob", email: "Bob@example.com" }))
    const board = await t.run(() => projectBoard(ann, projectId, { assignee: "bob" }))
    expect(board.flatMap((s) => s.tasks)).toMatchObject([{ title: "Build", assignee: "Bob B." }])
  })
})

describe("Asana's CSV", () => {
  const header = "Task ID,Created At,Completed At,Last Modified,Name,Section/Column,Assignee,Assignee Email,Start Date,Due Date,Tags,Notes,Projects,Parent task"

  it("is read with quotes, commas and line breaks", () => {
    expect(parseCsv('\uFEFFa,"b, ""c""\r\nd",\r\n\r\ne,f,g')).toEqual([["a", 'b, "c"\r\nd', ""], ["e", "f", "g"]])
  })

  it("becomes a project with sections and subtasks", async () => {
    const csv = [
      header,
      '200,2026-01-01,,2026-01-02,Plan,To do,Ann,ann@example.com,2026-01-05,2026-01-09,,"Line 1\nLine 2",Trip,',
      "201,2026-01-01,2026-01-03,2026-01-03,Book hotel,,,,,,,,,Plan",
      "202,2026-01-01,,2026-01-02,Pack,Later,,,,not a date,,,Trip,",
    ].join("\r\n")
    const result = await t.run(() => saveImport(ann, readAsanaCsv("Trip", csv)))
    expect(result).toMatchObject({ name: "Trip", tasks: 3, skipped: 0, unmatched: [] })
    const board = await t.run(() => projectBoard(ann, result.projectId, { done: true }))
    expect(board.map((s) => [s.name, s.tasks.map((x) => x.title)])).toEqual([["To do", ["Plan"]], ["Later", ["Pack"]]])
    expect(board[0]!.tasks[0]).toMatchObject({ assignee: "Ann", dueOn: "2026-01-09", subtasks: 1, subtasksDone: 1 })
    expect(board[1]!.tasks[0]!.dueOn).toBeNull()
  })

  it("makes fields of the columns it doesn't know", async () => {
    const csv = [`${header},Status,Remark,Empty`, "1,,,,A,,,,,,,,,,Open,Call first,", "2,,,,B,,,,,,,,,,Open,,", "3,,,,C,,,,,,,,,,Closed,,"].join("\n")
    const { projectId } = await t.run(() => saveImport(ann, readAsanaCsv("Fields", csv)))
    expect((await t.run(() => listFields(ann, projectId))).map((f) => [f.name, f.kind, f.options.map((o) => o.name)])).toEqual([["Status", "select", ["Open", "Closed"]], ["Remark", "text", []]])
    expect((await t.run(() => projectBoard(ann, projectId))).flatMap((s) => s.tasks).map((x) => x.chips.map((c) => c.text))).toEqual([["Open"], ["Open"], ["Closed"]])
  })

  it("takes a big project in one go", async () => {
    const rows = Array.from({ length: 3000 }, (_, i) => `${1000 + i},2026-01-01,,,Task ${i},S${i % 4},,,,,,"${"note ".repeat(60)}",,`)
    const result = await t.run(() => saveImport(ann, readAsanaCsv("Big", [header, ...rows].join("\n"))))
    expect(result.tasks).toBe(3000)
    expect((await t.run(() => projectBoard(ann, result.projectId))).map((s) => s.tasks.length)).toEqual([750, 750, 750, 750])
  })

  it("is refused when it isn't one", () => {
    expect(() => readAsanaCsv("x", "a,b\n1,2")).toThrow("no Name column")
  })
})
