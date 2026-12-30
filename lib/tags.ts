// Tags, by name. One exists once a task has used it; upper and lower case
// are the same tag.
import { db, eq, sql } from "void/db"
import { tags, taskTags } from "../db/schema.ts"

export const listTags = async () => (await db.select({ name: tags.name }).from(tags).orderBy(sql`name COLLATE NOCASE`)).map((t) => t.name)

export const tagsOf = async (taskId: string) =>
  (await db.select({ name: tags.name }).from(taskTags).innerJoin(tags, eq(tags.id, taskTags.tagId)).where(eq(taskTags.taskId, taskId)).orderBy(sql`name COLLATE NOCASE`)).map((t) => t.name)

/** Tag ids by lowercased name. */
export const tagIds = async () => new Map((await db.select().from(tags)).map((t) => [t.name.toLowerCase(), t.id]))

/** Replaces a task's tags. */
export const setTags = async (taskId: string, names: string[]) => {
  const known = await tagIds()
  const wanted = new Map([...names].reverse().map((name) => [name.toLowerCase(), name]))
  const fresh = [...wanted].filter(([key]) => !known.has(key)).map(([, name]) => ({ id: crypto.randomUUID(), name }))
  for (const t of fresh) known.set(t.name.toLowerCase(), t.id)
  await db.batch([
    db.delete(taskTags).where(eq(taskTags.taskId, taskId)),
    ...fresh.map((t) => db.insert(tags).values(t)),
    ...[...wanted.keys()].map((key) => db.insert(taskTags).values({ taskId, tagId: known.get(key)! })),
  ])
}
