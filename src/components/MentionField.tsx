// A text field where @ offers people to mention. A mention is their name in
// the text (src/mentions.ts). The suggestions show above the field: arrows and
// Enter or a click pick one, Escape puts them away.
import { InputArea, cn } from "@cloudflare/kumo"
import { type ComponentProps, type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react"
import { useI18n } from "../i18n.ts"
import { mentionAt, suggest } from "../mentions.ts"
import { Avatar } from "./kit.tsx"

type Props = Omit<ComponentProps<typeof InputArea>, "value" | "onChange" | "defaultValue"> & { people: { name: string }[]; value: string; onChange: (value: string) => void }

export default function MentionField({ people, value, onChange, onKeyDown, onBlur, ...rest }: Props) {
  const { t } = useI18n()
  const listId = `mentions-${useId()}`
  const field = useRef<HTMLTextAreaElement>(null)
  const [typed, setTyped] = useState<{ at: number; query: string } | null>(null)
  const [active, setActive] = useState(0)
  /** Where the caret goes once a picked name is in the field. */
  const caret = useRef<number | null>(null)
  const names = typed ? suggest([...new Set(people.map((p) => p.name))].map((name) => ({ name })), typed.query).map((p) => p.name) : []

  useLayoutEffect(() => {
    if (caret.current === null) return
    field.current?.focus()
    field.current?.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [value])

  const look = () => {
    const el = field.current
    const found = el && !el.readOnly && el.selectionStart === el.selectionEnd ? mentionAt(el.value, el.selectionStart) : null
    if (found?.query !== typed?.query) setActive(0)
    setTyped(found)
  }
  const pick = (name: string) => {
    const el = field.current
    if (!el || !typed) return
    const start = `${el.value.slice(0, typed.at)}@${name} `
    caret.current = start.length
    onChange(start + el.value.slice(el.selectionStart).replace(/^ /, ""))
    setTyped(null)
  }
  /** Before the field's own keys, such as Enter to send. */
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const count = names.length
    if (!count || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey) return onKeyDown?.(e)
    if (e.key === "ArrowDown") setActive((active + 1) % count)
    else if (e.key === "ArrowUp") setActive((active + count - 1) % count)
    else if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") pick(names[active]!)
    else if (e.key === "Escape") setTyped(null)
    else return onKeyDown?.(e)
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <div className="relative">
      <InputArea
        {...rest}
        ref={field}
        className={cn("w-full", rest.className)}
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          look()
        }}
        onClick={look}
        onKeyDown={keys}
        onBlur={(e) => {
          setTyped(null)
          onBlur?.(e)
        }}
        aria-autocomplete="list"
        {...(names.length ? { "aria-controls": listId, "aria-activedescendant": `${listId}-${active}` } : {})}
      />
      {names.length > 0 && (
        <ul id={listId} role="listbox" aria-label={t("mention.list")} className="absolute bottom-full left-0 z-30 mb-1 w-64 max-w-full rounded-lg bg-kumo-base p-1 shadow-lg ring ring-kumo-line">
          {names.map((name, i) => (
            <li key={name} id={`${listId}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(name)} className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5", i === active ? "bg-kumo-tint" : "hover:bg-kumo-tint")}>
              <Avatar name={name} size="xs" />
              <span className="truncate">{name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
