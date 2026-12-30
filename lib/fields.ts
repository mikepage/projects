// A project's own fields (Status, Type, …) and the values its tasks have for
// them. Every function that takes the caller gets a checked one
// (access.requireRole).
import type * as z from "zod"
import { and, asc, db, eq, sql } from "void/db"
import { customFields, taskFieldValues } from "../db/schema.ts"
import { accessError, notFound } from "./errors.ts"
import { getProject } from "./projects.ts"
import type { Caller } from "./roles.ts"
import type { FieldCreate, FieldUpdate, TaskFields } from "./schemas.ts"
import { type FieldKind, type FieldOption, hasOptions } from "./values.ts"

const MAX_FIELDS = 50
const invalid = (error: string) => accessError(422, error, "INVALID_FIELD")

export const listFields = (_m: Caller, projectId: string) =>
  db
    .select({ id: customFields.id, name: customFields.name, kind: customFields.kind, options: customFields.options, onCard: customFields.onCard, position: customFields.position })
    .from(customFields)
    .where(eq(customFields.projectId, projectId))
    .orderBy(asc(customFields.position), asc(customFields.id))

const fieldOf = async (m: Caller, projectId: string, id: string) => {
  const all = await listFields(m, projectId)
  const at = all.findIndex((f) => f.id === id)
  if (at < 0) throw notFound("No such field")
  return { all, at, field: all[at]! }
}

/** The options to save: those it had keep their id, so tasks keep their value. */
const optionsFor = (kind: FieldKind, wanted: z.output<typeof FieldCreate>["options"], had: FieldOption[] = []) => {
  if (!hasOptions(kind)) return []
  if (!wanted.length) throw invalid("Give the field at least one option")
  if (new Set(wanted.map((o) => o.name.toLowerCase())).size < wanted.length) throw invalid("Two options have the same name")
  const free = new Set(had.map((o) => o.id))
  return wanted.map(({ id, name, color }) => ({ id: id && free.delete(id) ? id : crypto.randomUUID(), name, color }))
}

export const createField = async (m: Caller, projectId: string, { name, kind, onCard, options }: z.output<typeof FieldCreate>) => {
  await getProject(m, projectId)
  const all = await listFields(m, projectId)
  if (all.length >= MAX_FIELDS) throw accessError(409, `A project has at most ${MAX_FIELDS} fields`, "TOO_MANY_FIELDS")
  const [row] = await db
    .insert(customFields)
    .values({ projectId, name, kind, onCard, options: optionsFor(kind, options), position: (all.at(-1)?.position ?? -1) + 1 })
    .returning()
  return row!
}

/** Tasks lose an option that is taken out. */
export const updateField = async (m: Caller, projectId: string, { id, name, onCard, options }: z.output<typeof FieldUpdate>) => {
  const { field } = await fieldOf(m, projectId, id)
  const next = optionsFor(field.kind, options, field.options)
  const update = db.update(customFields).set({ name, onCard, options: next }).where(eq(customFields.id, id))
  if (!hasOptions(field.kind)) return void (await update)
  const kept = JSON.stringify(next.map((o) => o.id))
  await db.batch([update, db.delete(taskFieldValues).where(and(eq(taskFieldValues.fieldId, id), sql`${taskFieldValues.value} NOT IN (SELECT j.value FROM json_each(${kept}) j)`))])
}

/** One place up (-1) or down (1); at the edge nothing changes. */
export const moveField = async (m: Caller, projectId: string, id: string, by: -1 | 1) => {
  const { all, at, field } = await fieldOf(m, projectId, id)
  const other = all[at + by]
  if (!other) return
  await db.batch([
    db.update(customFields).set({ position: other.position }).where(eq(customFields.id, id)),
    db.update(customFields).set({ position: field.position }).where(eq(customFields.id, other.id)),
  ])
}

/** The tasks' values go with it. */
export const deleteField = async (m: Caller, projectId: string, id: string) => {
  await fieldOf(m, projectId, id)
  await db.delete(customFields).where(eq(customFields.id, id))
}

