// A project's own fields and their values on tasks, through the built Worker.
import { describe, expect, it } from "vitest"
import { addUser, call, owner, project, rows, task, visible } from "./harness.ts"

type By = { cookie: string }
interface Field { id: string; name: string; kind: string; options: { id: string; name: string; color: string }[] }
const act = (by: By, path: string, json: object) => call(path, { method: "POST", json, cookie: by.cookie })
const patch = (by: By, id: string, fields: object) => call(`/api/tasks/${id}`, { method: "PATCH", json: { fields }, cookie: by.cookie })
const fieldsOf = async (by: By, id: string) => (await call(`/api/projects/${id}`, { cookie: by.cookie })).body.fields as Field[]
const values = async (by: By, id: string) => (await call(`/api/tasks/${id}`, { cookie: by.cookie })).body.fields
const add = async (by: By, projectId: string, name: string, kind: string, options: string[] = [], onCard = true) => {
  expect((await act(by, `/projects/${projectId}?addField`, { name, kind, onCard, options: options.map((o) => ({ name: o, color: "green" })) })).status).toBe(303)
  return (await fieldsOf(by, projectId)).at(-1)!
}

describe("custom fields", () => {
  it("hold a value of their kind on a task, and refuse any other", async () => {
    const ann = await owner()
    const p = await project(ann, "Kinds")
    const status = await add(ann, p.id, "Status", "select", ["Open", "Closed"])
    const areas = await add(ann, p.id, "Areas", "multi", ["Web", "Mail"])
    const hours = await add(ann, p.id, "Hours", "number")
    const live = await add(ann, p.id, "Live on", "date")
    const remark = await add(ann, p.id, "Remark", "text")
    const a = await task(ann, p.id, "A", { fields: { [status.id]: status.options[0]!.id, [hours.id]: 1.5 } })
    const ids = areas.options.map((o) => o.id)
    expect((await patch(ann, a.id, { [areas.id]: ids, [live.id]: "2026-12-31", [remark.id]: " Hi " })).status).toBe(200)
    const full = { [status.id]: status.options[0]!.id, [areas.id]: expect.arrayContaining(ids), [hours.id]: 1.5, [live.id]: "2026-12-31", [remark.id]: "Hi" }
    expect(await values(ann, a.id)).toEqual(full)

    const other = await add(ann, (await project(ann, "Other")).id, "Status", "select", ["Open"])
    for (const wrong of [{ [status.id]: "Open" }, { [status.id]: ids }, { [areas.id]: ["x"] }, { [hours.id]: "2" }, { [live.id]: "2026-02-31" }, { [remark.id]: 3 }, { [other.id]: other.options[0]!.id }])
      expect((await patch(ann, a.id, { [remark.id]: "changed", ...wrong })).status, JSON.stringify(wrong)).toBe(422)
    expect(await values(ann, a.id)).toEqual(full)

    await patch(ann, a.id, { [status.id]: null, [areas.id]: [], [hours.id]: 0 })
    expect(await values(ann, a.id)).toEqual({ ...full, [status.id]: null, [areas.id]: [], [hours.id]: 0 })
  })

  it("show on the list and in the task, and filter it", async () => {
    const ann = await owner()
    const p = await project(ann, "Shown")
    const status = await add(ann, p.id, "Status", "select", ["Waiting", "Running"])
    const secret = await add(ann, p.id, "Remark", "text", [], false)
    const a = await task(ann, p.id, "First", { fields: { [status.id]: status.options[0]!.id, [secret.id]: "Only inside" } })
    await task(ann, p.id, "Second", { fields: { [status.id]: status.options[1]!.id } })
    const page = async (q: string) => (await call(`/projects/${p.id}?${q}`, { cookie: ann.cookie })).text
    expect(await page("")).toContain('title="Status: Waiting"')
    expect(visible(await page("view=board"))).not.toContain("Only inside")
    expect(await page(`task=${a.id}`)).toContain('value="Only inside"')
    const filtered = visible(await page(`field=${status.id}:${status.options[1]!.id}`))
    expect(filtered).toContain("Second")
    expect(filtered).not.toContain("First")
  })

  it("can be renamed, moved and deleted, and drop only the values of options that go", async () => {
    const ann = await owner()
    const p = await project(ann, "Changed")
    const status = await add(ann, p.id, "Status", "select", ["Open", "Closed"])
    const hours = await add(ann, p.id, "Hours", "number")
    const [open, closed] = status.options
    const a = await task(ann, p.id, "A", { fields: { [status.id]: open!.id, [hours.id]: 2 } })
    const b = await task(ann, p.id, "B", { fields: { [status.id]: closed!.id } })
    const edit = (options: object[]) => act(ann, `/projects/${p.id}?updateField`, { id: status.id, name: "State", onCard: true, options })
    for (const wrong of [[], [{ name: "x", color: "red" }, { name: "X", color: "red" }]]) expect((await edit(wrong)).status).toBe(422)
    expect((await edit([{ id: open!.id, name: "Doing", color: "blue" }, { name: "New", color: "red" }])).status).toBe(303)
    expect(await values(ann, a.id)).toEqual({ [status.id]: open!.id, [hours.id]: 2 })
    expect(await values(ann, b.id)).toEqual({ [status.id]: null, [hours.id]: null })

    await act(ann, `/projects/${p.id}?moveField`, { id: hours.id, by: -1 })
    expect((await fieldsOf(ann, p.id)).map((f) => f.name)).toEqual(["Hours", "State"])
    expect((await act(ann, `/projects/${p.id}?deleteField`, { id: hours.id })).status).toBe(303)
    expect(await values(ann, a.id)).toEqual({ [status.id]: open!.id })
    expect(await rows("SELECT * FROM task_field_values WHERE field_id = ?", hours.id)).toEqual([])
  })

  it("go along to the next one of a repeating task", async () => {
    const ann = await owner()
    const p = await project(ann, "Repeats")
    const status = await add(ann, p.id, "Status", "select", ["Open"])
    const a = await task(ann, p.id, "Weekly", { dueOn: "2026-12-24", repeat: "weekly", fields: { [status.id]: status.options[0]!.id } })
    await call(`/api/tasks/${a.id}`, { method: "PATCH", json: { done: true }, cookie: ann.cookie })
    const next = (await call(`/api/projects/${p.id}`, { cookie: ann.cookie })).body.sections.flatMap((s: any) => s.tasks).find((x: any) => !x.done)
    expect(next).toMatchObject({ title: "Weekly", chips: [{ field: "Status", text: "Open" }] })
  })

  it("are only for who may change the project, and only through their own project", async () => {
    const ann = await owner()
    const eve = await addUser("fields-viewer@example.com", "viewer")
    const p = await project(ann, "Closed")
    const elsewhere = await project(ann, "Elsewhere")
    const f = await add(ann, p.id, "Status", "select", ["Open"])
    const body = { id: f.id, name: "Mine", kind: "text", onCard: true, options: [], by: 1 }
    for (const action of ["addField", "updateField", "moveField", "deleteField"]) expect((await act(eve, `/projects/${p.id}?${action}`, body)).status, action).toBe(403)
    for (const action of ["updateField", "moveField", "deleteField"]) expect((await act(ann, `/projects/${elsewhere.id}?${action}`, body)).status, action).toBe(404)
    const a = await task(ann, p.id, "A")
    expect((await patch(eve, a.id, { [f.id]: f.options[0]!.id })).status).toBe(403)
    expect((await fieldsOf(eve, p.id)).map((x) => x.name)).toEqual(["Status"])
  })
})
