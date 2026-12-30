// The board of a project with full kanban: a limit per column, columns that
// finish tasks, and swimlanes. A card dropped in another lane gets that
// lane's assignee or priority. The task beside the board does the same
// without a mouse.
import { cn } from "@cloudflare/kumo"
import { CheckCircleIcon } from "@phosphor-icons/react"
import { type DragEvent, Fragment, type ReactNode, useState } from "react"
import type { TaskSummary } from "../../lib/tasks.ts"
import { PRIORITIES, type Priority, type Swimlanes } from "../../lib/values.ts"
import { useI18n } from "../i18n.ts"
import { Avatar } from "./kit.tsx"
import { QuickAdd, TaskLine } from "./parts.tsx"

export interface Column { id: string; name: string; wipLimit: number | null; isDone: boolean; open: number; tasks: TaskSummary[] }
export interface LaneChange { assigneeId?: string | null; priority?: Priority }
interface Lane { key: string; label: string; person: boolean; change: LaneChange; has: (task: TaskSummary) => boolean }

/** A card's looks on a board, also in pages/projects/[id].tsx. */
export const cardClass = (s: { open: boolean; dragged: boolean; before: boolean; done: boolean }) =>
  cn("relative flex flex-wrap items-start gap-x-2 gap-y-1.5 rounded-lg bg-kumo-base p-2.5 shadow-xs ring ring-kumo-hairline hover:ring-kumo-line", s.open && "ring-2 ring-kumo-brand", s.dragged && "opacity-40", s.done && "opacity-70", s.before && "drop-before")

/** Whether the pointer is over the lower half of what it is on. */
export const lowerHalf = (e: DragEvent) => {
  const box = e.currentTarget.getBoundingClientRect()
  return e.clientY > box.top + box.height / 2
}

