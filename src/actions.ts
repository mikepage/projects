// Running a page's actions from a button or a field that saves on change:
// one after another, so a save isn't cut off by the next one or by leaving
// the panel, with the last error to show.
import { type ActionResult, getValidationErrors, isVoidActionError, useRouter } from "@void/react"
import { type MouseEvent, useMemo, useState } from "react"
import { useI18n } from "./i18n.ts"

// Only event handlers in the browser add to it, never the server.
let queue: Promise<unknown> = Promise.resolve()
/** Runs something else in that line, such as a refresh, so it doesn't stop a visit halfway. */
export const inLine = (work: () => Promise<unknown>) => (queue = queue.then(work).catch(() => undefined))

/** What the server said (`{ error }`, lib/errors.ts), else the error's own message. */
const said = (e: { message: string; body?: unknown }): string => {
  try {
    const body = (typeof e.body === "string" ? JSON.parse(e.body) : e.body) as { error?: unknown } | null | undefined
    return typeof body?.error === "string" ? body.error : e.message
  } catch {
    return e.message
  }
}

export const useActions = () => {
  const { t } = useI18n()
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  /** By field, of the last action. */
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, setPending] = useState(false)

  const run = useMemo(() => {
    /** Runs `() => action(…)` after those before it. Whether it worked. */
    const act = (send: () => Promise<ActionResult<any, any>>): Promise<boolean> => {
      setPending(true)
      const done = queue.then(async () => {
        const failed = (e: { message: string; body?: unknown }) => {
          const fields = getValidationErrors(e.body) ?? {}
          setErrors(fields)
          setError(Object.values(fields)[0] ?? said(e))
          return false
        }
        try {
          const result = await send()
          if (!result.ok) return failed(result.error)
          setError(null)
          setErrors({})
          return true
        } catch (e) {
          // Leaving the page while it runs isn't a failure to show.
          if ((e as Error).name === "AbortError") return false
          if (isVoidActionError(e)) return failed(e)
          setErrors({})
          setError(t("action.failed"))
          return false
        } finally {
          setPending(false)
        }
      })
      queue = done
      return done
    }

    /** To a page once every save is in. */
    const go = (href: string) => inLine(() => router.visit(href as "/"))

    /** For a link's click: `go`, unless the visitor opens it in a new tab. */
    const follow = (e: MouseEvent, href: string) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
      e.preventDefault()
      void go(href)
    }

    const clear = () => {
      setError(null)
      setErrors({})
    }
    return { act, go, follow, clear }
  }, [router, t])

  return { ...run, error, errors, pending }
}
