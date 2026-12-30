// /mcp without Cloudflare Access, as in local dev: Access is the only way an
// MCP client signs in, so here everyone gets a 401, a signed-in browser too.
import { expect, it } from "vitest"
import { call, owner } from "./harness.ts"
import { initialize, rpc } from "./mcp-client.ts"

it("answers 401, with or without a session, and has no OAuth server", async () => {
  const ann = await owner()
  expect((await call("/settings", { cookie: ann.cookie })).status).toBe(200)
  for (const by of [undefined, { cookie: ann.cookie }, { headers: { authorization: "Bearer nonsense" } }]) expect((await rpc(by, "tools/list")).status).toBe(401)
  expect((await initialize({ cookie: ann.cookie })).status).toBe(401)
  expect((await call("/mcp")).status).toBe(401)
  for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server"]) expect((await call(path)).status, path).toBe(404)
})
