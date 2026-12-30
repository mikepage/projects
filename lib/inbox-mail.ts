// Mail about what is still unread in someone's inbox, all of it in one mail
// (crons/inbox-mail.ts). Reading it in the app first means no mail. Rows are
// claimed before the send, so two runs at once can't mail twice; a mail that
// surely failed is let go for the next run, until the news is a day old.
import { and, asc, db, eq, gte, isNull, lte, sql } from "void/db"
import { comments, notifications, projects, tasks } from "../db/schema.ts"
import { i18n } from "../src/messages.ts"
import { outcomeOf, send } from "./cloudflare-email/index.ts"
import type { MailChoice } from "./values.ts"

/** Time to read it in the app first. */
const WAIT_MS = 2 * 60_000
const TOO_OLD_MS = 86_400_000
const MOST = 20

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim()

export const sendInboxMail = async (now: Date, { appUrl, from }: { appUrl: string; from: string }) => {
  const due = and(isNull(notifications.mailedAt), isNull(notifications.readAt), lte(notifications.createdAt, new Date(now.getTime() - WAIT_MS)), gte(notifications.createdAt, new Date(now.getTime() - TOO_OLD_MS)))
  const people = await db.selectDistinct({ id: notifications.userId }).from(notifications).where(due)
  let sent = 0
  let failed = 0
  for (const { id: userId } of people) {
    const claimed = await db.update(notifications).set({ mailedAt: now }).where(and(due, eq(notifications.userId, userId))).returning({ id: notifications.id })
    const ids = JSON.stringify(claimed.map((n) => n.id))
    const mine = sql`${notifications.id} IN (SELECT value FROM json_each(${ids}))`
    const person = await db.get<{ name: string; email: string; mail: MailChoice; locale: string | null } | undefined>(sql`
      SELECT u.name, u.email, coalesce(p.mail, 'all') AS mail, p.locale FROM user u LEFT JOIN preferences p ON p.user_id = u.id
      WHERE u.id = ${userId} AND coalesce(u.banned, 0) = 0`)
    if (!person || person.mail === "none") continue
    const items = (
      await db
        .select({ kind: notifications.kind, actor: notifications.actorName, taskId: tasks.id, title: tasks.title, project: projects.name, text: comments.body })
        .from(notifications)
        .innerJoin(tasks, eq(tasks.id, notifications.taskId))
        .innerJoin(projects, eq(projects.id, tasks.projectId))
        .leftJoin(comments, eq(comments.id, notifications.commentId))
        .where(mine)
        .orderBy(asc(notifications.createdAt), asc(notifications.id))
    ).filter((n) => person.mail === "all" || n.kind !== "comment")
    if (!items.length) continue

    const t = i18n.translator(person.locale ?? i18n.defaultLocale)
    const heading = (n: (typeof items)[number]) => t(`inbox.${n.kind}`, { name: oneLine(n.actor) })
    const quote = (text: string) => (text.length > 500 ? `${text.slice(0, 500)}…` : text).split("\n").map((line) => `> ${line}`)
    const outcome = await outcomeOf(() =>
      send(
        {
          from,
          to: { email: person.email, name: person.name },
          subject: (items.length === 1 ? `${heading(items[0]!)}: ${oneLine(items[0]!.kind === "project" ? items[0]!.project : items[0]!.title)}` : t("mail.subject", { count: items.length })).slice(0, 200),
          text: [
            t("mail.hello", { name: person.name }),
            "",
            ...items.slice(0, MOST).flatMap((n) => [heading(n), n.kind === "project" ? oneLine(n.project) : `${oneLine(n.title)} (${oneLine(n.project)})`, ...(n.text ? quote(n.text) : []), `${appUrl}/inbox?task=${n.taskId}`, ""]),
            ...(items.length > MOST ? [t("mail.more", { count: items.length - MOST }), ""] : []),
            t("mail.why"),
            `${appUrl}/inbox`,
          ].join("\n"),
        },
        { category: "inbox" },
      ),
    )
    if (outcome.status === "sent") {
      sent++
      continue
    }
    failed++
    console.warn("inbox-mail: not sent", outcome.status, outcome.code)
    if (outcome.status === "failed") await db.update(notifications).set({ mailedAt: null }).where(mine)
  }
  return { sent, failed }
}
