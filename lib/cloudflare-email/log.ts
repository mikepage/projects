// The sent-mail log of cloudflare-email/: one row per send, with recipients, subject, status and
// Cloudflare's message ids, never the body. A row that fails to write is a
// warning in the Worker log, never a failed send. Nothing here imports
// void/email at runtime, so the tests load it without the binding.

import { and, db as voidDb, desc, eq, lt, or, type DrizzleD1Database } from "void/db"
import type { SendEmailOptions, SendEmailResult } from "void/email"
import { index, integer, sqliteTable, text } from "void/schema-d1"

/** sent; failed; partial (some recipients refused); unknown (OUTCOME_UNKNOWN: it may have gone out). */
export const sentMailStatuses = ["sent", "failed", "partial", "unknown"] as const
export type SentMailStatus = (typeof sentMailStatuses)[number]

export const sentMail = sqliteTable(
  "sent_mail",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    /** What the mail is: "invitation", "task-reminder". */
    category: text("category"),
    /** To, comma-separated; cc and bcc in their own columns. */
    recipients: text("recipients").notNull(),
    cc: text("cc"),
    bcc: text("bcc"),
    subject: text("subject").notNull(),
    status: text("status", { enum: sentMailStatuses }).notNull(),
    /** Cloudflare's message ids, comma-separated (one per recipient). */
    messageId: text("message_id"),
    error: text("error"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [index("sent_mail_created_idx").on(t.createdAt, t.id)],
)

export type SentMail = typeof sentMail.$inferSelect

type Address = SendEmailOptions["to"]
type Send = (options: SendEmailOptions) => Promise<SendEmailResult>

export interface MailMeta {
  category?: string | null
}

const list = (address: Address | undefined) =>
  address === undefined ? null : ([] as Exclude<Address, unknown[]>[]).concat(address).map((a) => (typeof a === "string" ? a : a.email)).join(", ") || null

/** status, message ids and error of a send's result. */
export const outcome = (result: SendEmailResult): { status: SentMailStatus; messageId: string | null; error: string | null } => {
  if (result.ok) return { status: "sent", messageId: result.ids.map((d) => d.messageId).join(", ") || null, error: null }
  if ("error" in result) return { status: result.error.code === "OUTCOME_UNKNOWN" ? "unknown" : "failed", messageId: null, error: `${result.error.code}: ${result.error.message}` }
  const ok = result.deliveries.filter((d) => d.ok)
  const failed = result.deliveries.filter((d) => !d.ok)
  return {
    status: ok.length ? "partial" : "failed",
    messageId: ok.map((d) => d.messageId).join(", ") || null,
    error: failed.map((d) => `${d.recipient}: ${d.error.code}`).join("; ") || null,
  }
}

/** `send` that writes a sent_mail row for every call. `defaults` apply to every send; a call's meta wins. */
export const withMailLog = (send: Send, options: MailMeta & { db?: DrizzleD1Database } = {}) => {
  const db = () => options.db ?? voidDb
  const record = async (mail: SendEmailOptions, meta: MailMeta, result: { status: SentMailStatus; messageId: string | null; error: string | null }) => {
    try {
      await db()
        .insert(sentMail)
        .values({
          category: meta.category ?? options.category ?? null,
          recipients: list(mail.to) ?? "",
          cc: list(mail.cc),
          bcc: list(mail.bcc),
          subject: mail.subject.slice(0, 500),
          ...result,
          error: result.error?.slice(0, 1000) ?? null,
        })
    } catch (error) {
      console.warn("sent_mail not recorded", { subject: mail.subject, error: (error as Error).message })
    }
  }

  return async (mail: SendEmailOptions, meta: MailMeta = {}): Promise<SendEmailResult> => {
    let result: SendEmailResult
    try {
      result = await send(mail)
    } catch (error) {
      await record(mail, meta, { status: "failed", messageId: null, error: (error as Error).message })
      throw error
    }
    await record(mail, meta, outcome(result))
    return result
  }
}

/** The sent mail, newest first, keyset paged: pass `nextCursor` back as `cursor`. */
export const listSentMail = async (
  query: { status?: SentMailStatus; category?: string; cursor?: string | null; limit?: number } = {},
  options: { db?: DrizzleD1Database } = {},
): Promise<{ items: SentMail[]; nextCursor: string | null }> => {
  const db = options.db ?? voidDb
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200)
  const [ms, id] = query.cursor?.split("_") ?? []
  const after = ms && id && Number.isFinite(Number(ms)) ? new Date(Number(ms)) : null
  const rows = await db
    .select()
    .from(sentMail)
    .where(
      and(
        query.status ? eq(sentMail.status, query.status) : undefined,
        query.category ? eq(sentMail.category, query.category) : undefined,
        after && id ? or(lt(sentMail.createdAt, after), and(eq(sentMail.createdAt, after), lt(sentMail.id, id))) : undefined,
      ),
    )
    .orderBy(desc(sentMail.createdAt), desc(sentMail.id))
    .limit(limit + 1)
  const items = rows.slice(0, limit)
  const last = items.at(-1)
  return { items, nextCursor: rows.length > limit && last ? `${last.createdAt.getTime()}_${last.id}` : null }
}
