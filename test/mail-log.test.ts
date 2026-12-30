import { db } from "void/db"
// The sent_mail log (lib/cloudflare-email/log.ts) on a local D1 of its own: no mail
// leaves, each send is a fake.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createTestEnv, type TestEnv } from "void/testing"
import { sentMail, withMailLog } from "../lib/cloudflare-email/log.ts"

let t: TestEnv
beforeAll(async () => {
  t = await createTestEnv()
})
beforeEach(() => t.reset())
afterAll(() => t?.dispose())

describe("mail log", () => {
  const mail = { to: [{ email: "a@example.com", name: "A" }, "b@example.com"], cc: "c@example.com", subject: "Hello", text: "secret body" }
  const rows = async (category: string) => (await t.run(() => db.select().from(sentMail).all())).filter((r) => r.category === category)

  it("records sent, partial, failed and unknown sends, never the body", async () => {
    const ok = withMailLog(async () => ({ ok: true, ids: [{ recipient: "a@example.com", messageId: "m1" }, { recipient: "b@example.com", messageId: "m2" }] }))
    expect((await t.run(() => ok(mail, { category: "ok" }))).ok).toBe(true)
    expect(await rows("ok")).toMatchObject([{ recipients: "a@example.com, b@example.com", cc: "c@example.com", bcc: null, subject: "Hello", status: "sent", messageId: "m1, m2", error: null }])
    expect(JSON.stringify(await rows("ok"))).not.toContain("secret body")

    const partial = withMailLog(
      async () => ({ ok: false, deliveries: [{ recipient: "a@example.com", ok: true, messageId: "m3" }, { recipient: "b@example.com", ok: false, error: { code: "UNVERIFIED_DESTINATION", message: "no" } }] }),
      { category: "partial" },
    )
    await t.run(() => partial(mail))
    expect(await rows("partial")).toMatchObject([{ status: "partial", messageId: "m3", error: "b@example.com: UNVERIFIED_DESTINATION" }])

    await t.run(() => withMailLog(async () => ({ ok: false, error: { code: "OUTCOME_UNKNOWN", message: "timeout" } }))(mail, { category: "unknown" }))
    expect(await rows("unknown")).toMatchObject([{ status: "unknown", error: "OUTCOME_UNKNOWN: timeout" }])

    const throws = withMailLog(async () => {
      throw new Error("binding gone")
    })
    await expect(t.run(() => throws(mail, { category: "throws" }))).rejects.toThrow("binding gone")
    expect(await rows("throws")).toMatchObject([{ status: "failed", error: "binding gone" }])
  })
})

describe("send", () => {
  it("is void/email's sendEmail with the log", async () => {
    const { send, withMailLog: fromIndex } = await import("../lib/cloudflare-email/index.ts")
    expect(typeof send).toBe("function")
    expect(fromIndex).toBe(withMailLog)
  })
})
