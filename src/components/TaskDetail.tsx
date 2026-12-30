// A task with everything in it, in the side panel and on its own page. Each
// field saves when it changes; there is no Save button. The actions are
// those of /tasks/:id and come back to the page they were sent from.
import { Button, Input, cn } from "@cloudflare/kumo"
import { CheckIcon, TrashIcon, XIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react"
import type { TaskDetail as Detail } from "../../lib/tasks.ts"
import { PRIORITIES, REPEATS, type Priority, type Repeat } from "../../lib/values.ts"
import { useActions } from "../actions.ts"
import { useI18n } from "../i18n.ts"
import { mentionParts } from "../mentions.ts"
import FieldValue from "./FieldValue.tsx"
import { Alert, Avatar, Choice, ConfirmDelete, DateField } from "./kit.tsx"
import MentionField from "./MentionField.tsx"
import { CheckButton, Due, QuickAdd, Tag } from "./parts.tsx"
import TaskFiles, { type FilesHandle } from "./TaskFiles.tsx"

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <>
    <span className="pt-1 text-sm text-kumo-subtle wrap-anywhere">{label}</span>
    <div className="min-w-0">{children}</div>
  </>
)
const Heading = ({ children, count }: { children: ReactNode; count?: string | false }) => (
  <h3 className="font-semibold">
    {children} {count && <span className="font-normal text-kumo-subtle">{count}</span>}
  </h3>
)

/** A task's tags as chips, with a line to add one: an existing tag or a new name. */
const TagField = ({ tags, all, disabled, onChange }: { tags: string[]; all: string[]; disabled: boolean; onChange: (tags: string[]) => void }) => {
  const { t } = useI18n()
  const listId = useId()
  const [name, setName] = useState("")
  const add = (e?: FormEvent) => {
    e?.preventDefault()
    const value = name.trim()
    setName("")
    if (value && !tags.some((x) => x.toLowerCase() === value.toLowerCase())) onChange([...tags, value])
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((tag) => (
        <Tag key={tag}>
          <span className="truncate">{tag}</span>
          {!disabled && <button type="button" className="cursor-pointer hover:text-kumo-default" aria-label={t("task.removeTag", { name: tag })} onClick={() => onChange(tags.filter((x) => x !== tag))}><XIcon size={10} weight="bold" /></button>}
        </Tag>
      ))}
      {!disabled && (
        <form onSubmit={add} className="min-w-24 flex-1">
          <Input size="sm" className="w-full" maxLength={60} list={listId} placeholder={t("task.addTag")} aria-label={t("task.addTag")} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => add()} />
          <datalist id={listId}>{all.filter((x) => !tags.includes(x)).map((tag) => <option key={tag} value={tag} />)}</datalist>
        </form>
      )}
    </div>
  )
}

/** The server's text until it is typed in; saving another field doesn't undo what is being typed here. */
const useDraft = (saved: string) => {
  const [draft, setDraft] = useState(saved)
  useEffect(() => setDraft(saved), [saved])
  return [draft, setDraft] as const
}

type Change = { title?: string; notes?: string; done?: boolean; assigneeId?: string | null; priority?: Priority; startOn?: string | null; dueOn?: string | null; repeat?: Repeat; tags?: string[]; fields?: Record<string, Detail["fields"][number]["value"]> }

