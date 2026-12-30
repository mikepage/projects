// Who gets in. One app, one set of users, each with a role on `user.role`
// (Better Auth's admin plugin, roles from lib/access.ts):
//
// - Sign-up is open until there is a user: the first one is the owner.
//   After that it is closed, and an owner or admin adds people
//   (pages/settings.tsx): the admin plugin creates the user, and a
//   set-password link goes out (sendPasswordLink).
// - Behind Cloudflare Access, Access decides who gets in; a new user gets
//   the admin plugin's defaultRole.
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api"
import { db, sql } from "void/db"
import { env } from "void/env"
import { i18n } from "../src/messages.ts"
import { send } from "./cloudflare-email/index.ts"
import { accessError } from "./errors.ts"

/** Whether nobody has an account yet, so sign-up makes the owner. */
export const signUpOpen = async () => !(await db.get<{ id: string } | undefined>(sql`SELECT id FROM user LIMIT 1`))

/** Better Auth's `hooks.before`: sign-up answers 403 SIGN_UP_CLOSED once there is a user. */
export const closeSignUp = createAuthMiddleware(async (ctx) => {
  if (ctx.path === "/sign-up/email" && !(await signUpOpen())) {
    throw APIError.from("FORBIDDEN", { code: "SIGN_UP_CLOSED", message: "Sign-up is closed. Ask an owner or admin to add you." })
  }
})

/** Better Auth's `databaseHooks.user.create.before`: the first user is the owner. */
export const firstUserIsOwner = async <U extends object>(user: U) => ((await signUpOpen()) ? { data: { ...user, role: "owner" } } : undefined)

/** The mail with the link that sets (or resets) a password: Better Auth's `sendResetPassword`. */
export const sendPasswordLink = async ({ user, url }: { user: { id: string; email: string; name: string }; url: string }) => {
  const own = await db.get<{ locale: string | null } | undefined>(sql`SELECT locale FROM preferences WHERE user_id = ${user.id}`)
  const t = i18n.translator(own?.locale ?? i18n.defaultLocale)
  const result = await send(
    { from: env.MAIL_FROM, to: { email: user.email, name: user.name }, subject: t("mail.passwordSubject"), text: [t("mail.hello", { name: user.name }), "", t("mail.passwordText"), "", url, "", t("mail.passwordIgnore")].join("\n") },
    { category: "password" },
  )
  if (!result.ok) throw new Error("Couldn't send the password mail")
}

/**
 * Better Auth's `databaseHooks.user.create.after`: tasks imported from Asana
 * for someone without an account become theirs once an owner or admin adds
 * them (sign-up is closed after the first user).
 */
export const claimImportedTasks = async (user: { id: string; email: string }) => {
  await db.run(sql`UPDATE tasks SET assignee_id = ${user.id}, assignee_name = NULL, assignee_email = NULL WHERE assignee_email = ${user.email.toLowerCase()} AND assignee_id IS NULL`)
  await db.run(sql`INSERT OR IGNORE INTO task_followers (task_id, user_id) SELECT id, assignee_id FROM tasks WHERE assignee_id = ${user.id}`)
}

/** For `.catch()` on a Better Auth call in an action: its refusal as an error the page can show. */
export const refused = (err: unknown): never => {
  if (isAPIError(err) && err.statusCode < 500) throw accessError(err.statusCode, err.body?.message ?? err.message, err.body?.code ?? `HTTP_${err.statusCode}`)
  throw err
}

/** Sessions that ended. MCP clients keep no cookies, so each of their requests starts one. */
export const forgetEndedSessions = (now: Date) => db.run(sql`DELETE FROM session WHERE "expiresAt" < ${now.getTime()}`)
