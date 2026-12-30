// Reading Asana, two ways, into one shape that lib/import.ts saves:
// its API with a personal access token, and the CSV its projects export.
// The token goes to app.asana.com and nowhere else: not stored, not logged.
import { accessError } from "./errors.ts"
import { type Color, type FieldKind, type FieldOption, hasOptions } from "./values.ts"

export interface ImportedPerson {
  name: string
  email: string | null
}
export interface ImportedTask {
  /** Its Asana id, or for a CSV row without one, its row. */
  key: string
  gid: string | null
  /** The `key` of the task it is a subtask of. Parents come before their subtasks. */
  parent: string | null
  /** Index in `sections`; ignored for a subtask. */
  section: number
  title: string
  notes: string
  assignee: ImportedPerson | null
  followers: ImportedPerson[]
  startOn: string | null
  dueOn: string | null
  tags: string[]
  createdAt: number | null
  completedAt: number | null
  comments: { gid: string; author: ImportedPerson; body: string; createdAt: number }[]
  files: ImportedFile[]
  /** Its values by the field's `key`, as lib/fields.ts stores them. */
  fields: Map<string, string[]>
}
/** A file in Asana, copied after the import (openAsanaFile); or a link to Google Drive and the like. */
export interface ImportedFile {
  gid: string
  name: string
  size: number | null
  link: boolean
  url: string
  createdAt: number | null
}
export interface ImportedField {
  key: string
  gid: string | null
  name: string
  kind: FieldKind
  options: FieldOption[]
}
export interface ImportedProject {
  gid: string | null
  name: string
  description: string
  color: Color
  sections: { gid: string | null; name: string }[]
  fields: ImportedField[]
  tasks: ImportedTask[]
}

const NO_SECTION = "Untitled section"
const time = (value: string | null | undefined) => {
  const ms = value ? Date.parse(value) : NaN
  return Number.isNaN(ms) ? null : ms
}
const day = (value: string | null | undefined) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) && time(value) !== null ? value : null)

const tagNames = (names: string[]) => names.map((n) => n.trim().slice(0, 60)).filter(Boolean)

// The API: https://developers.asana.com/reference/rest-api-reference

const BASE = "https://app.asana.com/api/1.0"
const TASK_FIELDS =
  "name,notes,completed,completed_at,created_at,start_on,due_on,resource_subtype,num_subtasks,assignee.name,assignee.email,followers.name,followers.email,tags.name,memberships.project.gid,memberships.section.gid,custom_fields.gid,custom_fields.resource_subtype,custom_fields.number_value,custom_fields.text_value,custom_fields.date_value.date,custom_fields.enum_value.gid,custom_fields.multi_enum_values.gid,custom_fields.display_value"
const FIELD_SETTINGS = ["gid", "name", "resource_subtype", "enum_options.gid", "enum_options.name", "enum_options.color", "enum_options.enabled"].map((f) => `custom_field_settings.custom_field.${f}`).join(",")

interface ApiPerson { name?: string; email?: string }
interface ApiField { gid: string; name: string; resource_subtype: string; enum_options?: { gid: string; name: string; color?: string | null; enabled?: boolean }[] }
interface ApiValue {
  gid: string
  resource_subtype: string
  number_value?: number | null
  text_value?: string | null
  date_value?: { date?: string | null } | null
  enum_value?: { gid: string } | null
  multi_enum_values?: { gid: string }[] | null
  display_value?: string | null
}
interface ApiTask {
  gid: string
  name: string
  notes?: string
  completed: boolean
  completed_at: string | null
  created_at: string
  start_on: string | null
  due_on: string | null
  resource_subtype?: string
  num_subtasks?: number
  assignee: ApiPerson | null
  followers?: ApiPerson[]
  tags?: { name: string }[]
  memberships?: { project?: { gid: string }; section?: { gid: string } }[]
  custom_fields?: ApiValue[]
}
interface ApiFile { gid: string; name?: string; resource_subtype?: string; size?: number | null; view_url?: string | null; permanent_url?: string | null; created_at?: string }
interface ApiStory { gid: string; type: string; text?: string; created_at: string; created_by: ApiPerson | null }

export interface AsanaOptions {
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<unknown>
}

