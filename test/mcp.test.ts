// The MCP server (lib/mcp.ts) behind Cloudflare Access, as Managed OAuth
// forwards a client: Access's token on every request and no cookies.
import { describe, expect, it } from "vitest"
import { as, AUD, ISSUER, strangers, token, withToken } from "./access-token.ts"
import { call, rows, vars } from "./harness.ts"
import { initialize, rpc, tool } from "./mcp-client.ts"

Object.assign(vars, { CF_ACCESS_TEAM_DOMAIN: ISSUER, CF_ACCESS_AUD: AUD })

type Who = { id: string; headers: Record<string, string> }
const user = async (email: string, role: "owner" | "member" | "viewer"): Promise<Who> => {
  const { headers } = await as(email)
  expect((await call("/settings", { headers })).status).toBeLessThan(400)
  await rows("UPDATE user SET role = ? WHERE email = ?", role, email)
  return { id: (await rows<{ id: string }>("SELECT id FROM user WHERE email = ?", email))[0]!.id, headers }
}
const ok = async (who: Who, name: string, args: Record<string, unknown> = {}) => {
  const res = await tool(who, name, args)
  expect(res.isError, res.content?.[0]?.text).toBeUndefined()
  return res.structuredContent
}

describe("signing in", () => {
  it("takes Access's token, on both protocols, and nothing else", async () => {
    const ann = await user("ann@example.com", "owner")
    expect(await ok(ann, "whoami")).toMatchObject({ user: { id: ann.id, email: "ann@example.com" }, role: "owner" })
    expect((await initialize(ann)).body.result.serverInfo.name).toBe("Projects")
    const jwt = ann.headers["cf-access-jwt-assertion"]!
    for (const by of [undefined, withToken("nonsense"), withToken(await token("ann@example.com", {}, strangers.privateKey)), withToken(await token("ann@example.com", { aud: ["other"] })), { headers: { authorization: `Bearer ${jwt}` } }]) {
      const res = await rpc(by, "tools/list")
      expect(res.status).toBe(401)
      expect(res.body.error).toBeDefined()
    }
  })

  it("refuses someone who is banned", async () => {
    const mal = await user("mal@example.com", "member")
    await rows("UPDATE user SET banned = 1 WHERE id = ?", mal.id)
    expect((await rpc(mal, "tools/list")).status).toBeGreaterThanOrEqual(400)
  })
})

describe("the tools", () => {
  it("say which read, change and delete", async () => {
    const ann = await user("ann@example.com", "owner")
    const list = (await rpc(ann, "tools/list")).body.result.tools as { name: string; annotations: { readOnlyHint: boolean; destructiveHint?: boolean } }[]
    expect(Object.fromEntries(list.map(({ name, annotations: a }) => [name, a.readOnlyHint ? "read" : a.destructiveHint ? "delete" : "change"]))).toEqual({
      whoami: "read",
      list_workspace: "read",
      read_project: "read",
      search_tasks: "read",
      read_task: "read",
      create_tasks: "change",
      update_tasks: "change",
      comment_on_task: "change",
      delete_tasks: "delete",
      create_project: "change",
      create_project_from_template: "change",
      save_project_as_template: "change",
    })
  })

  it("act as the person, with their role", async () => {
    const ann = await user("ann@example.com", "owner")
    const bob = await user("bob@example.com", "member")
    const eve = await user("eve@example.com", "viewer")
    const { project } = await ok(ann, "create_project", { name: "Website" })
    const { done } = await ok(ann, "create_tasks", { tasks: [{ projectId: project.id, title: "Launch", assigneeId: bob.id }] })
    const id = done[0].id
    expect(await rows("SELECT user_id, assignee_id FROM tasks WHERE id = ?", id)).toEqual([{ user_id: ann.id, assignee_id: bob.id }])
    // In Bob's inbox, but marked so that it is never mailed.
    expect(await rows("SELECT mailed_at IS NOT NULL AS quiet FROM notifications WHERE user_id = ?", bob.id)).toEqual([{ quiet: 1 }])

    // A viewer reads and changes nothing.
    expect((await ok(eve, "search_tasks", { text: "Launch" })).tasks).toHaveLength(1)
    expect((await tool(eve, "update_tasks", { changes: [{ id, title: "Hacked" }] })).isError).toBe(true)
    expect((await tool(eve, "create_project", { name: "Mine" })).isError).toBe(true)
    // A member deletes no one else's task.
    expect((await ok(bob, "delete_tasks", { ids: [id] })).done[0].error).toBeDefined()
    expect((await tool(ann, "update_tasks", { changes: [{ id, dueOn: "tomorrow" }] })).isError).toBe(true)
    expect(await rows("SELECT title FROM tasks WHERE id = ?", id)).toEqual([{ title: "Launch" }])
  })
})
