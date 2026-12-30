// The app's users, to assign tasks to and to name authors. Better Auth's
// tables aren't in db/schema.ts (Void generates them).
import { db, sql } from "void/db"

export interface Person {
  id: string
  name: string
}

export const listPeople = () => db.all<Person>(sql`SELECT id, name FROM user ORDER BY name COLLATE NOCASE`)

export const personExists = async (id: string) => Boolean(await db.get<{ id: string } | undefined>(sql`SELECT id FROM user WHERE id = ${id}`))

/** User ids by lowercased email, to match imported people. */
export const idsByEmail = async () => new Map((await db.all<{ id: string; email: string }>(sql`SELECT id, email FROM user`)).map((u) => [u.email.toLowerCase(), u.id]))