const client = (token: string, { fetch: send = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }: AsanaOptions) => {
  const get = async <T>(url: URL): Promise<{ data: T; next_page?: { offset: string } | null }> => {
    for (let attempt = 1; ; attempt++) {
      const res = await send(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } })
      if (res.ok) return res.json()
      await res.body?.cancel()
      if ((res.status === 429 || res.status >= 500) && attempt < 5) {
        // Asana says how long to wait when its rate limit is hit.
        const wait = Number(res.headers.get("retry-after"))
        await sleep(Math.min(wait > 0 ? wait : attempt, 60) * 1000)
        continue
      }
      if (res.status === 401) throw accessError(422, "Asana refused this token", "ASANA_TOKEN")
      if (res.status === 403 || res.status === 404) throw accessError(422, "This token can't open that in Asana", "ASANA_NOT_FOUND")
      throw accessError(422, `Asana answered with an error (${res.status}). Try again later.`, "ASANA_FAILED")
    }
  }
  const url = (path: string, params: Record<string, string>) => {
    const u = new URL(BASE + path)
    for (const [key, value] of Object.entries(params)) u.searchParams.set(key, value)
    return u
  }
  return {
    one: async <T>(path: string, fields: string) => (await get<T>(url(path, { opt_fields: fields }))).data,
    all: async <T>(path: string, fields: string, params: Record<string, string> = {}) => {
      const rows: T[] = []
      const page = url(path, { ...params, opt_fields: fields, limit: "100" })
      for (;;) {
        const res = await get<T[]>(page)
        rows.push(...res.data)
        if (!res.next_page) return rows
        page.searchParams.set("offset", res.next_page.offset)
      }
    },
  }
}

/** `fn` over the items, a few at a time, in order. */
export const mapLimit = async <T, R>(items: T[], fn: (item: T) => Promise<R>, limit = 5) => {
  const out = new Array<R>(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i]!)
      }
    }),
  )
  return out
}

/** The projects a token can open, by workspace. */
export const asanaProjects = async (token: string, options: AsanaOptions = {}) => {
  const api = client(token, options)
  const workspaces = await api.all<{ gid: string; name: string }>("/workspaces", "name")
  return mapLimit(workspaces, async (w) => ({
    name: w.name,
    projects: (await api.all<{ gid: string; name: string }>("/projects", "name", { workspace: w.gid, archived: "false" })).map(({ gid, name }) => ({ gid, name })),
  }))
}

const asanaColor = (color: string | null | undefined): Color => {
  const name = (color ?? "").replace(/^(dark|light)-/, "")
  const map: Record<string, Color> = { red: "red", orange: "orange", "warm-gray": "gray", brown: "orange", green: "green", teal: "teal", blue: "blue", purple: "purple", pink: "pink", yellow: "yellow" }
  return map[name] ?? "blue"
}
/** An option's colour: Asana has more of them than we do. */
const optionColor = (color: string | null | undefined): Color => {
  const map: Record<string, Color> = { red: "red", orange: "orange", "yellow-orange": "orange", yellow: "yellow", "yellow-green": "green", green: "green", "blue-green": "teal", aqua: "teal", blue: "blue", indigo: "purple", purple: "purple", magenta: "pink", "hot-pink": "pink", pink: "pink" }
  return map[color ?? ""] ?? "gray"
}

/** People, formulas and the like come over as the text Asana shows. */
const FIELD_KIND: Record<string, FieldKind> = { text: "text", number: "number", date: "date", enum: "select", multi_enum: "multi" }
const kindOf = (subtype: string): FieldKind => FIELD_KIND[subtype] ?? "text"
const MAX_TEXT = 2000

const valueOf = (v: ApiValue): string[] => {
  const kind = kindOf(v.resource_subtype)
  if (kind === "multi") return [...new Set((v.multi_enum_values ?? []).map((o) => o.gid))]
  const value =
    kind === "select" ? v.enum_value?.gid : kind === "number" ? v.number_value : kind === "date" ? day(v.date_value?.date) : v.resource_subtype === "text" ? v.text_value : v.display_value
  const text = String(value ?? "").trim().slice(0, MAX_TEXT)
  return text ? [text] : []
}

