// The small parts of a task: its tick, due date, priority, tags, project mark,
// the line to add one, and what it shows in a row or on a card.
import { Badge, cn } from "@cloudflare/kumo"
import { ArrowsClockwiseIcon, ChatCircleIcon, CheckIcon, PaperclipIcon, TreeStructureIcon } from "@phosphor-icons/react"
import { type FormEvent, type ReactNode, useState } from "react"
import type { Chip, TaskSummary } from "../../lib/tasks.ts"
import type { Color, Priority } from "../../lib/values.ts"
import { useI18n } from "../i18n.ts"
import { Avatar, Link } from "./kit.tsx"

/** A project's or option's colour as a small square. */
export const Dot = ({ color, large }: { color: Color; large?: boolean }) => <span aria-hidden className={cn(`c-${color} shrink-0 rounded-sm bg-dot`, large ? "size-4" : "size-2.5")} />

/** A due date, red once it has passed and green today. */
export const Due = ({ day, today, done }: { day: string | null; today: string; done?: boolean }) => {
  const { f } = useI18n()
  if (!day) return null
  const tone = done || day > today ? "text-kumo-subtle" : day < today ? "text-kumo-danger" : "text-kumo-success"
  return <time dateTime={day} className={cn("text-xs whitespace-nowrap", tone)}>{f.date(day, { day: "numeric", month: "short", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) })}</time>
}

const variants = { low: "secondary", medium: "warning", high: "error" } as const
/** A task's priority; nothing for none. */
export const PriorityBadge = ({ priority }: { priority: Priority }) => {
  const { t } = useI18n()
  return priority === "none" ? null : <Badge variant={variants[priority]}>{t(`priority.${priority}`)}</Badge>
}

/** The round tick that finishes or reopens a task. */
export const CheckButton = ({ done, title, disabled, onToggle }: { done: boolean; title: string; disabled?: boolean; onToggle: () => void }) => {
  const { t } = useI18n()
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={done}
      aria-label={t(done ? "task.reopenNamed" : "task.completeNamed", { title })}
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
      className={cn("grid size-5 shrink-0 cursor-pointer place-items-center rounded-full border transition-colors disabled:cursor-default", done ? "border-transparent bg-kumo-success text-white" : "border-kumo-line text-transparent enabled:hover:border-kumo-success enabled:hover:text-kumo-success")}
    >
      <CheckIcon size={12} weight="bold" />
    </button>
  )
}

/** "Add task…": a line that adds on Enter and stays ready for the next one. The parent saves and says whether it worked, so a failed title isn't lost. */
export const QuickAdd = ({ placeholder, save, className }: { placeholder: string; save: (title: string) => Promise<boolean>; className?: string }) => {
  const [title, setTitle] = useState("")
  const [pending, setPending] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const value = title.trim()
    if (!value || pending) return
    setPending(true)
    if (await save(value)) setTitle("")
    setPending(false)
  }
  return (
    <form onSubmit={(e) => void submit(e)} className={className}>
      <input type="text" maxLength={500} placeholder={placeholder} aria-label={placeholder} readOnly={pending} value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded-md bg-transparent px-2 py-1.5 text-kumo-default outline-none placeholder:text-kumo-placeholder hover:bg-kumo-tint focus:bg-kumo-base focus:ring focus:ring-kumo-focus" />
    </form>
  )
}

export const Tag = ({ color, title, children }: { color?: Color | null; title?: string; children: ReactNode }) => (
  <span title={title} className={cn("inline-flex max-w-40 items-center gap-1 truncate rounded px-1.5 py-0.5 text-xs", color ? `c-${color} bg-dot-tint` : "bg-kumo-tint text-kumo-subtle")}>{children}</span>
)

const Count = ({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) => (
  <span title={title} className="inline-flex items-center gap-1 text-xs whitespace-nowrap text-kumo-subtle">{icon}{children}</span>
)

/** The link to a project, with its mark. */
export const ProjectMark = ({ project, className }: { project: { name: string; color: Color }; className?: string }) => (
  <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-sm text-kumo-subtle", className)}>
    <Dot color={project.color} />
    <span className="truncate">{project.name}</span>
  </span>
)

/** What a task shows in a row or on a card: the tick, its title and the rest. `now` (kanban) shows how long an open task has been in its column. */
export const TaskLine = ({ task, today, href, disabled, now, card, onToggle }: { task: TaskSummary; today: string; href: string; disabled: boolean; now?: number; card?: boolean; onToggle: () => void }) => {
  const { t, f } = useI18n()
  const show = ({ kind, text }: Chip) => (kind === "date" ? f.date(text) : kind === "number" ? f.number(Number(text), { maximumFractionDigits: 10 }) : text)
  const age = now && !task.done ? Math.floor((now - task.movedAt) / 86_400_000) : 0
  // In a row on a phone only the priority, the date and who has it.
  const extra = card ? "contents" : "hidden sm:contents"
  return (
    <>
      <CheckButton done={task.done} title={task.title} disabled={disabled} onToggle={onToggle} />
      <Link href={href} draggable={false} preserveScroll className={cn("min-w-0 flex-1 text-kumo-default no-underline wrap-anywhere after:absolute after:inset-0", task.done && "text-kumo-subtle line-through")}>{task.title}</Link>
      <span className={cn("flex flex-wrap items-center gap-2 empty:hidden", card ? "basis-full pl-7" : "justify-end")}>
        <span className={extra}>
          {task.tags.map((tag) => <Tag key={tag}>{tag}</Tag>)}
          {task.chips.map((chip, i) => (
            <Tag key={i} color={chip.color} title={`${chip.field}: ${show(chip)}`}>
              <span className="sr-only">{chip.field}: </span>
              {show(chip)}
            </Tag>
          ))}
          {task.subtasks > 0 && <Count icon={<TreeStructureIcon />} title={t("task.subtaskCount", { done: task.subtasksDone, total: task.subtasks })}><span>{`${task.subtasksDone}/${task.subtasks}`}</span></Count>}
          {task.comments > 0 && <Count icon={<ChatCircleIcon />} title={t("task.commentCount", { count: task.comments })}>{task.comments}</Count>}
          {task.files > 0 && <Count icon={<PaperclipIcon />} title={t("files.count", { count: task.files })}>{task.files}</Count>}
          {task.repeat !== "none" && <Count icon={<ArrowsClockwiseIcon />} title={t(`repeat.${task.repeat}`)}><span className="sr-only">{t(`repeat.${task.repeat}`)}</span></Count>}
        </span>
        <PriorityBadge priority={task.priority} />
        {age > 0 && <span className="text-xs text-kumo-subtle">{t("section.age", { count: age })}</span>}
        <Due day={task.dueOn} today={today} done={task.done} />
        {task.assignee && <Avatar name={task.assignee} size="xs" named />}
      </span>
    </>
  )
}
