// Mentions, followers and the mail about them, on a local D1. Mail is caught
// by Void's test harness: none leaves the machine.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createEmailTestHarness } from "void/email/testing"
import { createTestEnv, type TestEnv } from "void/testing"
import { setFollowing } from "../lib/followers.ts"
import { sendInboxMail } from "../lib/inbox-mail.ts"
import { listInbox, markRead, setMailChoice } from "../lib/inbox.ts"
import { createProject } from "../lib/projects.ts"
import { addComment, createTask, deleteComment, findTask, taskDetail, updateTask } from "../lib/tasks.ts"
import { sendPasswordLink } from "../lib/users.ts"
import { mentionAt, mentioned, mentionParts, suggest } from "../src/mentions.ts"

let t: TestEnv
let box: ReturnType<typeof createEmailTestHarness>
const ann = { userId: "ann", role: "owner" }
const bob = { userId: "bob", role: "member" }
const cat = { userId: "cat", role: "member" }
const DB = () => (t.env as { DB: D1Database }).DB

beforeAll(async () => {
  t = await createTestEnv({ vars: { MAIL_FROM: "Projects <projects@example.com>" } })
})
beforeEach(async () => {
  await t.reset()
  box = createEmailTestHarness()
  for (const [id, name] of [["ann", "Ann Owner"], ["bob", "Bob"], ["cat", "Cat"]]) await DB().prepare('INSERT INTO user (id, name, email, "emailVerified", "createdAt", "updatedAt", role) VALUES (?, ?, ?, 1, 0, 0, ?)').bind(id, name, `${id}@example.com`, "member").run()
})
afterEach(() => box.dispose())
afterAll(() => t?.dispose())

const setup = (title = "Write the text") => t.run(async () => createTask(ann, { projectId: (await createProject(ann, { name: "Website" })).id, title }))
const inbox = async (m: typeof ann) => (await t.run(() => listInbox(m))).map((n) => n.kind)
const minutes = (n: number) => new Date(Date.now() + n * 60_000)
const mail = (now = minutes(3)) => t.run(() => sendInboxMail(now, { appUrl: "https://app.example", from: "Projects <projects@example.com>" }))
const to = () => box.messages.map((m) => JSON.stringify(m.to))

describe("a mention", () => {
  const people = [{ id: "1", name: "Ann" }, { id: "2", name: "Ann Owner" }, { id: "3", name: "Bob" }]

  it("is a whole name after an @, the longest one", () => {
    expect(mentioned("@Ann Owner and @bob, look", people)).toEqual(["2", "3"])
    expect(mentioned("@Ann, look", people)).toEqual(["1"])
    expect(mentioned("mail x@bob.nl or @Annette or @Bobby", people)).toEqual([])
    expect(mentionParts("Hi @Bob!", people).map((p) => p.text)).toEqual(["Hi ", "@Bob", "!"])
    expect(mentionParts("Hi", people)).toEqual([{ text: "Hi", people: [] }])
  })

  it("is offered while typing", () => {
    expect(mentionAt("Hi @ow", 6)).toEqual({ at: 3, query: "ow" })
    expect(mentionAt("x@ow", 4)).toBeNull()
    expect(suggest(people, "ow").map((p) => p.name)).toEqual(["Ann Owner"])
    expect(suggest(people, "Ann Owner ")).toEqual([])
  })

  it("tells who is named, once, and makes them follow the task", async () => {
    const task = await setup()
    await t.run(() => addComment(ann, task.id, "@Bob can you look?"))
    expect(await inbox(bob)).toEqual(["mentioned"])
    expect(await inbox(cat)).toEqual([])
    await t.run(() => addComment(ann, task.id, "Anyone?"))
    expect(await inbox(bob)).toEqual(["comment", "mentioned"])
    expect(await inbox(ann)).toEqual([])

    // In a description only what is new counts.
    await t.run(() => updateTask(ann, task.id, { notes: "For @Cat" }))
    await t.run(() => updateTask(ann, task.id, { notes: "For @Cat, soon" }))
    expect(await inbox(cat)).toEqual(["mentioned"])
  })
})

