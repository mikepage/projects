// The app's tables. After changing them: `pnpm db:generate` writes a migration.
// The auth tables come from auth.ts; Void generates those itself, so user ids
// here have no foreign key.
//
// `asana_gid` is the Asana id of an imported row (lib/import.ts): importing
// again skips what is already here.
import { type AnySQLiteColumn, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "void/schema-d1"
import { COLORS, FIELD_KINDS, FILE_STATES, type FieldOption, MAIL_CHOICES, PRIORITIES, REPEATS, SWIMLANES } from "../lib/values.ts"

export { sentMail } from "../lib/cloudflare-email/log.ts"

const id = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID())
const createdAt = () => integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date())
const updatedAt = () => integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()).$onUpdateFn(() => new Date())

/** Groups people and projects. Gives no access: everyone sees every project (lib/access.ts). */
export const teams = sqliteTable("teams", {
  id: id(),
  /** Who made it: may delete it, like owners and admins. */
  userId: text("user_id").notNull(),
  name: text("name").notNull(),
  createdAt: createdAt(),
})

export const teamMembers = sqliteTable(
  "team_members",
  {
    teamId: text("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId] }), index("team_members_user_idx").on(t.userId)],
)

export const projects = sqliteTable(
  "projects",
  {
    id: id(),
    /** Who made it: may delete it, like owners and admins. */
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    color: text("color", { enum: COLORS }).notNull().default("blue"),
    teamId: text("team_id").references(() => teams.id, { onDelete: "set null" }),
    /** Full kanban on its board: limits per column, columns that finish tasks, swimlanes. */
    kanban: integer("kanban", { mode: "boolean" }).notNull().default(false),
    swimlanes: text("swimlanes", { enum: SWIMLANES }).notNull().default("none"),
    /** Made to be copied (lib/templates.ts): not in the lists of projects, and its tasks are nobody's work yet. */
    template: integer("template", { mode: "boolean" }).notNull().default(false),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    asanaGid: text("asana_gid"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("projects_asana_idx").on(t.asanaGid)],
)

export const sections = sqliteTable(
  "sections",
  {
    id: id(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Kanban: how many open tasks it should hold at most. A warning, not a lock. */
    wipLimit: integer("wip_limit"),
    /** Kanban: a task that lands here is finished. */
    isDone: integer("is_done", { mode: "boolean" }).notNull().default(false),
    position: real("position").notNull(),
    asanaGid: text("asana_gid"),
  },
  (t) => [index("sections_project_idx").on(t.projectId, t.position)],
)

export const tasks = sqliteTable(
  "tasks",
  {
    id: id(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** Null for a subtask, which sits under its parent instead. */
    sectionId: text("section_id").references(() => sections.id, { onDelete: "cascade" }),
    parentId: text("parent_id").references((): AnySQLiteColumn => tasks.id, { onDelete: "cascade" }),
    /** Who made (or imported) it. */
    userId: text("user_id").notNull(),
    assigneeId: text("assignee_id"),
    /** An imported assignee without an account here: shown by name, linked once they get one (lib/users.ts). */
    assigneeName: text("assignee_name"),
    assigneeEmail: text("assignee_email"),
    title: text("title").notNull(),
    notes: text("notes").notNull().default(""),
    priority: text("priority", { enum: PRIORITIES }).notNull().default("none"),
    startOn: text("start_on"),
    dueOn: text("due_on"),
    /** Finishing it makes the next one (lib/tasks.ts); needs a due date. */
    repeat: text("repeat", { enum: REPEATS }).notNull().default("none"),
    /** When it came into its section, for a card's age on a kanban board. */
    movedAt: integer("moved_at", { mode: "timestamp_ms" }),
    completedAt: integer("completed_at", { mode: "timestamp_ms" }),
    /** The order in its section, or under its parent. */
    position: real("position").notNull(),
    asanaGid: text("asana_gid"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tasks_section_idx").on(t.sectionId, t.position),
    index("tasks_parent_idx").on(t.parentId, t.position),
    index("tasks_assignee_idx").on(t.assigneeId, t.completedAt),
    index("tasks_created_idx").on(t.createdAt),
    uniqueIndex("tasks_asana_idx").on(t.projectId, t.asanaGid),
  ],
)

export const comments = sqliteTable(
  "comments",
  {
    id: id(),
    taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    /** Null for an imported comment whose author has no account here. */
    userId: text("user_id"),
    authorName: text("author_name").notNull(),
    body: text("body").notNull(),
    asanaGid: text("asana_gid"),
    createdAt: createdAt(),
  },
  (t) => [index("comments_task_idx").on(t.taskId, t.createdAt), uniqueIndex("comments_asana_idx").on(t.taskId, t.asanaGid)],
)

/** Who hears about a task's comments (lib/followers.ts). */
export const taskFollowers = sqliteTable(
  "task_followers",
  {
    taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] })],
)

/** Tags are shared by all projects; made by using one for the first time. */
export const tags = sqliteTable("tags", { id: id(), name: text("name").notNull() }, (t) => [uniqueIndex("tags_name_idx").on(t.name)])

export const taskTags = sqliteTable(
  "task_tags",
  {
    taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    tagId: text("tag_id").notNull().references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.tagId] }), index("task_tags_tag_idx").on(t.tagId)],
)

