// Someone's inbox: tasks given to them, mentions, and comments on tasks they
// follow. Nobody is told about what they did themselves, and an import tells
// nobody. What stays unread is mailed (lib/inbox-mail.ts).
import { and, db, desc, eq, isNull, sql } from "void/db"
import { comments, notifications, preferences, projects, tasks } from "../db/schema.ts"
import type { Caller } from "./roles.ts"
import type { MailChoice } from "./values.ts"

export type Kind = (typeof notifications.$inferSelect)["kind"]

/** What the assistant does is told in the app only: nothing it does leaves the app (lib/assistant.ts). */
export type MaybeQuiet = Caller & { quiet?: boolean }

export const notify = async (m: MaybeQuiet, kind: Kind, taskId: string, people: (string | null)[], commentId?: string) => {
  const to = [...new Set(people)].filter((id): id is string => Boolean(id) && id !== m.userId)
  if (!to.length) return
  const actorName = (await db.get<{ name: string } | undefined>(sql`SELECT name FROM user WHERE id = ${m.userId}`))?.name ?? ""
  // Per person a statement: D1 takes 100 values in one.
  const [first, ...rest] = to.map((userId) => db.insert(notifications).values({ userId, actorName, kind, taskId, commentId, mailedAt: m.quiet ? new Date() : null }))
  await db.batch([first!, ...rest])
}

/** The caller's newest 100. */
export const listInbox = async (m: Caller) =>
  (
    await db
      .select({ id: notifications.id, kind: notifications.kind, actor: notifications.actorName, readAt: notifications.readAt, createdAt: notifications.createdAt, taskId: tasks.id, title: tasks.title, project: projects.name, color: projects.color, text: sql<string | null>`substr(${comments.body}, 1, 200)` })
      .from(notifications)
      .innerJoin(tasks, eq(tasks.id, notifications.taskId))
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .leftJoin(comments, eq(comments.id, notifications.commentId))
      .where(eq(notifications.userId, m.userId))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(100)
  ).map(({ readAt, createdAt, ...n }) => ({ ...n, unread: !readAt, createdAt: createdAt.getTime() }))

/** What the caller has on one task, or everything. */
export const markRead = async (m: Caller, taskId?: string) => {
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, m.userId), isNull(notifications.readAt), taskId ? eq(notifications.taskId, taskId) : undefined))
}

export const mailChoice = async (m: Caller): Promise<MailChoice> =>
  (await db.select({ mail: preferences.mail }).from(preferences).where(eq(preferences.userId, m.userId)).limit(1))[0]?.mail ?? "all"

export const setMailChoice = async (m: Caller, mail: MailChoice) => {
  await db.insert(preferences).values({ userId: m.userId, mail }).onConflictDoUpdate({ target: preferences.userId, set: { mail } })
}
