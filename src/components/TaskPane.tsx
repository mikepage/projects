// The open task (?task= in the page's URL) beside the list, the board or the
// inbox. On a narrow screen it covers the page. Closing it, or Escape, goes
// to the URL without it.
import { cn } from "@cloudflare/kumo"
import { ArrowSquareOutIcon, MagicWandIcon, XIcon } from "@phosphor-icons/react"
import { type ReactNode, useEffect } from "react"
import type { TaskDetail as Detail } from "../../lib/tasks.ts"
import { useActions } from "../actions.ts"
import { useI18n } from "../i18n.ts"
import { ProjectMark } from "./parts.tsx"
import TaskDetail from "./TaskDetail.tsx"

/** The page, with the open task beside it. */
export default function WithTask({ task, today, closeHref, taskHref, children }: { task: Detail | null; today: string; closeHref: string; taskHref: (id: string) => string; children: ReactNode }) {
  const { t } = useI18n()
  const { go, follow } = useActions()
  const open = task !== null
  useEffect(() => {
    if (!open) return
    const onKeydown = (e: KeyboardEvent) => {
      // A menu, a dialog or an open field takes Escape for itself first.
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("[role=dialog], [role=alertdialog], [role=menu], [role=listbox]")) return
      const active = document.activeElement as HTMLElement | null
      if (active?.matches("input, textarea")) active.blur()
      else void go(closeHref)
    }
    addEventListener("keydown", onKeydown)
    return () => removeEventListener("keydown", onKeydown)
  }, [open, closeHref, go])

  const tool = (href: string, label: string, icon: ReactNode) => (
    <a href={href} aria-label={label} title={label} onClick={(e) => follow(e, href)} className="grid size-7 shrink-0 place-items-center rounded-md text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-default">{icon}</a>
  )
  return (
    <div className="flex min-w-0 flex-1 items-start gap-6">
      <div className={cn("min-w-0 flex-1", open && "max-lg:hidden")}>{children}</div>
      {task && (
        <aside aria-label={t("task.panel")} className="flex w-full flex-col gap-4 rounded-xl bg-kumo-base p-4 ring ring-kumo-hairline lg:sticky lg:top-8 lg:max-h-[calc(100dvh-4rem)] lg:w-104 lg:shrink-0 lg:overflow-y-auto xl:w-120">
          <div className="flex items-center gap-1">
            <a href={`/projects/${task.project.id}`} onClick={(e) => follow(e, `/projects/${task.project.id}`)} className="mr-auto min-w-0 no-underline hover:underline"><ProjectMark project={task.project} /></a>
            {closeHref !== "/assistant" && tool(`/assistant?task=${task.id}`, t("assistant.askAbout"), <MagicWandIcon />)}
            {tool(`/tasks/${task.id}`, t("task.open"), <ArrowSquareOutIcon />)}
            {tool(closeHref, t("task.close"), <XIcon />)}
          </div>
          <TaskDetail key={task.id} task={task} today={today} taskHref={taskHref} />
        </aside>
      )}
    </div>
  )
}
