// Roles (owner, admin, member, viewer) from lib/roles.ts, on
// `user.role`. Add resources here; auth.ts hands the roles to Better Auth's
// admin plugin, and routes check them with access.requireRole.
//
// Every signed-in user sees every project: there are no private ones.
// Teams group people and projects; they give no access and take none away.
import { defineAccess } from "./roles.ts"

export const access = defineAccess({
  team: ["list", "read", "create", "update", "delete"],
  project: ["list", "read", "create", "update", "delete"],
  task: ["list", "read", "create", "update", "delete"],
})