/** `asana` is a file in Asana itself; every other kind lives elsewhere. */
const fileOf = (a: ApiFile): ImportedFile[] => {
  const link = a.resource_subtype !== "asana"
  const url = link ? (a.view_url ?? a.permanent_url) : (a.permanent_url ?? "https://app.asana.com/")
  // Only what a page can safely link to.
  if (!url || !/^https?:\/\//i.test(url) || !URL.canParse(url)) return []
  return [{ gid: a.gid, name: a.name || new URL(url).host, size: link ? null : (a.size ?? null), link, url, createdAt: time(a.created_at) }]
}

const person = (p: ApiPerson | null | undefined): ImportedPerson | null => (p?.name || p?.email ? { name: p.name || p.email!, email: p.email ?? null } : null)

/** A whole project: its sections, tasks, subtasks at every depth and, when asked, comments and what is attached. */
export const readAsanaProject = async (token: string, gid: string, want: { completed: boolean; comments: boolean; files: boolean }, options: AsanaOptions = {}): Promise<ImportedProject> => {
  const api = client(token, options)
  const project = await api.one<{ name: string; notes?: string; color: string | null; custom_field_settings?: { custom_field: ApiField }[] }>(`/projects/${gid}`, `name,notes,color,${FIELD_SETTINGS}`)
  const apiFields = (project.custom_field_settings ?? []).map((s) => s.custom_field)
  const apiSections = await api.all<{ gid: string; name: string }>(`/projects/${gid}/sections`, "name")
  const sections: ImportedProject["sections"] = apiSections.map((s) => ({ gid: s.gid, name: s.name || NO_SECTION }))
  if (!sections.length) sections.push({ gid: null, name: NO_SECTION })

  const keep = (t: ApiTask) => t.resource_subtype !== "section" && (want.completed || !t.completed)
  const seen = new Set<string>()
  const tasks: ImportedTask[] = []
  // Level by level, so a parent is always before its subtasks.
  let level = (await api.all<ApiTask>(`/projects/${gid}/tasks`, TASK_FIELDS)).filter(keep).map((task) => ({ task, parent: null as string | null }))
  while (level.length) {
    const fresh = level.filter(({ task }) => !seen.has(task.gid) && seen.add(task.gid))
    const stories = want.comments ? await mapLimit(fresh, ({ task }) => api.all<ApiStory>(`/tasks/${task.gid}/stories`, "type,text,created_at,created_by.name,created_by.email")) : []
    const files = want.files ? await mapLimit(fresh, ({ task }) => api.all<ApiFile>("/attachments", "name,resource_subtype,size,view_url,permanent_url,created_at", { parent: task.gid })) : []
    fresh.forEach(({ task, parent }, i) => {
      const section = task.memberships?.find((k) => k.project?.gid === gid)?.section?.gid
      tasks.push({
        key: task.gid,
        gid: task.gid,
        parent,
        section: Math.max(0, sections.findIndex((s) => s.gid === section)),
        title: task.name,
        notes: task.notes ?? "",
        assignee: person(task.assignee),
        followers: (task.followers ?? []).flatMap((p) => person(p) ?? []),
        startOn: day(task.start_on),
        dueOn: day(task.due_on),
        tags: tagNames((task.tags ?? []).map((k) => k.name)),
        createdAt: time(task.created_at),
        completedAt: task.completed ? (time(task.completed_at) ?? time(task.created_at)) : null,
        comments: (stories[i] ?? [])
          .filter((s) => s.type === "comment" && s.text)
          .map((s) => ({ gid: s.gid, author: person(s.created_by) ?? { name: "Asana", email: null }, body: s.text!, createdAt: time(s.created_at) ?? 0 })),
        files: (files[i] ?? []).flatMap(fileOf),
        // A task in several projects has the fields of all of them.
        fields: new Map((task.custom_fields ?? []).filter((v) => apiFields.some((f) => f.gid === v.gid)).map((v) => [v.gid, valueOf(v)])),
      })
    })
    const parents = fresh.filter(({ task }) => task.num_subtasks)
    const children = await mapLimit(parents, ({ task }) => api.all<ApiTask>(`/tasks/${task.gid}/subtasks`, TASK_FIELDS))
    level = parents.flatMap(({ task }, i) => children[i]!.filter(keep).map((child) => ({ task: child, parent: task.gid })))
  }
  // Switched-off options only while a task still has them.
  const used = new Set(tasks.flatMap((t) => [...t.fields.values()].flat()))
  const fields = apiFields.map((f): ImportedField => {
    const kind = kindOf(f.resource_subtype)
    const options = hasOptions(kind) ? (f.enum_options ?? []).filter((o) => o.enabled !== false || used.has(o.gid)).map((o) => ({ id: o.gid, name: o.name, color: optionColor(o.color) })) : []
    return { key: f.gid, gid: f.gid, name: f.name, kind, options }
  })
  return { gid, name: project.name, description: project.notes ?? "", color: asanaColor(project.color), sections, fields, tasks }
}

/** A file's contents, or null when Asana has none for it (any more). */
export const openAsanaFile = async (token: string, gid: string, options: AsanaOptions = {}) => {
  const { download_url } = await client(token, options).one<{ download_url?: string | null }>(`/attachments/${gid}`, "download_url")
  if (!download_url?.startsWith("https://")) return null
  // A signed address on Asana's storage, good for a few minutes: the token isn't sent there.
  const res = await (options.fetch ?? fetch)(download_url)
  if (res.ok && res.body) return res
  await res.body?.cancel()
  return null
}

// The CSV: a project's ⌄ menu, Export/Print, CSV.

/** RFC 4180: quoted fields may hold commas, line breaks and doubled quotes. */
export const parseCsv = (text: string) => {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let quoted = false
  const src = text.replace(/^\uFEFF/, "")
  const endRow = () => {
    row.push(field)
    if (row.some((f) => f !== "")) rows.push(row)
    row = []
    field = ""
  }
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!
    if (quoted) {
      if (ch !== '"') field += ch
      else if (src[i + 1] === '"') {
        field += '"'
        i++
      } else quoted = false
    } else if (ch === '"') quoted = true
    else if (ch === ",") {
      row.push(field)
      field = ""
    } else if (ch === "\n") endRow()
    else if (ch !== "\r") field += ch
  }
  if (field || row.length) endRow()
  return rows
}

