// Cloudflare Access as the sign-in: Access's token is the session and there are
// no passwords. Access is on in this file's Worker (test/access-token.ts fakes
// the team); most other test files run without it, as local dev does.
import { beforeAll, describe, expect, it } from "vitest"
import { as, AUD, ISSUER, strangers, token, withToken } from "./access-token.ts"
import { call, mergeCookies, password, rows, vars, visible } from "./harness.ts"

Object.assign(vars, { CF_ACCESS_TEAM_DOMAIN: ISSUER, CF_ACCESS_AUD: AUD })

/** As a browser: the token, and the session cookie its first page set. */
const browser = async (email: string) => {
  const token = await as(email)
  return { ...token, cookie: mergeCookies("", await call("/settings", token)) }
}
type By = Awaited<ReturnType<typeof as>> & { cookie?: string }
const userOf = async (email: string) => (await rows<{ id: string; name: string; role: string }>("SELECT id, name, role FROM user WHERE email = ?", email))[0]
const settings = (by: By, action: string, json: unknown) => call(`/settings?${action}`, { method: "POST", json, ...by })

// The first person in is the owner; bob is a colleague who opened the app.
beforeAll(async () => {
  await browser("ann@example.com")
  await browser("bob@example.com")
})

describe("behind Cloudflare Access", () => {
  it("signs in with a valid token, as the owner first and a member after that", async () => {
    expect((await userOf("ann@example.com"))!.role).toBe("owner")
    expect((await userOf("bob@example.com"))!.role).toBe("member")
    const ann = await as("ann@example.com")
    expect((await call("/sign-in", ann)).headers.get("location")).toBe("/tasks")
    expect((await call("/tasks", ann)).text).toContain("/cdn-cgi/access/logout")
  })

  it("answers nothing with a missing or invalid token, a session cookie included", async () => {
    const now = Math.floor(Date.now() / 1000)
    const bad = [
      await token("ann@example.com", { aud: ["other-app"] }),
      await token("ann@example.com", { iss: "https://other.cloudflareaccess.com" }),
      await token("ann@example.com", { iat: now - 7200, nbf: now - 7200, exp: now - 3600 }),
      await token("ann@example.com", {}, strangers.privateKey),
      await token("ann@example.com", { email: undefined }),
      "not-a-token",
    ]
    for (const path of ["/", "/tasks", "/settings", "/sign-in", "/sign-up", "/reset-password", "/api/me", "/api/projects"]) {
      for (const init of [{}, ...bad.map(withToken)]) {
        expect((await call(path, init)).status, path).toBe(401)
        const { cookie } = await browser("ann@example.com")
        expect(cookie).toContain("session_token=")
        expect((await call(path, { ...init, cookie })).status, `${path}, with a session`).toBe(401)
      }
    }
    // The unsigned header Access also sends doesn't count.
    expect((await call("/api/me", { headers: { "cf-access-authenticated-user-email": "ann@example.com" } })).status).toBe(401)
  })

  it("has no password or admin endpoints", async () => {
    const ann = await browser("ann@example.com")
    const { id: userId } = (await userOf("bob@example.com"))!
    for (const [path, json] of [
      ["sign-up/email", { email: "x@example.com", password, name: "X" }],
      ["sign-in/email", { email: "ann@example.com", password }],
      ["request-password-reset", { email: "ann@example.com" }],
      ["admin/create-user", { email: "x@example.com", name: "X", role: "owner", password }],
      ["admin/set-role", { userId, role: "viewer" }],
    ] as const)
      expect((await call(`/api/auth/${path}`, { method: "POST", json, ...ann })).status, path).toBe(404)
    expect(visible((await call("/settings", ann)).text)).not.toMatch(/password/i)
  })

  it("refuses a member who manages users, and a request from another site", async () => {
    const bob = await browser("bob@example.com")
    const { id } = (await userOf("bob@example.com"))!
    const x = { name: "X", email: "x@example.com", role: "owner" }
    expect((await settings(bob, "add", x)).status).toBe(403)
    expect((await settings(bob, "update", { id, name: "Bob", email: "bob@example.com", role: "owner" })).status).toBe(403)
    expect((await settings(bob, "remove", { id })).status).toBe(403)
    const ann = await browser("ann@example.com")
    expect((await settings({ ...ann, headers: { ...ann.headers, origin: "https://other.example" } as never }, "add", x)).status).toBe(401)
    expect(await userOf("x@example.com")).toBeUndefined()
    expect((await userOf("bob@example.com"))!.role).toBe("member")
  })
})
