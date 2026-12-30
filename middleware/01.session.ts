// Pages need a signed-in user: anonymous page views go to /sign-in. Every
// page gets the user's name and role, and its language as shared data
// (useShared() in pages/layout.tsx). Loaders and actions still call
// access.requireRole, so a path missed here fails closed.
import { defineMiddleware } from "void"
import { getSession } from "void/auth"
import { db, sql } from "void/db"
import { signOutPath } from "../lib/cloudflare-access.ts"
import type { Color } from "../lib/values.ts"
import { timeZoneOf } from "../src/dates.ts"
import { i18n, type Locale } from "../src/messages.ts"

declare module "void" {
  interface CloudContextVariables {
    shared: {
      user: { name: string; email: string } | null
      /** The user's role (lib/access.ts), null without one. */
      role: string | null
      /** The projects in the sidebar, by team and name: those of your teams and those without one. Not in a team: all. */
      projects: { id: string; name: string; color: Color; team: string | null }[]
      /** How much is new in the inbox. */
      unread: number
      /** The page's path, for the sidebar's current item. */
      path: string
      /** Whether the sidebar is unfolded (a cookie src/components/Shell.tsx sets). */
      navOpen: boolean
      /** Where signing out goes. */
      signOut: string
      /** The browser's time zone (a cookie the head script sets), so dates render the same on the server and after hydration. */
      timeZone: string
      /** The page's language (src/i18n.ts): the user menu's choice, else the browser's. */
      locale: Locale
    }
  }
}

const open = ["/sign-in", "/sign-up", "/reset-password"]
const home = "/tasks"

// Not c.redirect(): Void appends the request's query string to its location.
const to = (location: string) => new Response(null, { status: 302, headers: { location } })

// Before the first paint: the theme (src/theme.ts) on <html>, so dark pages
// don't flash light, and the browser's time zone in a cookie for the next
// request's dates.
const head = `try{var t=localStorage.getItem("app:theme");var d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.mode=d?"dark":"light"}catch(e){}try{var z=Intl.DateTimeFormat().resolvedOptions().timeZone;if(document.cookie.indexOf("tz="+encodeURIComponent(z))<0)document.cookie="tz="+encodeURIComponent(z)+";path=/;max-age=31536000;samesite=lax"}catch(e){}`

const icon = { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }

export default defineMiddleware(async (c, next) => {
  const path = c.req.path
  // The API, the MCP server, auth and Void's own endpoints answer for themselves.
  if (path.startsWith("/api/") || path === "/mcp" || path.startsWith("/__") || path.includes(".")) return next()

  const session = getSession()
  const view = c.req.method === "GET" || c.req.method === "HEAD"
  if (!session && view && !open.includes(path)) {
    const back = path + new URL(c.req.url).search
    return to(path === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(back)}`)
  }
  if (session && open.includes(path)) return to(home)

  // Read, not the session's cached copy, so a changed role shows at once.
  // Better Auth's tables aren't in db/schema.ts (Void generates them).
  const role = session ? ((await db.get<{ role: string | null } | undefined>(sql`SELECT role FROM user WHERE id = ${session.user.id}`))?.role ?? null) : null

  const projects = role ? await db.all<{ id: string; name: string; color: Color; team: string | null }>(sql`
        WITH mine AS (SELECT team_id FROM team_members WHERE user_id = ${session!.user.id})
        SELECT p.id, p.name, p.color, t.name AS team FROM projects p LEFT JOIN teams t ON t.id = p.team_id
        WHERE p.archived_at IS NULL AND p.template = 0 AND (p.team_id IS NULL OR p.team_id IN mine OR NOT EXISTS (SELECT 1 FROM mine))
        ORDER BY t.name IS NULL, t.name COLLATE NOCASE, p.name COLLATE NOCASE`) : []
  const locale = i18n.locale(c)
  const mine = role ? await db.get<{ unread: number; locale: string | null }>(sql`SELECT (SELECT count(*) FROM notifications WHERE user_id = ${session!.user.id} AND read_at IS NULL) AS unread, (SELECT locale FROM preferences WHERE user_id = ${session!.user.id}) AS locale`) : null
  // Their mail is in the language they last used the pages in.
  if (mine && view && mine.locale !== locale) await db.run(sql`INSERT INTO preferences (user_id, locale) VALUES (${session!.user.id}, ${locale}) ON CONFLICT (user_id) DO UPDATE SET locale = excluded.locale`)
  c.set("shared", {
    user: session ? { name: session.user.name, email: session.user.email } : null,
    role,
    projects,
    unread: mine?.unread ?? 0,
    path,
    navOpen: !/(?:^|;\s*)nav=closed(?:;|$)/.test(c.req.header("cookie") ?? ""),
    signOut: signOutPath(),
    timeZone: timeZoneOf(c.req.header("cookie")),
    locale,
  })
  c.set("headDefaults", { htmlAttrs: { lang: locale }, link: [icon], script: [{ innerHTML: head }] })
  await next()
})
