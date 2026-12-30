// Viewers read but don't write: any non-GET request from a user whose roles
// are all read-only is a 403 with code VIEWER_READ_ONLY, before the route
// runs. Better Auth's /api/auth/ passes (signing out); add paths that are
// the user's own business to `except`. Their inbox is one, and the assistant: a
// viewer may ask it things, and it only gets the tools their role allows
// (lib/assistant-tools.ts). The MCP server checks the role per tool (lib/mcp/).
import { defineMiddleware } from "void"
import { access } from "../lib/access.ts"

export default defineMiddleware(access.refuseViewerWrites({ except: ["/api/assistant", "/inbox", "/mcp"] }))
