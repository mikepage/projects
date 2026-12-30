// Input schemas: Void validates requests with them (defineHandler.withValidator),
// in the API routes and the pages' actions alike.
import * as z from "zod"
import { COLORS, FIELD_KINDS, MAIL_CHOICES, PRIORITIES, REPEATS, SWIMLANES } from "./values.ts"

export const Id = z.string().min(1).max(64)
export const IdParams = z.object({ id: Id })
export const FileParams = z.object({ id: Id, file: Id })
export const FileName = z.object({ name: z.string().trim().min(1, "Give the file a name").max(500) })
export const IdBody = z.object({ id: Id })
const day = z.iso.date("Use YYYY-MM-DD").nullable()

export const ProjectCreate = z.object({
  name: z.string().trim().min(1, "Give the project a name").max(200),
  description: z.string().max(5000).optional(),
  color: z.enum(COLORS).optional(),
  teamId: Id.nullable().optional(),
  kanban: z.boolean().optional(),
  swimlanes: z.enum(SWIMLANES).optional(),
})
/** On the pages: a project, or a template for them. */
export const ProjectNew = ProjectCreate.extend({ template: z.boolean().optional() })
export const TemplateSave = z.object({ name: ProjectCreate.shape.name })
/** `startOn` is where its first date goes; without one the tasks get no dates. */
export const TemplateUse = TemplateSave.extend({ startOn: day, assignees: z.boolean() })
export const ProjectUpdate = ProjectCreate.partial().extend({ archived: z.boolean().optional() })

export const SectionName = z.object({ name: z.string().trim().min(1, "Give the section a name").max(100) })
export const SectionUpdate = SectionName.extend(IdBody.shape).extend({
  wipLimit: z.number().int().min(1, "A limit is at least 1").max(999).nullable().optional(),
  isDone: z.boolean().optional(),
})
/** A section or a field, one place back or on. */
export const MoveBody = IdBody.extend({ by: z.union([z.literal(-1), z.literal(1)]) })

const FieldBody = z.object({
  name: z.string().trim().min(1, "Give the field a name").max(100),
  /** One without an id is new; one left out goes, with the values that had it. */
  options: z.array(z.object({ id: Id.optional(), name: z.string().trim().min(1, "Give each option a name").max(100), color: z.enum(COLORS) })).max(500).default([]),
  onCard: z.boolean(),
})
export const FieldCreate = FieldBody.extend({ kind: z.enum(FIELD_KINDS) })
/** Its kind stays: the values are of that kind. */
export const FieldUpdate = FieldBody.extend(IdBody.shape)

export const TaskFields = z.object({
  title: z.string().trim().min(1, "Give the task a title").max(500),
  notes: z.string().max(50_000).optional(),
  assigneeId: Id.nullable().optional(),
  priority: z.enum(PRIORITIES).optional(),
  startOn: day.optional(),
  dueOn: day.optional(),
  repeat: z.enum(REPEATS).optional(),
  /** Its tags by name; new names become tags. */
  tags: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  fields: z
    .record(Id, z.union([z.string().max(2000), z.number(), z.array(Id).max(100), z.null()]))
    .optional()
    .describe("The project's own fields by field id: text, a number, a YYYY-MM-DD date, an option id (select) or a list of option ids (multi). null clears one; fields left out stay."),
})
/** `sectionId` defaults to the project's first; a `parentId` makes it a subtask, which has no section. */
export const TaskInProject = TaskFields.extend({ sectionId: Id.optional(), parentId: Id.optional() })
export const TaskCreate = TaskInProject.extend({ projectId: Id })
export const TaskUpdate = TaskFields.partial().extend({ done: z.boolean().optional() })

/** To a section, before one of its tasks, or to its end. */
export const TaskMove = z.object({
  sectionId: Id,
  beforeId: Id.nullable().default(null),
  /** Dropped in another swimlane. */
  assigneeId: Id.nullable().optional(),
  priority: z.enum(PRIORITIES).optional(),
})

export const TeamSave = z.object({ name: z.string().trim().min(1, "Give the team a name").max(100), members: z.array(Id).max(500) })
export const TeamUpdate = TeamSave.extend(IdBody.shape)
export const InboxRead = z.object({ taskId: Id.optional() })
export const InboxMail = z.object({ mail: z.enum(MAIL_CHOICES) })
export const Follow = z.object({ following: z.boolean() })

export const CommentCreate = z.object({ body: z.string().trim().min(1, "Write something first").max(20_000) })

/** To the assistant: something new, or a yes or no to what it wants to do. */
export const AssistantInput = z.union([
  z.object({ text: z.string().trim().min(1).max(10_000), taskId: Id.optional() }),
  z.object({ confirm: z.string().min(1).max(200), yes: z.boolean() }),
])

export const TaskList = z.object({
  q: z.string().max(200).optional(),
  projectId: Id.optional(),
  /** A user's id, or "me". */
  assignee: Id.optional(),
  done: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  /** From the previous page's `nextCursor`. */
  cursor: z.string().max(100).optional(),
})

/** A project page's URL: the view, its filters and the open task. Anything odd falls back. */
export const ProjectQuery = z.object({
  view: z.enum(["list", "board", "calendar"]).catch("list"),
  q: z.string().max(200).catch(""),
  assignee: z.string().max(64).catch(""),
  tag: z.string().max(60).catch(""),
  /** "fieldId:optionId" */
  field: z.string().max(130).catch(""),
  done: z.literal("1").optional().catch(undefined),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().catch(undefined),
  task: Id.optional().catch(undefined),
})

// The Asana import. The token is used for the request and never stored.
const Token = z.string().trim().min(10, "Paste your Asana token").max(500)
export const AsanaConnect = z.object({ token: Token })
export const AsanaImport = z.object({ token: Token, gid: z.string().regex(/^\d{1,30}$/), completed: z.boolean(), comments: z.boolean(), files: z.boolean() })
/** `after` is where the last call stopped. */
export const AsanaFiles = z.object({ token: Token, projectId: Id, after: Id.nullable() })
export const CsvImport = z.object({ name: z.string().trim().min(1, "Give the project a name").max(200), csv: z.string().min(1, "Choose a CSV file").max(10_000_000, "This file is over 10 MB") })

const Role = z.enum(["owner", "admin", "member", "viewer"])
export const UserAdd = z.object({ name: z.string().trim().min(1).max(200), email: z.email().max(320), role: Role })
/** `password` only when it changes; ignored behind Cloudflare Access. */
export const UserUpdate = UserAdd.extend({ id: Id, password: z.string().min(10).max(128).optional() })