// Values.

export type FieldValue = string | number | string[] | null

/** What is stored for a task's field as the value the pages and the API use. */
export const typed = (kind: FieldKind, stored: string[] = []): FieldValue => {
  if (kind === "multi") return stored
  const [value] = stored
  if (value === undefined) return null
  return kind === "number" ? Number(value) : value
}

/** A task's stored values by field id. */
export const valuesOf = async (taskId: string) => {
  const rows = await db.select().from(taskFieldValues).where(eq(taskFieldValues.taskId, taskId))
  return new Map([...Map.groupBy(rows, (r) => r.fieldId)].map(([id, own]) => [id, own.map((r) => r.value)]))
}

/** A task's values as the API gives them. */
export const taskValues = async (m: Caller, task: { id: string; projectId: string }) => {
  const [fields, values] = await Promise.all([listFields(m, task.projectId), valuesOf(task.id)])
  return Object.fromEntries(fields.map((f) => [f.id, typed(f.kind, values.get(f.id))]))
}

const stored = ({ name, kind, options }: { name: string; kind: FieldKind; options: FieldOption[] }, value: FieldValue): string[] => {
  if (value === null || value === "") return []
  if (kind === "number") {
    if (typeof value !== "number") throw invalid(`"${name}" takes a number`)
    return [String(value)]
  }
  if (kind === "multi") {
    const ids = new Set(Array.isArray(value) ? value : [String(value)])
    if (![...ids].every((id) => options.some((o) => o.id === id))) throw invalid(`"${name}" has no such option`)
    return [...ids]
  }
  if (typeof value !== "string") throw invalid(`"${name}" takes one value`)
  if (kind === "select" && !options.some((o) => o.id === value)) throw invalid(`"${name}" has no such option`)
  if (kind === "date" && !(/^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.startsWith(value))) throw invalid(`"${name}" takes a date (YYYY-MM-DD)`)
  const text = value.trim()
  return text ? [text] : []
}

/** Checks values before anything is saved: fields of this project, each of its own kind. */
export const checkValues = async (m: Caller, projectId: string, input: z.output<typeof TaskFields>["fields"]): Promise<Map<string, string[]>> => {
  const wanted = Object.entries(input ?? {})
  if (!wanted.length) return new Map()
  const fields = await listFields(m, projectId)
  return new Map(
    wanted.map(([id, value]) => {
      const field = fields.find((f) => f.id === id)
      if (!field) throw invalid("No such field in this project")
      return [id, stored(field, value)]
    }),
  )
}

/** Saves what checkValues returned; other fields stay as they are. */
export const setValues = async (taskId: string, values: Map<string, string[]>) => {
  const [first, ...rest] = [...values].flatMap(([fieldId, own]) => [
    db.delete(taskFieldValues).where(and(eq(taskFieldValues.taskId, taskId), eq(taskFieldValues.fieldId, fieldId))),
    ...own.map((value) => db.insert(taskFieldValues).values({ taskId, fieldId, value })),
  ])
  if (first) await db.batch([first, ...rest])
}

/** The ids of the tasks with this option, for a filter. */
export const withOption = (fieldId: string, optionId: string) =>
  db.select({ id: taskFieldValues.taskId }).from(taskFieldValues).where(and(eq(taskFieldValues.fieldId, fieldId), eq(taskFieldValues.value, optionId)))

/** Values as people read them, for what the assistant asks: "Status: Open". */
export const describeValues = async (m: Caller, projectId: string, input: NonNullable<z.output<typeof TaskFields>["fields"]>) => {
  const fields = await listFields(m, projectId)
  return Object.entries(input).map(([id, value]) => {
    const field = fields.find((f) => f.id === id)
    const parts = value === null ? [] : [value].flat().map(String)
    const names = field && hasOptions(field.kind) ? parts.map((p) => field.options.find((o) => o.id === p)?.name ?? "?") : parts
    return `${field?.name ?? "?"}: ${names.join(", ") || "–"}`
  })
}
