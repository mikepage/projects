// A task's value for one of its project's own fields. It saves when it
// changes. What is on screen is its own copy until the last save is in, so a
// second pick builds on the first; after a failed save it is the task's again.
import { Input } from "@cloudflare/kumo"
import { useEffect, useRef, useState } from "react"
import type { TaskDetail } from "../../lib/tasks.ts"
import { useI18n } from "../i18n.ts"
import { Choice, DateField, MultiChoice } from "./kit.tsx"
import { Dot } from "./parts.tsx"

type Field = TaskDetail["fields"][number]
type Value = Field["value"]
const text = (value: Value) => (value === null || Array.isArray(value) ? "" : String(value))

export default function FieldValue({ field, disabled, save }: { field: Field; disabled: boolean; save: (value: Value) => Promise<boolean> }) {
  const { t } = useI18n()
  const [own, setOwn] = useState(field.value)
  const [typed, setTyped] = useState(text(field.value))
  const saving = useRef(0)
  const latest = useRef(field.value)
  const reset = () => {
    if (saving.current) return
    setOwn(latest.current)
    setTyped(text(latest.current))
  }
  // The loader gives a new array each time, so compare what is in it.
  const key = JSON.stringify(field.value)
  useEffect(() => {
    latest.current = field.value
    reset()
  }, [key])

  const change = async (value: Value) => {
    setOwn(value)
    saving.current++
    await save(value)
    saving.current--
    reset()
  }
  const commit = () => {
    const now = typed.trim()
    if (now === text(own)) return
    if (field.kind !== "number") return void change(now || null)
    // Dutch keyboards give a comma.
    const number = Number(now.replace(",", "."))
    if (Number.isFinite(number)) return void change(now ? number : null)
    setTyped(text(own))
  }
  const options = field.options.map((o) => ({ value: o.id, label: o.name, icon: <Dot color={o.color} /> }))
  if (field.kind === "select") return <Choice size="sm" className="w-full" label={field.name} empty="–" disabled={disabled} options={options} value={own as string | null} onChange={(v) => void change(v || null)} />
  if (field.kind === "multi") return <MultiChoice size="sm" label={field.name} disabled={disabled} options={options} value={(own as string[] | null) ?? []} onChange={(v) => void change(field.options.map((o) => o.id).filter((id) => v.includes(id)))} />
  if (field.kind === "date") return <DateField label={field.name} clearLabel={t("task.clearDate")} disabled={disabled} value={own as string | null} onChange={(v) => void change(v)} />
  return (
    <Input
      size="sm"
      className="w-full"
      aria-label={field.name}
      {...(field.kind === "number" ? { inputMode: "decimal" as const } : {})}
      maxLength={2000}
      disabled={disabled}
      value={typed}
      onChange={(e) => setTyped(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return
        e.preventDefault()
        commit()
      }}
    />
  )
}
