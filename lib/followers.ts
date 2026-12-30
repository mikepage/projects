// Who follows a task: whoever made it, has it, wrote on it or was mentioned,
// until they stop. Followers hear about its comments (lib/inbox.ts).
import { and, db, eq, sql } from "void/db"
import { taskFollowers } from "../db/schema.ts"
import type { Person } from "./people.ts"
import type { Caller } from "./roles.ts"

export const addFollowers = async (taskId: string, people: (string | null | undefined)[]) => {
  const ids = [...new Set(people)].filter(Boolean)
  if (ids.length) await db.run(sql`INSERT OR IGNORE INTO task_followers (task_id, user_id) SELECT ${taskId}, value FROM json_each(${JSON.stringify(ids)})`)
}

/** Those who still have an account, by name. */
export const listFollowers = (taskId: string) =>
  db.all<Person>(sql`SELECT u.id, u.name FROM task_followers f JOIN user u ON u.id = f.user_id WHERE f.task_id = ${taskId} ORDER BY u.name COLLATE NOCASE`)

/** The caller's own following, never someone else's. */
export const setFollowing = async (m: Caller, taskId: string, following: boolean) => {
  if (following) await addFollowers(taskId, [m.userId])
  else await db.delete(taskFollowers).where(and(eq(taskFollowers.taskId, taskId), eq(taskFollowers.userId, m.userId)))
}
