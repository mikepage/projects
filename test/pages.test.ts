// The server-rendered pages: sign-in redirects, roles in loaders and
// actions, translations, and no ids in what they render.
import { describe, expect, it } from "vitest"
import { i18n } from "../src/messages.ts"
import { addUser, call, owner, project, task, visible } from "./harness.ts"

const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const nl = { "accept-language": "nl-NL,nl;q=0.9,en;q=0.5" }

describe("pages", () => {
  it("send anonymous visitors to sign-in and back, and close sign-up after the first user", async () => {
    expect((await call("/")).headers.get("location")).toBe("/sign-in")
    expect((await call("/tasks?q=milk")).headers.get("location")).toBe("/sign-in?next=%2Ftasks%3Fq%3Dmilk")
    expect(visible((await call("/sign-in")).text)).toContain("No account yet?")
    expect((await call("/sign-up")).status).toBe(200)

    await owner()
    expect(visible((await call("/sign-in")).text)).not.toContain("No account yet?")
    expect((await call("/sign-up")).headers.get("location")).toBe("/sign-in")
  })

  it("render projects and tasks by name, never by id", async () => {
    const ann = await owner()
    const p = await project(ann, "New website")
    const call1 = await task(ann, p.id, "Call Paige", { notes: "About the renewal", assigneeId: ann.id, dueOn: "2026-12-24" })
    await task(ann, p.id, "Find her number", { parentId: call1.id })
    await call(`/api/tasks/${call1.id}/comments`, { method: "POST", json: { body: "Left a message" }, cookie: ann.cookie })
    const url = `/projects/${p.id}`

    for (const [path, ...expected] of [
      ["/tasks", "My tasks", "Call Paige", "New website"],
      ["/projects", "New website", "0 of 1 done"],
      [url, "To do", "Call Paige", "0/1"],
      [`${url}?view=board`, "Doing", "Call Paige"],
      [`${url}?view=calendar&month=2026-12`, "December 2026", "Call Paige"],
      [`${url}?task=${call1.id}`, "Find her number", "Left a message", "About the renewal"],
      [`/tasks/${call1.id}`, "Find her number", "Left a message", "Created by owner"],
      ["/import", "Import from Asana"],
      ["/settings", "owner@example.com"],
    ] as const) {
      const page = await call(path, { cookie: ann.cookie })
      expect(page.status, path).toBe(200)
      const text = visible(page.text)
      for (const part of expected) expect(text, path).toContain(part)
      expect(text.match(uuid), path).toBeNull()
    }
    expect(visible((await call(`${url}?q=nothing`, { cookie: ann.cookie })).text)).toContain("No tasks match these filters")
    // A calendar for another month doesn't have it, and nonsense in the URL falls back.
    expect(visible((await call(`${url}?view=calendar&month=2026-03`, { cookie: ann.cookie })).text)).not.toContain("Call Paige")
    expect((await call(`${url}?view=x&month=2026-99&done=maybe`, { cookie: ann.cookie })).status).toBe(200)
  })

  it("add, move, finish and delete tasks through the pages' actions, and go back where they came from", async () => {
    const bea = await addUser("pages-actions@example.com", "member")
    const p = await project(bea)
    const [todo, doing] = p.sections
    const post = (path: string, json: object, referer?: string) => call(path, { method: "POST", json, cookie: bea.cookie, headers: referer ? { referer: `http://localhost:8787${referer}` } : {} })
    const board = async () => (await call(`/api/projects/${p.id}`, { cookie: bea.cookie })).body.sections.map((x: { tasks: { title: string }[] }) => x.tasks.map((t) => t.title))

    for (const title of ["A", "B", "C"]) expect((await post(`/projects/${p.id}?task`, { title, sectionId: todo.id })).status).toBe(303)
    expect(await board()).toEqual([["A", "B", "C"], [], []])
    const [a, b, c] = (await call(`/api/projects/${p.id}`, { cookie: bea.cookie })).body.sections[0].tasks

    const from = `/projects/${p.id}?view=board&task=${a.id}`
    const moved = await post(`/tasks/${c.id}?move`, { sectionId: todo.id, beforeId: a.id }, from)
    expect(moved.headers.get("location")).toBe(from)
    await post(`/tasks/${b.id}?move`, { sectionId: doing.id, beforeId: null })
    expect(await board()).toEqual([["C", "A"], ["B"], []])
    // Many moves into the same gap: the order holds when the space between two runs out.
    for (let i = 0; i < 60; i++) await post(`/tasks/${i % 2 ? c.id : b.id}?move`, { sectionId: todo.id, beforeId: a.id })
    expect(await board()).toEqual([["B", "C", "A"], [], []])

    // Another site's page is no place to go back to.
    const away = await call(`/tasks/${a.id}?update`, { method: "POST", json: { done: true }, cookie: bea.cookie, headers: { referer: "https://evil.example/x" } })
    expect(away.headers.get("location")).toBe(`/tasks/${a.id}`)
    expect(visible((await call(`/projects/${p.id}`, { cookie: bea.cookie })).text)).not.toMatch(/\bA\b/)

    const gone = await post(`/tasks/${a.id}?delete`, {}, from)
    expect(gone.headers.get("location")).toBe(`/projects/${p.id}?view=board`)

    // Deleting a section keeps its tasks, after those next to it.
    await post(`/tasks/${b.id}?move`, { sectionId: doing.id, beforeId: null })
    expect((await post(`/projects/${p.id}?deleteSection`, { id: todo.id })).status).toBe(303)
    expect(await board()).toEqual([["B", "C"], []])
  })

  it("answer 404 for a missing task and keep a viewer's pages read-only", async () => {
    const ann = await owner()
    const p = await project(ann)
    const shared = await task(ann, p.id, "Shared")
    expect((await call("/tasks/no-such-task", { cookie: ann.cookie })).status).toBe(404)
    expect((await call("/projects/no-such-project", { cookie: ann.cookie })).status).toBe(404)

    const viewer = await addUser("pages-viewer@example.com", "viewer")
    expect((await call(`/tasks/${shared.id}`, { cookie: viewer.cookie })).status).toBe(200)
    const page = (await call(`/projects/${p.id}`, { cookie: viewer.cookie })).text
    expect(visible(page)).toContain("Shared")
    expect(page).not.toContain("Add task…")
    expect(visible((await call("/projects", { cookie: viewer.cookie })).text)).not.toContain("New project")
    expect((await call(`/tasks/${shared.id}?update`, { method: "POST", json: { done: true }, cookie: viewer.cookie })).status).toBe(403)
    expect((await call("/import", { cookie: viewer.cookie })).status).toBe(403)
    expect((await call("/import?csv", { method: "POST", json: { name: "x", csv: "Name\ny" }, cookie: viewer.cookie })).status).toBe(403)

    // Users show to everyone, but only owners and admins get Edit and the ids (the handle to change them).
    const viewers = (await call("/settings", { cookie: viewer.cookie })).text
    expect(visible(viewers)).toContain("pages-viewer@example.com")
    expect(visible(viewers)).not.toContain("Add user")
    expect(visible(viewers)).not.toContain("Edit")
    expect(viewers).not.toContain(viewer.id)
    const owners = (await call("/settings", { cookie: ann.cookie })).text
    expect(visible(owners)).toContain("Add user")
    expect(visible(owners)).toContain("Edit")
    expect(owners).toContain(viewer.id)
    expect(visible(owners).match(uuid)).toBeNull()
  })

  it("ask for a password from the link, and say when the link is bad", async () => {
    expect(visible((await call("/reset-password?token=abc")).text)).toContain("Set password")
    expect(visible((await call("/reset-password?error=INVALID_TOKEN")).text)).toContain("This link was used or has expired.")
  })
})

describe("translations", () => {
  it("are complete", () => {
    expect(i18n.missing()).toEqual({ nl: [] })
  })

  it("follow the browser's language unless the user menu's cookie says otherwise", async () => {
    const dutch = await call("/sign-in", { headers: nl })
    expect(dutch.text).toMatch(/<html[^>]* lang="nl"/)
    expect(visible(dutch.text)).toContain("Wachtwoord")
    expect(visible((await call("/sign-in", { headers: { ...nl, cookie: "locale=en" } })).text)).toContain("Password")

    const ann = await owner()
    const p = await project(ann, "Vertaling")
    await task(ann, p.id, "Bellen", { dueOn: "2024-12-24", assigneeId: ann.id })
    const tasks = visible((await call("/tasks", { headers: nl, cookie: ann.cookie })).text)
    expect(tasks).toContain("Mijn taken")
    expect(tasks).toContain("Te laat")
    expect(tasks).toContain("24 dec 2024")
  })
})
