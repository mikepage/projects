// A conversation with the assistant (lib/assistant.ts), with a task beside
// it. The steps show while it works; the answer comes with the page's data.
import { Button, InputArea } from "@cloudflare/kumo"
import { CheckCircleIcon, MagicWandIcon } from "@phosphor-icons/react"
import { useRouter } from "@void/react"
import { useEffect, useRef, useState } from "react"
import { useActions } from "../src/actions.ts"
import type { Progress } from "../src/assistant.ts"
import { AssistantPlan, AssistantText } from "../src/components/Assistant.tsx"
import { Alert, Page, PageHeader } from "../src/components/kit.tsx"
import WithTask from "../src/components/TaskPane.tsx"
import { type MessageKey, useI18n } from "../src/i18n.ts"
import type { Props } from "./assistant.server.ts"

const taskHref = (id: string) => `/assistant?task=${id}`
/** A task opens beside the chat; a project on its own page. */
const hrefOf = (href: string) => href.replace(/^\/tasks\//, "/assistant?task=")
const reasons = ["busy", "stale", "long", "limit", "model", "refusal", "steps"]

const Said = ({ children }: { children: string }) => <p className="max-w-[85%] self-end rounded-xl bg-kumo-tint px-3.5 py-2 whitespace-pre-wrap wrap-anywhere">{children}</p>

export default function Assistant({ entries, confirm, connected, canChange, task, today }: Props) {
  const { t } = useI18n()
  const { follow } = useActions()
  const router = useRouter()
  const [text, setText] = useState("")
  const [sent, setSent] = useState<string | null>(null)
  const [step, setStep] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (entries.length || sent) end.current?.scrollIntoView({ block: "end" })
  }, [entries.length, sent, busy])

  const send = async (body: object) => {
    setBusy(true)
    setError(null)
    setStep(null)
    try {
      const res = await fetch("/api/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      if (!res.ok || !res.body) throw new Error(String(res.status))
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let rest = ""
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        const lines = (rest + value).split("\n")
        rest = lines.pop()!
        for (const line of lines) {
          if (!line.startsWith("data:")) continue
          const p = JSON.parse(line.slice(5)) as Progress
          if ("error" in p) setError(t(`assistant.error.${reasons.includes(p.error) ? p.error : "model"}` as MessageKey))
          else setStep(t(`assistant.step.${p.tool}` as MessageKey))
        }
      }
    } catch {
      setError(t("assistant.error.model"))
    }
    await router.refresh()
    setBusy(false)
    setSent(null)
  }
  const submit = (value: string) => {
    const message = value.trim()
    if (!message || busy || !connected) return
    setSent(message)
    setText("")
    void send({ text: message, taskId: task?.id })
  }
  const clear = async () => {
    await fetch("/api/assistant", { method: "DELETE" })
    setError(null)
    await router.refresh()
  }
  const suggestions = (["today", "overdue", ...(canChange ? (["plan"] as const) : [])] as const).map((k) => t(`assistant.suggest.${k}`))

  return (
    <WithTask task={task} today={today} closeHref="/assistant" taskHref={taskHref}>
      <Page narrow className="min-h-[calc(100dvh-7rem)]">
        <PageHeader title={t("assistant.title")}>{entries.length > 0 && <Button disabled={busy} onClick={() => void clear()}>{t("assistant.new")}</Button>}</PageHeader>
        {!connected && <Alert variant="default">{t("assistant.off")}</Alert>}

        {!entries.length && !sent && (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
            <MagicWandIcon size={32} className="text-kumo-subtle" />
            <p className="max-w-md text-kumo-subtle">{t(canChange ? "assistant.intro" : "assistant.introViewer")}</p>
            <div className="flex flex-wrap justify-center gap-2">{suggestions.map((s) => <Button key={s} disabled={!connected} onClick={() => submit(s)}>{s}</Button>)}</div>
          </div>
        )}

        <div role="log" aria-busy={busy} className={entries.length || sent ? "flex flex-1 flex-col gap-4" : undefined}>
          {entries.map((entry, i) =>
            entry.kind === "user" ? (
              <Said key={i}>{entry.text}</Said>
            ) : entry.kind === "assistant" ? (
              <AssistantText key={i} text={entry.text} hrefOf={hrefOf} />
            ) : entry.kind === "declined" ? (
              <p key={i} className="text-sm text-kumo-subtle">{t("assistant.declined")}</p>
            ) : (
              <div key={i} className="flex items-start gap-2 text-sm text-kumo-subtle">
                <CheckCircleIcon weight="fill" className="mt-0.5 shrink-0 text-kumo-success" />
                <p>
                  {t(`assistant.did.${entry.tool}` as MessageKey)}:{" "}
                  {entry.items.map((item, k) => (
                    <span key={k}>
                      {k > 0 && ", "}
                      {item.href && !item.failed ? <a href={hrefOf(item.href)} className="text-kumo-link" onClick={(e) => follow(e, hrefOf(item.href!))}>{item.title}</a> : item.title}
                      {item.failed && <span className="text-kumo-danger"> ({t("assistant.failed")})</span>}
                    </span>
                  ))}
                </p>
              </div>
            ),
          )}
          {sent && <Said>{sent}</Said>}
          {confirm && !busy && <AssistantPlan items={confirm.items} onAnswer={(yes) => void send({ confirm: confirm.id, yes })} />}
          {busy && <p className="animate-pulse text-kumo-subtle">{step ?? t("assistant.thinking")}</p>}
          <Alert>{error}</Alert>
        </div>

        <form
          className="sticky bottom-0 flex flex-col gap-2 bg-kumo-canvas pt-2 pb-4"
          onSubmit={(e) => {
            e.preventDefault()
            submit(text)
          }}
        >
          <div className="flex items-end gap-2">
            <InputArea
              className="min-w-0 flex-1"
              rows={2}
              maxLength={10000}
              placeholder={t("assistant.placeholder")}
              aria-label={t("assistant.placeholder")}
              disabled={!connected}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return
                e.preventDefault()
                submit(text)
              }}
            />
            <Button type="submit" variant="primary" disabled={busy || !connected || !text.trim()}>{t("assistant.send")}</Button>
          </div>
          <p className="text-xs text-kumo-subtle">{t("assistant.privacy")}</p>
        </form>
        <div ref={end} />
      </Page>
    </WithTask>
  )
}