/** `taskHref` is where another task opens: in the same panel, or on its page. */
export default function TaskDetail({ task, today, taskHref }: { task: Detail; today: string; taskHref: (id: string) => string }) {
  const { t, f } = useI18n()
  const { act, follow, error } = useActions()
  const deletion = useActions()
  const params = { id: task.id }
  const locked = !task.can.update
  const [title, setTitle] = useDraft(task.title)
  const [notes, setNotes] = useDraft(task.notes)
  const [comment, setComment] = useState("")
  const [sending, setSending] = useState(false)
  const [asking, setAsking] = useState(false)
  const files = useRef<FilesHandle>(null)
  const [over, setOver] = useState(false)

  const save = (data: Change) => act(() => action("/tasks/:id?update", { params, data }))
  const saveTitle = () => {
    const value = title.trim()
    if (!value) setTitle(task.title)
    else if (value !== task.title) void save({ title: value })
  }
  const saveNotes = () => {
    if (notes !== task.notes) void save({ notes })
  }
  const send = async () => {
    if (!comment.trim() || sending) return
    setSending(true)
    if (await act(() => action("/tasks/:id?comment", { params, data: { body: comment } }))) setComment("")
    setSending(false)
  }
  const sendKey = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return
    e.preventDefault()
    void send()
  }

  /** Files dragged in from outside, not a card or selected text. */
  const drag = (e: DragEvent) => {
    if (locked || !e.dataTransfer.types.includes("Files")) return
    e.preventDefault()
    setOver(true)
  }
  const drop = (e: DragEvent) => {
    if (!over) return
    e.preventDefault()
    setOver(false)
    files.current?.add(e.dataTransfer.files)
  }
  const paste = (e: ClipboardEvent) => {
    const pasted = e.clipboardData
    // Text copied from a document often has a picture of itself with it: that is text.
    if (locked || !pasted.files.length || pasted.types.includes("text/plain")) return
    e.preventDefault()
    files.current?.add(pasted.files)
  }
  const taskLink = (id: string, text: string, className: string) => <a href={taskHref(id)} className={className} onClick={(e) => follow(e, taskHref(id))}>{text}</a>
  const subtasksDone = task.subtasks.filter((s) => s.done).length

  return (
    <div className={cn("flex flex-col gap-5 rounded-lg", over && "ring-2 ring-kumo-brand")} onDragOver={drag} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)} onDrop={drop} onPaste={paste}>
      <Alert>{error}</Alert>
      {task.parent && <p className="text-sm text-kumo-subtle">{t("task.partOf")} {taskLink(task.parent.id, task.parent.title, "text-kumo-link")}</p>}

      <div className="flex items-center justify-between gap-2">
        <Button size="sm" variant={task.done ? "primary" : "secondary"} icon={<CheckIcon weight="bold" />} disabled={locked} onClick={() => void save({ done: !task.done })}>{t(task.done ? "task.completed" : "task.complete")}</Button>
        {task.can.delete && <Button size="sm" variant="ghost" shape="square" icon={<TrashIcon />} aria-label={t("action.delete")} title={t("action.delete")} onClick={() => setAsking(true)} />}
      </div>

      <textarea
        rows={1}
        maxLength={500}
        readOnly={locked}
        aria-label={t("task.title")}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={saveTitle}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return
          e.preventDefault()
          e.currentTarget.blur()
        }}
        className="-mx-2 field-sizing-content resize-none rounded-md bg-transparent px-2 py-1 text-xl! leading-snug font-semibold outline-none read-write:hover:bg-kumo-tint focus:ring focus:ring-kumo-focus"
      />

      <div className="grid grid-cols-[7rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2">
        <Row label={t("task.assignee")}>
          <Choice size="sm" className="w-full" label={t("task.assignee")} disabled={locked} empty={task.importedAssignee ? t("task.importedAssignee", { name: task.importedAssignee }) : t("task.nobody")} options={task.people.map((p) => ({ value: p.id, label: p.name, icon: <Avatar name={p.name} size="xs" /> }))} value={task.assigneeId} onChange={(id) => void save({ assigneeId: id || null })} />
        </Row>
        <Row label={t("task.due")}>
          <DateField label={t("task.due")} clearLabel={t("task.clearDate")} disabled={locked} value={task.dueOn} onChange={(day) => void save(day ? { dueOn: day } : { dueOn: null, repeat: "none" })} />
        </Row>
        <Row label={t("task.priority")}>
          <Choice size="sm" className="w-full" label={t("task.priority")} disabled={locked} options={PRIORITIES.map((p) => ({ value: p, label: t(`priority.${p}`) }))} value={task.priority} onChange={(p) => void save({ priority: p as Priority })} />
        </Row>
        {task.sectionId && (
          <Row label={t("task.section")}>
            <Choice size="sm" className="w-full" label={t("task.section")} disabled={locked} options={task.sections.map((s) => ({ value: s.id, label: s.name }))} value={task.sectionId} onChange={(sectionId) => void act(() => action("/tasks/:id?move", { params, data: { sectionId, beforeId: null } }))} />
          </Row>
        )}
        <Row label={t("task.start")}>
          <DateField label={t("task.start")} clearLabel={t("task.clearDate")} disabled={locked} value={task.startOn} onChange={(startOn) => void save({ startOn })} />
        </Row>
        <Row label={t("task.repeat")}>
          {task.dueOn ? <Choice size="sm" className="w-full" label={t("task.repeat")} disabled={locked} options={REPEATS.map((r) => ({ value: r, label: t(`repeat.${r}`) }))} value={task.repeat} onChange={(r) => void save({ repeat: r as Repeat })} /> : <p className="pt-1 text-sm text-kumo-subtle">{t("task.repeatNeedsDate")}</p>}
        </Row>
        <Row label={t("task.tags")}>
          <TagField tags={task.tags} all={task.allTags} disabled={locked} onChange={(tags) => void save({ tags })} />
        </Row>
        {task.fields.map((field) => (
          <Row key={field.id} label={field.name}>
            <FieldValue field={field} disabled={locked} save={(value) => save({ fields: { [field.id]: value } })} />
          </Row>
        ))}
      </div>

      <MentionField people={task.people} label={t("task.notes")} rows={6} maxLength={50000} readOnly={locked} value={notes} onChange={setNotes} onBlur={saveNotes} />

      {(task.subtasks.length > 0 || !locked) && (
        <section className="flex flex-col gap-1.5">
          <Heading count={task.subtasks.length > 0 && `${subtasksDone}/${task.subtasks.length}`}>{t("task.subtasks")}</Heading>
          <ul className="flex flex-col divide-y divide-kumo-hairline empty:hidden">
            {task.subtasks.map((s) => (
              <li key={s.id} className="flex items-center gap-2.5 py-1.5">
                <CheckButton done={s.done} title={s.title} disabled={locked} onToggle={() => void act(() => action("/tasks/:id?update", { params: { id: s.id }, data: { done: !s.done } }))} />
                {taskLink(s.id, s.title, cn("min-w-0 flex-1 text-kumo-default no-underline wrap-anywhere hover:underline", s.done && "text-kumo-subtle line-through"))}
                <Due day={s.dueOn} today={today} done={s.done} />
                {s.assignee && <Avatar name={s.assignee} size="xs" named />}
              </li>
            ))}
          </ul>
          {!locked && <QuickAdd placeholder={t("task.addSubtask")} save={(value) => act(() => action("/tasks/:id?subtask", { params, data: { title: value } }))} />}
        </section>
      )}

      <TaskFiles ref={files} task={task} locked={locked} />

      <section className="flex flex-col gap-3">
        <Heading>{t("comments.title")}</Heading>
        <ol className="flex flex-col gap-3 empty:hidden">
          {task.comments.map((k) => (
            <li key={k.id} className="flex items-start gap-2.5">
              <Avatar name={k.author} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="text-sm"><strong className="font-medium">{k.author}</strong> <span className="text-kumo-subtle">{f.dateTime(k.createdAt)}</span></p>
                <p className="whitespace-pre-wrap wrap-anywhere">
                  {mentionParts(k.body, task.people).map((part, i) => (part.people.length ? <span key={i} className="font-medium text-kumo-link">{part.text}</span> : part.text))}
                </p>
              </div>
              {k.deletable && <Button size="sm" variant="ghost" shape="square" icon={<TrashIcon />} aria-label={t("comments.delete")} title={t("comments.delete")} onClick={() => void act(() => action("/tasks/:id?deleteComment", { params, data: { id: k.id } }))} />}
            </li>
          ))}
        </ol>
        {!locked && (
          <form
            className="flex flex-col items-start gap-2 *:first:w-full"
            onSubmit={(e) => {
              e.preventDefault()
              void send()
            }}
          >
            <MentionField people={task.people} rows={2} maxLength={20000} placeholder={t("comments.placeholder")} aria-label={t("comments.placeholder")} value={comment} onChange={setComment} onKeyDown={sendKey} />
            <Button type="submit" size="sm" variant="primary" disabled={sending || !comment.trim()}>{t("comments.send")}</Button>
          </form>
        )}
      </section>

      <section className="flex flex-wrap items-center gap-2">
        <Heading>{t("followers.title")}</Heading>
        <ul className="flex gap-1 empty:hidden">{task.followers.map((name, i) => <li key={i}><Avatar name={name} size="xs" named /></li>)}</ul>
        {!locked && <Button size="sm" title={t("followers.hint")} onClick={() => void act(() => action("/tasks/:id?follow", { params, data: { following: !task.following } }))}>{t(task.following ? "followers.stop" : "followers.start")}</Button>}
      </section>
      {task.author && <p className="text-xs text-kumo-subtle">{t("task.by", { name: task.author, date: f.date(task.createdAt) })}</p>}

      {task.can.delete && (
        <ConfirmDelete
          open={asking}
          onClose={() => setAsking(false)}
          title={t("task.deleteTitle")}
          pending={deletion.pending}
          error={deletion.error}
          onConfirm={() => void deletion.act(() => action("/tasks/:id?delete", { params })).then((ok) => ok && setAsking(false))}
        >
          <p>{t("task.deleteText", { title: task.title })}</p>
        </ConfirmDelete>
      )}
    </div>
  )
}
