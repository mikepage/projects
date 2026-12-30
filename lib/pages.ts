// Small helpers for the pages' loaders and actions.
import { todayIn } from "../src/dates.ts"

/**
 * Redirect after an action with a 303: Void's c.redirect() is a 302, which
 * fetch replays with the same PUT or DELETE, and from a named action it
 * appends `?name` to the location.
 */
export const seeOther = (path: string) => new Response(null, { status: 303, headers: { Location: path } })

/** A same-origin path to go back to after signing in. */
export const safeNext = (value: string | undefined) => (value?.startsWith("/") && !value.startsWith("//") ? value : "/tasks")

/**
 * Back to the page the action came from (a project in some view, My tasks),
 * from the Referer when that is ours. `closeTask` drops the open task from it.
 */
export const back = (c: { req: { header(name: string): string | undefined; url: string } }, fallback: string, { closeTask = false } = {}) => {
  const referer = c.req.header("referer")
  const from = referer && URL.canParse(referer) ? new URL(referer) : null
  if (!from || from.origin !== new URL(c.req.url).origin) return seeOther(fallback)
  if (closeTask) {
    // The task's own page is gone with it.
    if (from.pathname.startsWith("/tasks/")) return seeOther(fallback)
    from.searchParams.delete("task")
  }
  return seeOther(from.pathname + from.search)
}

/** Today as YYYY-MM-DD where the browser is. */
export const today = (c: { get(key: "shared"): { timeZone: string } | undefined }) => todayIn(c.get("shared")?.timeZone ?? "UTC")
