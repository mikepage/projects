// The files with a task. They are sent one after another as they are chosen,
// dropped on the task or pasted into it (TaskDetail.tsx calls `add`).
import { Button } from "@cloudflare/kumo"
import { ArrowSquareOutIcon, PaperclipIcon, TrashIcon } from "@phosphor-icons/react"
import { action, useRouter } from "@void/react"
import { type Ref, useImperativeHandle, useRef, useState } from "react"
import type { TaskDetail } from "../../lib/tasks.ts"
import { MAX_FILE_BYTES } from "../../lib/values.ts"
import { inLine, useActions } from "../actions.ts"
import { useI18n } from "../i18n.ts"
import { Alert, ConfirmDelete } from "./kit.tsx"

type TaskFile = TaskDetail["files"][number]
export interface FilesHandle {
  add: (files: Iterable<File>) => void
}

export default function TaskFiles({ task, locked, ref }: { task: TaskDetail; locked: boolean; ref: Ref<FilesHandle> }) {
  const { t, f } = useI18n()
  const router = useRouter()
  const { act, error, pending } = useActions()
  const input = useRef<HTMLInputElement>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const [sending, setSending] = useState<string | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const [doomed, setDoomed] = useState<TaskFile | null>(null)

  /** What went wrong, or null. */
  const send = async (taskId: string, file: File) => {
    if (file.size > MAX_FILE_BYTES) return t("files.tooBig", { name: file.name })
    setSending(file.name)
    try {
      const res = await fetch(`/api/tasks/${taskId}/attachments?${new URLSearchParams({ name: file.name }).toString()}`, { method: "POST", body: file, headers: { "content-type": file.type || "application/octet-stream" } })
      if (res.ok) return null
      const body = (await res.json().catch(() => null)) as { error?: string } | null
      return `${file.name}: ${body?.error ?? t("action.failed")}`
    } catch {
      // Also what a folder gives: it can't be read as a file.
      return `${file.name}: ${t("action.failed")}`
    } finally {
      setSending(null)
    }
  }
  const add = (files: Iterable<File>) => {
    const taskId = task.id
    const all = [...files]
    if (locked || !all.length) return
    setFailed([])
    queue.current = queue.current.then(async () => {
      for (const file of all) {
        const problem = await send(taskId, file)
        if (problem) setFailed((x) => [...x, problem])
      }
      await inLine(() => router.refresh())
    })
  }
  useImperativeHandle(ref, () => ({ add }))

  const remove = async () => {
    const id = doomed?.id
    if (id && (await act(() => action("/tasks/:id?deleteFile", { params: { id: task.id }, data: { id } })))) setDoomed(null)
  }
  const size = (bytes: number) => {
    const mb = bytes / 1_000_000
    return mb < 1 ? f.number(Math.ceil(bytes / 1000), { style: "unit", unit: "kilobyte" }) : f.number(mb, { style: "unit", unit: "megabyte", maximumFractionDigits: mb < 10 ? 1 : 0 })
  }
  const about = (file: TaskFile) => [file.link ? new URL(file.href).host : null, file.size === null ? null : size(file.size), file.author, f.date(file.createdAt)].filter(Boolean).join(" · ")
  if (!task.files.length && locked) return null

  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-semibold">{t("files.title")} {task.files.length > 0 && <span className="font-normal text-kumo-subtle">{task.files.length}</span>}</h3>
      {failed.length > 0 && <Alert>{failed.map((problem, i) => <span key={i} className="block">{problem}</span>)}</Alert>}
      <ul className="flex flex-col gap-1 empty:hidden">
        {task.files.map((file) => (
          <li key={file.id} className="flex items-center gap-2">
            <a href={file.href} target="_blank" rel="noopener noreferrer" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1 text-kumo-default no-underline hover:bg-kumo-tint">
              {file.preview ? <img src={file.href} alt="" loading="lazy" className="size-10 shrink-0 rounded object-cover" /> : <span className="grid size-10 shrink-0 place-items-center rounded bg-kumo-recessed text-kumo-subtle">{file.link ? <ArrowSquareOutIcon /> : <PaperclipIcon />}</span>}
              <span className="min-w-0">
                <span className="block truncate">{file.name}</span>
                <span className="block truncate text-xs text-kumo-subtle">{about(file)}</span>
              </span>
            </a>
            {file.deletable && <Button variant="ghost" size="sm" shape="square" icon={<TrashIcon />} aria-label={t("files.delete", { name: file.name })} title={t("files.delete", { name: file.name })} onClick={() => setDoomed(file)} />}
          </li>
        ))}
      </ul>
      {!locked && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" icon={<PaperclipIcon />} disabled={sending !== null} onClick={() => input.current?.click()}>{t("files.add")}</Button>
          <span aria-live="polite" className="text-xs text-kumo-subtle">{sending === null ? t("files.hint") : t("files.sending", { name: sending })}</span>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            aria-label={t("files.add")}
            onChange={(e) => {
              add(e.target.files ?? [])
              // So the same file can be chosen again.
              e.target.value = ""
            }}
          />
        </div>
      )}
      <ConfirmDelete open={doomed !== null} onClose={() => setDoomed(null)} title={t("files.deleteTitle")} pending={pending} error={error} onConfirm={() => void remove()}>
        <p>{t("files.deleteText", { name: doomed?.name ?? "" })}</p>
      </ConfirmDelete>
    </section>
  )
}