describe("followers", () => {
  it("are who made it, got it or wrote on it, until they stop", async () => {
    const task = await setup()
    await t.run(() => updateTask(ann, task.id, { assigneeId: "bob" }))
    await t.run(() => addComment(cat, task.id, "Nice"))
    const detail = await t.run(async () => taskDetail(bob, (await findTask(bob, task.id))!))
    expect(detail).toMatchObject({ followers: ["Ann Owner", "Bob", "Cat"], following: true })

    await t.run(() => setFollowing(bob, task.id, false))
    await t.run(() => addComment(cat, task.id, "More"))
    expect(await inbox(bob)).toEqual(["comment", "assigned"])
    expect(await inbox(ann)).toEqual(["comment", "comment"])
  })
})

describe("mail", () => {
  it("brings what is unread in one mail, once", async () => {
    const task = await setup()
    await t.run(() => addComment(ann, task.id, "@Bob look\nplease"))
    expect(await mail(new Date())).toEqual({ sent: 0, failed: 0 })
    expect(await mail()).toEqual({ sent: 1, failed: 0 })
    expect(box.messages[0]).toMatchObject({ subject: "Ann Owner mentioned you: Write the text" })
    expect(to()[0]).toContain("bob@example.com")
    expect(box.messages[0]!.text).toContain(`Write the text (Website)\n> @Bob look\n> please\nhttps://app.example/inbox?task=${task.id}`)
    expect(await mail(minutes(8))).toEqual({ sent: 0, failed: 0 })
    // The log has no text.
    const log = (await DB().prepare("SELECT * FROM sent_mail").all()).results
    expect(log).toMatchObject([{ category: "inbox", status: "sent" }])
    expect(JSON.stringify(log)).not.toContain("please")
  })

  it("isn't sent for what was read, deleted or is a day old", async () => {
    const task = await setup()
    await t.run(() => addComment(ann, task.id, "@Bob"))
    const wrong = await t.run(() => addComment(ann, task.id, "@Cat oops"))
    await t.run(() => markRead(bob, task.id))
    await t.run(() => deleteComment(ann, task.id, wrong.id))
    expect(await inbox(cat)).toEqual([])
    await mail()
    await t.run(() => addComment(ann, task.id, "@Cat"))
    await mail(minutes(25 * 60))
    expect(box.messages).toHaveLength(0)
  })

  it("follows each person's choice and language", async () => {
    const task = await setup()
    await t.run(() => addComment(ann, task.id, "@Bob @Cat"))
    await t.run(() => setMailChoice(bob, "direct"))
    await t.run(() => setMailChoice(cat, "none"))
    await DB().prepare("UPDATE preferences SET locale = 'nl' WHERE user_id = 'bob'").run()
    await t.run(() => addComment(ann, task.id, "More"))
    await mail()
    expect(box.messages.map((m) => m.subject)).toEqual(["Ann Owner noemde je: Write the text"])
  })

  it("skips what the assistant did, and people without access", async () => {
    const task = await setup()
    const quiet = { ...ann, quiet: true }
    await t.run(() => addComment(quiet, task.id, "@Bob"))
    expect(await inbox(bob)).toEqual(["mentioned"])
    await t.run(() => addComment(ann, task.id, "@Cat"))
    await DB().prepare("UPDATE user SET banned = 1 WHERE id = 'cat'").run()
    await t.run(() => markRead(bob))
    await mail()
    expect(box.messages).toHaveLength(0)
  })

  it("is tried again when it surely failed", async () => {
    const task = await setup()
    await t.run(() => addComment(ann, task.id, "@Bob"))
    await DB().prepare("UPDATE user SET email = 'not an address' WHERE id = 'bob'").run()
    expect(await mail()).toEqual({ sent: 0, failed: 1 })
    await DB().prepare("UPDATE user SET email = 'bob@example.com' WHERE id = 'bob'").run()
    expect(await mail(minutes(8))).toEqual({ sent: 1, failed: 0 })
  })

  it("has the link to set a password, and no log has it", async () => {
    await t.run(() => sendPasswordLink({ user: { id: "bob", email: "bob@example.com", name: "Bob" }, url: "https://app.example/secret-link" }))
    expect(box.messages[0]).toMatchObject({ subject: "Set your password for Projects" })
    expect(box.messages[0]!.text).toContain("https://app.example/secret-link")
    expect(JSON.stringify((await DB().prepare("SELECT * FROM sent_mail").all()).results)).not.toContain("secret-link")
  })
})