/** Files with a task (lib/attachments.ts); the file itself is in R2 under its id. */
export const attachments = sqliteTable(
  "attachments",
  {
    id: id(),
    taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    /** Null for an imported file. */
    userId: text("user_id"),
    name: text("name").notNull(),
    type: text("type").notNull().default("application/octet-stream"),
    /** In bytes; null for a link. */
    size: integer("size"),
    status: text("status", { enum: FILE_STATES }).notNull().default("stored"),
    /** Where a link goes: for one still to copy, the file in Asana. */
    url: text("url"),
    asanaGid: text("asana_gid"),
    createdAt: createdAt(),
  },
  (t) => [index("attachments_task_idx").on(t.taskId, t.createdAt), uniqueIndex("attachments_asana_idx").on(t.taskId, t.asanaGid)],
)

/** A project's own fields (lib/fields.ts), such as Status or Type. */
export const customFields = sqliteTable(
  "custom_fields",
  {
    id: id(),
    projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind", { enum: FIELD_KINDS }).notNull(),
    /** What a select or multi picks from. An imported option keeps its Asana id. */
    options: text("options", { mode: "json" }).$type<FieldOption[]>().notNull().default([]),
    /** Shown in the list and on cards too. */
    onCard: integer("on_card", { mode: "boolean" }).notNull().default(true),
    position: real("position").notNull(),
    asanaGid: text("asana_gid"),
  },
  (t) => [index("custom_fields_project_idx").on(t.projectId, t.position), uniqueIndex("custom_fields_asana_idx").on(t.projectId, t.asanaGid)],
)

/** A task's values: the text, number, date or option id. A multi has a row per option. */
export const taskFieldValues = sqliteTable(
  "task_field_values",
  {
    taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    fieldId: text("field_id").notNull().references(() => customFields.id, { onDelete: "cascade" }),
    value: text("value").notNull(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.fieldId, t.value] }), index("task_field_values_field_idx").on(t.fieldId)],
)

/** Someone's inbox (lib/inbox.ts): a task (or tasks in a new project) given to them, a mention, or a comment on a task they follow. */
export const notifications = sqliteTable(
  "notifications",
  {
    id: id(),
    /** Whose inbox. */
    userId: text("user_id").notNull(),
    actorName: text("actor_name").notNull(),
    kind: text("kind", { enum: ["assigned", "project", "mentioned", "comment"] }).notNull(),
    taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    /** What was said; it goes with the comment. */
    commentId: text("comment_id").references(() => comments.id, { onDelete: "cascade" }),
    readAt: integer("read_at", { mode: "timestamp_ms" }),
    /** When it was mailed, or passed over for mail (lib/inbox-mail.ts). */
    mailedAt: integer("mailed_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt), index("notifications_mail_idx").on(t.mailedAt, t.createdAt)],
)

/** Someone's own choices; no row until there is one. */
export const preferences = sqliteTable("preferences", {
  userId: text("user_id").primaryKey(),
  mail: text("mail", { enum: MAIL_CHOICES }).notNull().default("all"),
  /** The language they last used the pages in, for their mail. */
  locale: text("locale"),
})

/** Someone's conversation with the assistant (lib/assistant.ts): one each, only ever their own. */
export const assistantChats = sqliteTable("assistant_chats", {
  userId: text("user_id").primaryKey(),
  /** What was said, as the model gets it: JSON, only ever added to. */
  messages: text("messages").notNull().default("[]"),
  /** `confirm` waits for a yes to the last tool calls; `running` is changing things. */
  state: text("state", { enum: ["idle", "confirm", "running"] }).notNull().default("idle"),
  /** Set while an answer is being made, so two tabs don't run at once. */
  busyAt: integer("busy_at", { mode: "timestamp_ms" }),
  /** Questions to the model on `day`, for the daily limit. */
  day: text("day").notNull().default(""),
  used: integer("used").notNull().default(0),
})
