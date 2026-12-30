// A project's own fields: the list, and in the same dialog the form for one
// or the question before deleting it. Adding and changing them are actions of
// /projects/:id.
import { Button, Checkbox, Input } from "@cloudflare/kumo"
import { CaretDownIcon, CaretUpIcon, PlusIcon, TrashIcon, XIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { type FormEvent, useEffect, useState } from "react"
import { COLORS, FIELD_KINDS, type Color, type FieldKind, type FieldOption, hasOptions } from "../../lib/values.ts"
import { useActions } from "../actions.ts"
import { useI18n } from "../i18n.ts"
import { Alert, Choice, Modal } from "./kit.tsx"
import { Dot } from "./parts.tsx"

interface Field { id: string; name: string; kind: FieldKind; options: FieldOption[]; onCard: boolean }
interface Option { key: number; id?: string; name: string; color: Color }
interface Form { id: string | null; name: string; kind: FieldKind; onCard: boolean; options: Option[] }

let n = 0
const blank = (): Option => ({ key: ++n, name: "", color: COLORS[n % COLORS.length]! })

export default function FieldsDialog({ open, onClose, projectId, fields }: { open: boolean; onClose: () => void; projectId: string; fields: Field[] }) {
  const { t } = useI18n()
  const { act, error, clear, pending } = useActions()
  const [form, setForm] = useState<Form | null>(null)
  const [doomed, setDoomed] = useState<Field | null>(null)
  const params = { id: projectId }

  const list = () => {
    setForm(null)
    setDoomed(null)
    clear()
  }
  useEffect(() => {
    if (open) list()
  }, [open])

  const edit = (field?: Field) => {
    clear()
    setForm(
      field
        ? { id: field.id, name: field.name, kind: field.kind, onCard: field.onCard, options: field.options.map((o) => ({ ...o, key: ++n })) }
        : { id: null, name: "", kind: "select", onCard: true, options: [blank(), blank()] },
    )
  }
  const change = (part: Partial<Form>) => setForm((x) => x && { ...x, ...part })
  const changeOption = (key: number, part: Partial<Option>) => setForm((x) => x && { ...x, options: x.options.map((o) => (o.key === key ? { ...o, ...part } : o)) })
  const named = form?.options.filter((o) => o.name.trim()) ?? []
  const ready = Boolean(form?.name.trim()) && (!hasOptions(form!.kind) || named.length > 0)
  /** Options that go when this is saved, which tasks may have. */
  const dropped = fields.find((f) => f.id === form?.id)?.options.filter((o) => !named.some((x) => x.id === o.id)) ?? []

  const save = async (e: FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!form || !ready || pending) return
    const { id, name, kind, onCard } = form
    const options = hasOptions(kind) ? named.map((o) => ({ ...(o.id ? { id: o.id } : {}), name: o.name, color: o.color })) : []
    if (await act(() => (id ? action("/projects/:id?updateField", { params, data: { id, name, onCard, options } }) : action("/projects/:id?addField", { params, data: { name, kind, onCard, options } })))) list()
  }
  const remove = async () => {
    const id = doomed?.id
    if (id && (await act(() => action("/projects/:id?deleteField", { params, data: { id } })))) list()
  }
  const shift = (id: string, by: -1 | 1) => void act(() => action("/projects/:id?moveField", { params, data: { id, by } }))

  return (
    <Modal open={open} onClose={onClose} title={t(doomed ? "fields.deleteTitle" : !form ? "fields.title" : form.id ? "fields.edit" : "fields.new")}>
      <Alert>{error}</Alert>
      {doomed ? (
        <>
          <p>{t("fields.deleteText", { name: doomed.name })}</p>
          <div className="flex justify-end gap-2">
            <Button onClick={list}>{t("action.cancel")}</Button>
            <Button variant="destructive" disabled={pending} onClick={() => void remove()}>{t("action.delete")}</Button>
          </div>
        </>
      ) : form ? (
        <form className="flex flex-col gap-4" noValidate onSubmit={(e) => void save(e)}>
          <Input label={t("fields.name")} required maxLength={100} value={form.name} onChange={(e) => change({ name: e.target.value })} />
          {!form.id && <Choice showLabel label={t("fields.kind")} options={FIELD_KINDS.map((k) => ({ value: k, label: t(`fields.kind.${k}`) }))} value={form.kind} onChange={(k) => change({ kind: k as FieldKind })} />}
          {hasOptions(form.kind) && (
            <fieldset className="flex flex-col items-start gap-2">
              <legend className="mb-1.5 font-medium">{t("fields.options")}</legend>
              {form.options.map((o, i) => (
                <div key={o.key} className="flex w-full items-center gap-2">
                  <Input size="sm" className="min-w-0 flex-1" maxLength={100} aria-label={t("fields.option", { number: i + 1 })} value={o.name} onChange={(e) => changeOption(o.key, { name: e.target.value })} />
                  <Choice size="sm" className="w-32" label={t("fields.optionColor", { number: i + 1 })} options={COLORS.map((c) => ({ value: c, label: t(`color.${c}`), icon: <Dot color={c} /> }))} value={o.color} onChange={(c) => changeOption(o.key, { color: c as Color })} />
                  <Button variant="ghost" size="sm" shape="square" icon={<XIcon />} aria-label={t("fields.removeOption", { number: i + 1 })} onClick={() => change({ options: form.options.filter((x) => x.key !== o.key) })} />
                </div>
              ))}
              <Button variant="ghost" size="sm" icon={<PlusIcon />} onClick={() => change({ options: [...form.options, blank()] })}>{t("fields.addOption")}</Button>
            </fieldset>
          )}
          {dropped.length > 0 && <Alert variant="alert">{t("fields.dropped", { names: dropped.map((o) => o.name).join(", ") })}</Alert>}
          <Checkbox label={t("fields.onCard")} checked={form.onCard} onCheckedChange={(onCard) => change({ onCard })} />
          <div className="flex justify-end gap-2">
            <Button onClick={list}>{t("action.cancel")}</Button>
            <Button type="submit" variant="primary" disabled={pending || !ready}>{t("action.save")}</Button>
          </div>
        </form>
      ) : (
        <>
          <p className="text-kumo-subtle">{t(fields.length ? "fields.intro" : "fields.empty")}</p>
          <ul className="flex flex-col divide-y divide-kumo-hairline empty:hidden">
            {fields.map((field, i) => (
              <li key={field.id} className="flex items-center gap-1 py-1.5">
                <button type="button" className="min-w-0 flex-1 cursor-pointer rounded-md px-1 py-0.5 text-left hover:bg-kumo-tint" aria-label={t("fields.editNamed", { name: field.name })} onClick={() => edit(field)}>
                  <strong className="font-medium wrap-anywhere">{field.name}</strong> <span className="text-sm text-kumo-subtle">{t(`fields.kind.${field.kind}`)}</span>
                </button>
                <Button variant="ghost" size="sm" shape="square" icon={<CaretUpIcon />} disabled={pending || i === 0} aria-label={t("fields.up", { name: field.name })} onClick={() => shift(field.id, -1)} />
                <Button variant="ghost" size="sm" shape="square" icon={<CaretDownIcon />} disabled={pending || i === fields.length - 1} aria-label={t("fields.down", { name: field.name })} onClick={() => shift(field.id, 1)} />
                <Button variant="ghost" size="sm" shape="square" icon={<TrashIcon />} aria-label={t("fields.deleteNamed", { name: field.name })} title={t("fields.deleteNamed", { name: field.name })} onClick={() => setDoomed(field)} />
              </li>
            ))}
          </ul>
          <div className="flex justify-between gap-2">
            <Button icon={<PlusIcon />} onClick={() => edit()}>{t("fields.new")}</Button>
            <Button onClick={onClose}>{t("fields.close")}</Button>
          </div>
        </>
      )}
    </Modal>
  )
}
