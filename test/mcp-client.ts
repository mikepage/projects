// A small MCP client for the tests: JSON-RPC on /mcp with Cloudflare Access's
// token (test/access-token.ts), as Managed OAuth forwards a client's requests.
// A cookie only to show that a browser's session alone gets nowhere.
import { call } from "./harness.ts"

export type Caller = { cookie?: string; headers?: Record<string, string> }

let id = 0
const accept = "application/json, text/event-stream"
const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" } }

/** A request on the 2026-07-28 protocol. */
export const rpc = (by: Caller | undefined, method: string, params: Record<string, unknown> = {}) =>
  call("/mcp", {
    method: "POST",
    cookie: by?.cookie,
    headers: { accept, "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(params["name"] ? { "mcp-name": String(params["name"]) } : {}), ...by?.headers },
    json: { jsonrpc: "2.0", id: ++id, method, params: { ...params, _meta: meta } },
  })

/** A tool's result. */
export const tool = async (by: Caller, name: string, args: Record<string, unknown> = {}) => (await rpc(by, "tools/call", { name, arguments: args })).body.result

/** The handshake of a client on the 2025 protocol. */
export const initialize = (by: Caller) =>
  call("/mcp", {
    method: "POST",
    cookie: by.cookie,
    headers: { accept, ...by.headers },
    json: { jsonrpc: "2.0", id: ++id, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
  })
