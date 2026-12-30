// What the assistant wrote, and what it wants to do.
import { Button, LayerCard, cn } from "@cloudflare/kumo"
import { type Changes, parseText, type Planned } from "../assistant.ts"
import { useActions } from "../actions.ts"
import { type MessageKey, useI18n } from "../i18n.ts"

/** Only text and links to this app (parseText). */
export const AssistantText = ({ text, hrefOf }: { text: string; hrefOf: (href: string) => string }) => {
  const { follow } = useActions()
  return (
    <div className="flex flex-col gap-2 wrap-anywhere">
      {parseText(text).map((line, i) => (
        <p key={i} className={cn(line.bullet && "relative pl-5 before:absolute before:left-1.5 before:content-['•']")}>
          {line.parts.map((part, k) => (part.href ? <a key={k} href={hrefOf(part.href)} className="text-kumo-link" onClick={(e) => follow(e, hrefOf(part.href!))}>{part.text}</a> : part.bold ? <strong key={k}>{part.text}</strong> : part.text))}
        </p>
      ))}
    </div>
  )
}

const labels = { title: "task.title", project: "task.project", assignee: "task.assignee", section: "task.section", due: "task.due", start: "task.start", priority: "task.priority", repeat: "task.repeat", done: "assistant.done", tags: "task.tags", fields: "fields.title", description: "task.notes", subtasks: "task.subtasks", comment: "assistant.comment", template: "templates.one", tasks: "assistant.tasks", assignees: "templates.assignees" } as const satisfies Record<keyof Changes, MessageKey>

/** For a yes or no. Made by the server from the changes themselves (lib/assistant.ts), not from what the model says. */
export const AssistantPlan = ({ items, onAnswer }: { items: Planned[]; onAnswer: (yes: boolean) => void }) => {
  const { t, f } = useI18n()
  const show = (field: keyof Changes, value: Changes[keyof Changes]) => {
    if (value === null || value === undefined) return t("assistant.none")
    if (typeof value === "boolean") return t(value ? "assistant.yes" : "assistant.no")
    if (field === "priority" || field === "repeat") return t(`${field}.${value}` as MessageKey)
    return field === "due" || field === "start" ? f.date(`${value}T12:00:00Z`) : value
  }
  return (
    <LayerCard>
      <section aria-label={t("assistant.confirmTitle")} className="flex flex-col gap-3 p-4">
        <h2 className="font-semibold">{t("assistant.confirmTitle")}</h2>
        <ul className="flex flex-col divide-y divide-kumo-hairline">
          {items.map((item, i) => (
            <li key={i} className="flex flex-col gap-0.5 py-2">
              <p>
                <span className={item.kind === "delete" ? "text-kumo-danger" : "text-kumo-subtle"}>{t(`assistant.plan.${item.kind}`)}</span> <strong className="font-medium">{item.title}</strong>
                {item.refused && <span className="text-kumo-subtle"> ({t("assistant.refused")})</span>}
              </p>
              {(Object.keys(item.changes) as (keyof Changes)[]).map((field) => <p key={field} className="pl-3 text-sm whitespace-pre-wrap wrap-anywhere"><span className="text-kumo-subtle">{t(labels[field])}:</span> {show(field, item.changes[field])}</p>)}
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Button variant={items.some((x) => x.kind === "delete") ? "destructive" : "primary"} onClick={() => onAnswer(true)}>{t("assistant.confirm")}</Button>
          <Button onClick={() => onAnswer(false)}>{t("assistant.decline")}</Button>
        </div>
      </section>
    </LayerCard>
  )
}