/** The columns every export has; any other is one of the project's own fields. */
const OWN_COLUMNS = new Set(["task id", "created at", "completed at", "last modified", "name", "task name", "section/column", "section", "assignee", "assignee email", "start date", "due date", "tags", "notes", "description", "projects", "parent task", "blocked by (dependencies)", "blocking (dependencies)"])

/** A CSV doesn't say what kind a field is: short values that come back make a pick list, the rest is text. */
const csvField = (key: string, name: string, values: string[]): ImportedField => {
  const names = [...new Set(values)]
  const pick = names.length < values.length && names.length <= 30 && names.every((v) => v.length <= 60)
  return { key, gid: null, name, kind: pick ? "select" : "text", options: pick ? names.map((v) => ({ id: crypto.randomUUID(), name: v, color: "gray" as const })) : [] }
}

/**
 * An Asana CSV export. It names a subtask's parent by title only, so a
 * subtask goes under the closest task above it with that title.
 */
export const readAsanaCsv = (name: string, csv: string): ImportedProject => {
  const [header = [], ...rows] = parseCsv(csv)
  const columns = header.map((h) => h.trim().toLowerCase())
  const column = (...names: string[]) => names.map((n) => columns.indexOf(n)).find((i) => i >= 0) ?? -1
  const at = {
    gid: column("task id"),
    title: column("name", "task name"),
    section: column("section/column", "section"),
    assignee: column("assignee"),
    email: column("assignee email"),
    start: column("start date"),
    due: column("due date"),
    notes: column("notes", "description"),
    tags: column("tags"),
    parent: column("parent task"),
    created: column("created at"),
    completed: column("completed at"),
  }
  if (at.title < 0) throw accessError(422, "This isn't an Asana export: it has no Name column", "CSV_FORMAT")

  const fields = columns.flatMap((c, i) => {
    const values = OWN_COLUMNS.has(c) || !c ? [] : rows.map((r) => (r[i] ?? "").trim()).filter(Boolean)
    return values.length ? [{ at: i, field: csvField(String(i), header[i]!.trim(), values) }] : []
  })
  const sections: ImportedProject["sections"] = []
  const latest = new Map<string, string>()
  const gids = new Set<string>()
  const tasks = rows.flatMap((row, i): ImportedTask[] => {
    const get = (index: number) => (index >= 0 ? (row[index] ?? "").trim() : "")
    const title = get(at.title)
    if (!title) return []
    const id = get(at.gid)
    const gid = /^\d+$/.test(id) && !gids.has(id) ? id : null
    if (gid) gids.add(gid)
    const key = gid ?? `row-${i}`
    const parent = latest.get(get(at.parent)) ?? null
    latest.set(title, key)
    let section = 0
    if (!parent) {
      const sectionName = get(at.section) || NO_SECTION
      section = sections.findIndex((s) => s.name === sectionName)
      if (section < 0) section = sections.push({ gid: null, name: sectionName }) - 1
    }
    const who = get(at.assignee)
    const email = get(at.email)
    return [
      {
        key,
        gid,
        parent,
        section,
        title,
        notes: get(at.notes),
        assignee: person({ name: who, email: email || undefined }),
        followers: [],
        startOn: day(get(at.start)),
        dueOn: day(get(at.due)),
        tags: tagNames(get(at.tags).split(",")),
        createdAt: time(get(at.created)),
        completedAt: time(get(at.completed)),
        comments: [],
        files: [],
        fields: new Map(
          fields.map(({ at, field }) => {
            const value = get(at).slice(0, MAX_TEXT)
            return [field.key, !value ? [] : field.kind === "select" ? field.options.filter((o) => o.name === value).map((o) => o.id) : [value]]
          }),
        ),
      },
    ]
  })
  if (!sections.length) sections.push({ gid: null, name: NO_SECTION })
  return { gid: null, name, description: "", color: "blue", sections, fields: fields.map((f) => f.field), tasks }
}