export default function KanbanBoard({ sections, swimlanes, today, now, openId, canUpdate, taskHref, add, onToggle, onMove, actions }: {
  sections: Column[]
  swimlanes: Swimlanes
  today: string
  now: number
  openId: string | undefined
  canUpdate: boolean
  taskHref: (id: string) => string
  add: (data: { title: string; sectionId: string } & LaneChange) => Promise<boolean>
  onToggle: (task: TaskSummary) => void
  onMove: (id: string, sectionId: string, beforeId: string | null, lane: LaneChange) => void
  actions: (section: Column, at: number) => ReactNode
}) {
  const { t } = useI18n()
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<{ section: string; lane: string; before: string | null } | null>(null)

  const all = sections.flatMap((s) => s.tasks)
  const makeLanes = (): Lane[] => {
    if (swimlanes === "priority") return [...PRIORITIES].reverse().map((p) => ({ key: p, label: t(`priority.${p}`), person: false, change: { priority: p }, has: (x) => x.priority === p }))
    if (swimlanes === "assignee") {
      const people = new Map(all.filter((x) => x.assigneeId && x.assignee).map((x) => [x.assigneeId!, x.assignee!]))
      return [
        ...[...people].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]): Lane => ({ key: id, label: name, person: true, change: { assigneeId: id }, has: (x) => x.assigneeId === id })),
        { key: "", label: t("task.nobody"), person: false, change: { assigneeId: null }, has: (x) => !x.assigneeId || !people.has(x.assigneeId) },
      ]
    }
    return [{ key: "all", label: "", person: false, change: {}, has: () => true }]
  }
  const lanes = makeLanes()
  const isOver = (s: Column) => s.wipLimit !== null && s.open > s.wipLimit

  const start = (e: DragEvent, task: TaskSummary) => {
    if (!canUpdate) return
    e.dataTransfer.effectAllowed = "move"
    e.dataTransfer.setData("text/plain", task.title)
    setDragging(task.id)
  }
  const stop = () => {
    setDragging(null)
    setOver(null)
  }
  const hover = (e: DragEvent, section: Column, lane: Lane, index: number | null) => {
    if (!dragging) return
    e.preventDefault()
    e.stopPropagation()
    const list = section.tasks.filter(lane.has)
    let at = index === null ? list.length : index + (lowerHalf(e) ? 1 : 0)
    // The dragged task itself is no place to land before.
    while (list[at]?.id === dragging) at++
    const before = list[at]?.id ?? null
    if (over?.section !== section.id || over.lane !== lane.key || over.before !== before) setOver({ section: section.id, lane: lane.key, before })
  }
  const drop = (e: DragEvent) => {
    e.preventDefault()
    const lane = lanes.find((l) => l.key === over?.lane)
    const task = all.find((x) => x.id === dragging)
    stop()
    // Only a real change of lane touches the assignee or priority: an imported name without an account stays.
    if (over && lane && task) onMove(task.id, over.section, over.before, lane.has(task) ? {} : lane.change)
  }

  return (
    <div className="overflow-x-auto pb-2">
      <div className="grid gap-x-3" style={{ gridTemplateColumns: `repeat(${sections.length}, minmax(16rem, 1fr))` }}>
        {sections.map((s, at) => (
          <header key={s.id} className={cn("flex items-center gap-2 rounded-t-lg px-3 pt-2.5", isOver(s) ? "bg-kumo-danger-tint" : "bg-kumo-recessed")}>
            <h2 className="min-w-0 truncate font-medium">{s.name}</h2>
            {s.isDone ? (
              <CheckCircleIcon weight="fill" className="text-kumo-success" aria-label={t("section.isDone")} />
            ) : (
              <span className={cn("text-sm", isOver(s) ? "font-semibold text-kumo-danger" : "text-kumo-subtle")} title={isOver(s) ? t("section.over", { limit: s.wipLimit! }) : undefined}>
                {s.wipLimit === null ? s.open : `${s.open}/${s.wipLimit}`}
                {isOver(s) && <span className="sr-only">, {t("section.over", { limit: s.wipLimit! })}</span>}
              </span>
            )}
            <span className="ml-auto">{actions(s, at)}</span>
          </header>
        ))}
        {lanes.map((lane, l) => (
          <Fragment key={lane.key}>
            {lane.label && (
              <h3 className="col-span-full flex items-center gap-2 bg-kumo-recessed px-3 py-2 text-sm font-medium">
                {lane.person && <Avatar name={lane.label} size="xs" />}
                {lane.label}
              </h3>
            )}
            {sections.map((s) => (
              <section
                key={s.id}
                aria-label={lane.label ? `${s.name}, ${lane.label}` : s.name}
                className={cn("flex min-h-24 flex-col gap-2 p-2", l === lanes.length - 1 && "rounded-b-lg", isOver(s) ? "bg-kumo-danger-tint" : "bg-kumo-recessed", over?.section === s.id && over.lane === lane.key && over.before === null && "drop-into")}
                onDragOver={(e) => hover(e, s, lane, null)}
                onDrop={drop}
              >
                <ul className="flex flex-col gap-2 empty:hidden">
                  {s.tasks.filter(lane.has).map((task, i) => (
                    <li key={task.id} draggable={canUpdate} className={cardClass({ open: openId === task.id, dragged: dragging === task.id, before: over?.before === task.id, done: task.done })} onDragStart={(e) => start(e, task)} onDragEnd={stop} onDragOver={(e) => hover(e, s, lane, i)}>
                      <TaskLine card task={task} today={today} now={now} href={taskHref(task.id)} disabled={!canUpdate} onToggle={() => onToggle(task)} />
                    </li>
                  ))}
                </ul>
                {canUpdate && !s.isDone && <QuickAdd placeholder={t("task.add")} save={(title) => add({ title, sectionId: s.id, ...lane.change })} />}
              </section>
            ))}
          </Fragment>
        ))}
      </div>
    </div>
  )
}
