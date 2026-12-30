// Whether a mail went out, for code that may send it again.
import type { SendEmailResult } from "void/email"

/** `failed`: surely not sent, so trying again can't send it twice. `unknown`: it may have gone out. */
export type Outcome = { status: "sent" } | { status: "failed" | "unknown"; code: string }

/**
 * How a send to one recipient ended. Through the Worker's own binding an
 * error is in `deliveries`, per recipient, and not at the top. A throw is a
 * failure: void/email answers, and doesn't throw, once the binding has the
 * mail.
 */
export const outcomeOf = async (sending: () => Promise<SendEmailResult>): Promise<Outcome> => {
  try {
    const result = await sending()
    if (result.ok) return { status: "sent" }
    const codes = "deliveries" in result ? result.deliveries.flatMap((d) => (d.ok ? [] : [d.error.code])) : [result.error.code]
    return { status: codes.includes("OUTCOME_UNKNOWN") ? "unknown" : "failed", code: codes.join(", ") }
  } catch (e) {
    return { status: "failed", code: e instanceof Error ? e.name : "Error" }
  }
}
