// My tasks: what is assigned to you and open, by when it is due.
import { LayerCard, cn } from "@cloudflare/kumo"
import { CheckCircleIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { useActions } from "../../src/actions.ts"
import { Alert, Empty, Link, Page, PageHeader } from "../../src/components/kit.tsx"
import { CheckButton, Due, PriorityBadge, ProjectMark } from "../../src/components/parts.tsx"
import WithTask from "../../src/components/TaskPane.tsx"
import { addDays } from "../../src/dates.ts"
import { type MessageKey, useI18n } from "../../src/i18n.ts"
import type { Props } from "./index.server.ts"

const taskHref = (id: string) => `/tasks?task=${id}`

export default function MyTasks({ tasks, task: open, today, canUpdate }: Props) {
  const { t } = useI18n()
  const { act, error } = useActions()
  const week = addDays(today, 7)
  const by: { key: MessageKey; has: (due: string | null) => boolean }[] = [
    { key: "my.overdue", has: (d) => d !== null && d < today },
    { key: "my.today", has: (d) => d === today },
    { key: "my.week", has: (d) => d !== null && d > today && d <= week },
    { key: "my.later", has: (d) => d !== null && d > week },
    { key: "my.noDate", has: (d) => d === null },
  ]
  const groups = by.map((g) => ({ key: g.key, tasks: tasks.filter((x) => g.has(x.dueOn)) })).filter((g) => g.tasks.length)

  return (
    <WithTask task={open} today={today} closeHref="/tasks" taskHref={taskHref}>
      <Page>
        <PageHeader title={t("my.title")} />
        <Alert>{error}</Alert>
        {!tasks.length && <Empty icon={<CheckCircleIcon />} title={t("my.empty")}>{t("my.emptyText")}</Empty>}
        {groups.map((g) => (
          <section key={g.key} className="flex flex-col gap-2">
            <h2 className="font-semibold">{t(g.key)} <span className="font-normal text-kumo-subtle">{g.tasks.length}</span></h2>
            <LayerCard>
              <ul className="divide-y divide-kumo-hairline">
                {g.tasks.map((x) => (
                  <li key={x.id} className={cn("relative flex items-center gap-3 px-3 py-2.5 hover:bg-kumo-tint", open?.id === x.id && "bg-kumo-tint")}>
                    <CheckButton done={false} title={x.title} disabled={!canUpdate} onToggle={() => void act(() => action("/tasks/:id?update", { params: { id: x.id }, data: { done: true } }))} />
                    <Link href={taskHref(x.id)} preserveScroll className="min-w-0 flex-1 text-kumo-default no-underline wrap-anywhere after:absolute after:inset-0">{x.title}</Link>
                    <PriorityBadge priority={x.priority} />
                    <ProjectMark project={{ name: x.project, color: x.color }} className="max-w-48 max-sm:hidden" />
                    <Due day={x.dueOn} today={today} />
                  </li>
                ))}
              </ul>
            </LayerCard>
          </section>
        ))}
      </Page>
    </WithTask>
  )
}
