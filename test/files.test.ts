// Files with a task, through the built Worker and a local bucket.
import { describe, expect, it } from "vitest"
import { addUser, call, owner, project, rows, stored, task, visible } from "./harness.ts"

type By = { cookie: string }
const send = (by: By, taskId: string, name: string, body: string, type = "text/plain") =>
  call(`/api/tasks/${taskId}/attachments?${new URLSearchParams({ name })}`, { method: "POST", body, cookie: by.cookie, headers: { "content-type": type } })
const file = (by: By, taskId: string, id: string, method = "GET") => call(`/api/tasks/${taskId}/attachments/${id}`, { method, cookie: by.cookie })
const key = (id: string) => `attachments/${id}`

describe("files", () => {
  it("come back as they were sent, under their own name", async () => {
    const ann = await owner()
    const p = await project(ann, "Files")
    const a = await task(ann, p.id, "A")
    const sent = await send(ann, a.id, 'Offerte "2026" é/1.txt', "Hello")
    expect(sent.status).toBe(201)
    expect(sent.body).toMatchObject({ name: 'Offerte "2026" é_1.txt', size: 5 })
    const got = await file(ann, a.id, sent.body.id)
    expect(got.text).toBe("Hello")
    expect(got.headers.get("content-disposition")).toBe("attachment; filename=\"Offerte _2026_ __1.txt\"; filename*=UTF-8''Offerte%20%222026%22%20%C3%A9_1.txt")
    expect((await send(ann, a.id, "empty.txt", "")).body).toMatchObject({ size: 0 })
    const page = await call(`/projects/${p.id}?task=${a.id}`, { cookie: ann.cookie })
    expect(visible(page.text)).toContain('Offerte "2026" é_1.txt'.replaceAll('"', page.text.includes("&quot;2026") ? "&quot;" : '"'))
    expect(page.text).toContain('title="2 files"')
  })

  it("never run as a page here: only images and PDFs open in the browser", async () => {
    const ann = await owner()
    const a = await task(ann, (await project(ann, "Types")).id, "A")
    const how = async (name: string, type: string) => {
      const { headers } = await file(ann, a.id, (await send(ann, a.id, name, "<script>alert(1)</script>", type)).body.id)
      expect(headers.get("x-content-type-options")).toBe("nosniff")
      return [headers.get("content-type"), headers.get("content-disposition")!.split(";")[0]]
    }
    for (const [name, type] of [["a.html", "text/html"], ["a.svg", "image/svg+xml"], ["a.png", "text/html; charset=utf-8"]] as const) expect(await how(name, type), name).toEqual(["application/octet-stream", "attachment"])
    expect(await how("a.png", "image/png")).toEqual(["image/png", "inline"])
    expect(await how("a.pdf", "application/octet-stream")).toEqual(["application/pdf", "inline"])
  })

  it("are refused when too big", async () => {
    const ann = await owner()
    const a = await task(ann, (await project(ann, "Big")).id, "A")
    expect((await send(ann, a.id, "big.zip", "x".repeat(100_000_001), "application/zip")).status).toBe(413)
    expect((await call(`/api/tasks/${a.id}/attachments`, { cookie: ann.cookie })).body).toEqual([])
  })

  it("can be read by all, added by members and deleted by who added them or an admin", async () => {
    const ann = await owner()
    const bob = await addUser("files-bob@example.com", "member")
    const cat = await addUser("files-cat@example.com", "member")
    const eve = await addUser("files-eve@example.com", "viewer")
    const p = await project(ann, "Rights")
    const a = await task(ann, p.id, "A")
    const b = await task(ann, p.id, "B")
    const { id } = (await send(bob, a.id, "x.txt", "x")).body
    expect((await file(eve, a.id, id)).text).toBe("x")
    expect((await file({ cookie: "" }, a.id, id)).status).toBe(401)
    expect((await file(ann, b.id, id)).status).toBe(404)
    expect((await send(eve, a.id, "y.txt", "y")).status).toBe(403)
    for (const by of [cat, eve]) expect((await file(by, a.id, id, "DELETE")).status).toBe(403)
    expect(await stored()).toContain(key(id))
    expect((await call(`/tasks/${a.id}?deleteFile`, { method: "POST", json: { id }, cookie: bob.cookie })).status).toBe(303)
    expect(await stored()).not.toContain(key(id))
    const other = (await send(bob, a.id, "z.txt", "z")).body.id
    expect((await file(ann, a.id, other, "DELETE")).status).toBeLessThan(300)
  })

  it("leave the bucket with their task, its subtasks or the project", async () => {
    const ann = await owner()
    const p = await project(ann, "Gone")
    const a = await task(ann, p.id, "A")
    const sub = await task(ann, p.id, "Sub", { parentId: a.id })
    const keep = await task(ann, p.id, "Keep")
    const [one, two, three] = await Promise.all([a, sub, keep].map(async (x) => key((await send(ann, x.id, "f.txt", "f")).body.id)))
    await call(`/api/tasks/${a.id}`, { method: "DELETE", cookie: ann.cookie })
    let left = await stored()
    expect([one, two, three].map((k) => left.includes(k!))).toEqual([false, false, true])
    await call(`/api/projects/${p.id}`, { method: "DELETE", cookie: ann.cookie })
    left = await stored()
    expect(left).not.toContain(three)
    expect(await rows("SELECT * FROM attachments WHERE task_id = ?", keep.id)).toEqual([])
  })
})
