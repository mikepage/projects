// Tasks someone gave you, mentions and comments on what you follow, with the task beside them.
// Opening one marks what is new about it as read.
import { Button, LayerCard, cn } from "@cloudflare/kumo"
import { TrayIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { useEffect } from "react"
import { MAIL_CHOICES, type MailChoice } from "../lib/values.ts"
import { useActions } from "../src/actions.ts"
import { Alert, Avatar, Choice, Empty, Link, Page, PageHeader } from "../src/components/kit.tsx"
import WithTask from "../src/components/TaskPane.tsx"
import { useI18n } from "../src/i18n.ts"
import type { Props } from "./inbox.server.ts"

const taskHref = (id: string) => `/inbox?task=${id}`

export default function Inbox({ items, mail, task, today }: Props) {
  const { t, f } = useI18n()
  const { act, error } = useActions()
  const openId = task?.id
  const unseen = openId !== undefined && items.some((n) => n.taskId === openId && n.unread)
  useEffect(() => {
    if (unseen) void act(() => action("/inbox?read", { data: { taskId: openId } }))
    // Once per opened task: what comes in later stays new until it is opened again.
  }, [openId])

  return (
    <WithTask task={task} today={today} closeHref="/inbox" taskHref={taskHref}>
      <Page>
        <PageHeader title={t("inbox.title")}>
          <Choice label={t("inbox.mail")} options={MAIL_CHOICES.map((m) => ({ value: m, label: t(`inbox.mail.${m}`) }))} value={mail} onChange={(m) => void act(() => action("/inbox?mail", { data: { mail: m as MailChoice } }))} />
          {items.some((n) => n.unread) && <Button onClick={() => void act(() => action("/inbox?read", { data: {} }))}>{t("inbox.readAll")}</Button>}
        </PageHeader>
        <Alert>{error}</Alert>
        {items.length ? (
          <LayerCard>
            <ul className="divide-y divide-kumo-hairline">
              {items.map((n) => (
                <li key={n.id}>
                  <Link href={taskHref(n.taskId)} preserveScroll className={cn("flex items-center gap-3 px-3 py-2.5 text-kumo-default no-underline hover:bg-kumo-tint", openId === n.taskId && "bg-kumo-tint")}>
                    <Avatar name={n.actor} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-sm text-kumo-subtle">{t(`inbox.${n.kind}`, { name: n.actor })}</span>
                      <span className={cn("truncate", n.unread && "font-semibold")}>{n.kind === "project" ? n.project : n.title}</span>
                      {n.text && <span className="truncate text-sm text-kumo-subtle">{n.text}</span>}
                    </span>
                    <time dateTime={new Date(n.createdAt).toISOString()} className="text-xs text-kumo-subtle max-sm:hidden">{f.dateTime(n.createdAt)}</time>
                    {n.unread && <span className="size-2 shrink-0 rounded-full bg-kumo-brand"><span className="sr-only">{t("inbox.unread")}</span></span>}
                  </Link>
                </li>
              ))}
            </ul>
          </LayerCard>
        ) : (
          <Empty icon={<TrayIcon />} title={t("inbox.empty")}>{t("inbox.emptyText")}</Empty>
        )}
      </Page>
    </WithTask>
  )
}
