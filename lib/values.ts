// The fixed choices, for the tables, the input schemas and the pages alike.
// No imports: safe in the browser bundle.
export const COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const
export type Color = (typeof COLORS)[number]

export const PRIORITIES = ["none", "low", "medium", "high"] as const
export type Priority = (typeof PRIORITIES)[number]

export const REPEATS = ["none", "daily", "weekdays", "weekly", "biweekly", "monthly", "yearly"] as const
export type Repeat = (typeof REPEATS)[number]

/** What a project's own field holds; the last two pick from its options. */
export const FIELD_KINDS = ["text", "number", "date", "select", "multi"] as const
export type FieldKind = (typeof FIELD_KINDS)[number]
export const hasOptions = (kind: FieldKind) => kind === "select" || kind === "multi"
export interface FieldOption {
  id: string
  name: string
  color: Color
}

/** The biggest file to attach. Cloudflare refuses a bigger request itself. */
export const MAX_FILE_BYTES = 100_000_000
/** A file here, one still to copy from Asana, or a link to somewhere else. */
export const FILE_STATES = ["stored", "pending", "link"] as const

/** What someone gets by mail from their inbox: everything, only mentions and tasks given to them, or nothing. */
export const MAIL_CHOICES = ["all", "direct", "none"] as const
export type MailChoice = (typeof MAIL_CHOICES)[number]

/** A kanban board's rows. */
export const SWIMLANES = ["none", "assignee", "priority"] as const
export type Swimlanes = (typeof SWIMLANES)[number]
