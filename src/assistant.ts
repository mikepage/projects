// What the chat shows, shared by the server (lib/assistant.ts) and the page.

/** A task's new values by field, names for ids; enum values are translated on the page. */
export type Changes = Partial<Record<"title" | "project" | "assignee" | "section" | "due" | "start" | "priority" | "repeat" | "done" | "tags" | "fields" | "description" | "subtasks" | "comment" | "template" | "tasks" | "assignees", string | boolean | null>>

/** One thing the assistant wants to do, for the user to say yes to. */
export interface Planned {
  kind: "create" | "update" | "delete" | "comment" | "project" | "template"
  title: string
  changes: Changes
  /** The user's role doesn't allow it, or it is gone: a yes skips it. */
  refused?: boolean
}

export type Entry =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "did"; tool: string; items: { title: string; href: string | null; failed: boolean }[] }
  | { kind: "declined" }

/** While it works: the tool it is using, or why it stopped. */
export type Progress = { tool: string } | { error: string }

export type Inline = { text: string; bold?: boolean; href?: string }
export type Line = { bullet: boolean; parts: Inline[] }

/**
 * The little markdown the assistant writes: lines, bullets, bold, and links to
 * this app's own tasks and projects. A link to anywhere else stays plain text,
 * so nothing it read in a task can send someone to another site.
 */
export const parseText = (text: string): Line[] =>
  text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const bullet = /^\s*([-*]|\d+\.)\s+/.exec(line)
      const rest = (bullet ? line.slice(bullet[0].length) : line).replace(/^#+\s+/, "")
      const parts: Inline[] = []
      let at = 0
      for (const m of rest.matchAll(/\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g)) {
        if (m.index > at) parts.push({ text: rest.slice(at, m.index) })
        const own = m[3] && /^\/(tasks|projects)\/[\w-]+$/.test(m[3])
        parts.push(m[1] ? { text: m[1], bold: true } : own ? { text: m[2]!, href: m[3]! } : { text: m[2]! })
        at = m.index + m[0].length
      }
      if (at < rest.length) parts.push({ text: rest.slice(at) })
      return { bullet: Boolean(bullet), parts }
    })
