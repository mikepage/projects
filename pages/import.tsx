// Bringing projects over from Asana: with a token (pick the projects, one
// after another) or with a project's CSV export.
import { Button, Checkbox, Input } from "@cloudflare/kumo"
import { action, isVoidActionError, useRouter } from "@void/react"
import { type FormEvent, useState } from "react"
import type { ImportResult } from "../lib/import.ts"
import { Alert, Card, Link, Page, PageHeader } from "../src/components/kit.tsx"
import { useI18n } from "../src/i18n.ts"

type Result = ImportResult & { files?: { copied: number; failed: number } }
type Reply<T> = { ok: true; result?: T | undefined } | { ok: false; error: { message: string } }

export default function Import() {
  const { t, f } = useI18n()
  const router = useRouter()
  const [token, setToken] = useState("")
  const [workspaces, setWorkspaces] = useState<{ name: string; projects: { gid: string; name: string }[] }[] | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [take, setTake] = useState({ completed: true, comments: true, files: true })
  const [file, setFile] = useState<File | null>(null)
  const [csvName, setCsvName] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<Result[]>([])
  const projects = workspaces?.flatMap((w) => w.projects) ?? []
  const unmatched = [...new Set(results.flatMap((r) => r.unmatched))]

  /** Runs one request with its label on screen; its result, or null with the error shown. */
  const run = async <T,>(label: string, send: () => Promise<Reply<T>>): Promise<T | null> => {
    setBusy(label)
    setError(null)
    try {
      const reply = await send()
      if (reply.ok) return reply.result ?? null
      setError(reply.error.message)
    } catch (e) {
      setError(isVoidActionError(e) ? e.message : t("action.failed"))
    } finally {
      setBusy(null)
    }
    return null
  }

  const connect = async () => {
    setWorkspaces(null)
    setChosen([])
    const reply = await run(t("import.loading"), () => action("/import?connect", { data: { token } }))
    if (reply) setWorkspaces(reply.workspaces)
  }
  /** The project's files, a few per request; stops at an error, which `run` shows. */
  const copyFiles = async (projectId: string, name: string) => {
    const files = { copied: 0, failed: 0 }
    let after: string | null = null
    do {
      const data: { token: string; projectId: string; after: string | null } = { token, projectId, after }
      const part: { copied: number; failed: number; next: string | null } | null = await run(t("import.copying", { name, count: files.copied }), () => action("/import?files", { data }))
      if (!part) return false
      files.copied += part.copied
      files.failed += part.failed
      after = part.next
      const now = { ...files }
      setResults((all) => all.map((r) => (r.projectId === projectId ? { ...r, files: now } : r)))
    } while (after)
    return true
  }
  const importChosen = async () => {
    setResults([])
    let any = false
    for (const project of projects.filter((p) => chosen.includes(p.gid))) {
      const result = await run(t("import.busy", { name: project.name }), () => action("/import?asana", { data: { token, gid: project.gid, ...take } }))
      if (!result) break
      any = true
      setResults((all) => [...all, result])
      if (take.files && !(await copyFiles(result.projectId, project.name))) break
      setChosen((all) => all.filter((gid) => gid !== project.gid))
    }
    // The sidebar's projects.
    if (any) await router.refresh()
  }
  const importCsv = async () => {
    if (!file) return
    setResults([])
    const csv = await file.text()
    const result = await run(t("import.busy", { name: csvName }), () => action("/import?csv", { data: { name: csvName, csv } }))
    if (!result) return
    setResults([result])
    await router.refresh()
  }
  const on = (go: () => Promise<void>) => (e: FormEvent) => {
    e.preventDefault()
    void go()
  }

  return (
    <Page narrow>
      <PageHeader title={t("import.title")} description={t("import.intro")} />
      <Alert variant="default">{busy}</Alert>
      <Alert>{error}</Alert>
      {results.length > 0 && (
        <Alert variant="secondary">
          {results.map((r) => (
            <span key={r.projectId} className="block">
              <Link href={`/projects/${r.projectId}`} className="text-kumo-link">{r.name}</Link>: {t("import.result", { tasks: r.tasks, comments: r.comments, skipped: r.skipped })}
              {r.files && r.files.copied + r.files.failed > 0 && ` ${t("import.files", { count: r.files.copied })}`}
              {r.files && r.files.failed > 0 && ` ${t("import.filesFailed", { count: r.files.failed })}`}
            </span>
          ))}
        </Alert>
      )}
      {unmatched.length > 0 && <Alert variant="alert">{t("import.unmatched", { names: f.list(unmatched) })}</Alert>}

      <Card title={t("import.tokenTitle")}>
        <p className="text-kumo-subtle">{t("import.tokenText")}</p>
        <form className="flex flex-col gap-4" onSubmit={on(connect)}>
          <Input type="password" autoComplete="off" label={t("import.token")} description={t("import.tokenHint")} required value={token} onChange={(e) => setToken(e.target.value)} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant={workspaces ? "secondary" : "primary"} disabled={!!busy || !token}>{t("import.load")}</Button>
            <a href="https://app.asana.com/0/my-apps" target="_blank" rel="noreferrer" className="text-sm text-kumo-link">{t("import.getToken")}</a>
          </div>
        </form>
        {workspaces && !projects.length && <p className="text-kumo-subtle">{t("import.none")}</p>}
        {projects.length > 0 && (
          <form className="flex flex-col gap-3 border-t border-kumo-hairline pt-4" onSubmit={on(importChosen)}>
            {workspaces?.filter((w) => w.projects.length).map((w) => (
              <fieldset key={w.name} className="flex flex-col gap-2 pb-2">
                <legend className="mb-2 font-medium">{t("import.choose")} · {w.name}</legend>
                {w.projects.map((p) => <Checkbox key={p.gid} label={p.name} checked={chosen.includes(p.gid)} onCheckedChange={(yes) => setChosen((all) => (yes ? [...all, p.gid] : all.filter((gid) => gid !== p.gid)))} />)}
              </fieldset>
            ))}
            <Checkbox label={t("import.completed")} checked={take.completed} onCheckedChange={(completed) => setTake({ ...take, completed })} />
            <Checkbox label={t("import.comments")} checked={take.comments} onCheckedChange={(comments) => setTake({ ...take, comments })} />
            <Checkbox label={t("import.withFiles")} checked={take.files} onCheckedChange={(files) => setTake({ ...take, files })} />
            <div><Button type="submit" variant="primary" disabled={!!busy || !chosen.length}>{t("import.start", { count: chosen.length })}</Button></div>
          </form>
        )}
      </Card>

      <Card title={t("import.csvTitle")}>
        <p className="text-kumo-subtle">{t("import.csvText")}</p>
        <form className="flex flex-col gap-4" onSubmit={on(importCsv)}>
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">{t("import.file")}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              className="text-sm text-kumo-subtle file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-kumo-tint file:px-3 file:py-1.5 file:font-medium file:text-kumo-default"
              onChange={(e) => {
                const picked = e.target.files?.[0] ?? null
                setFile(picked)
                if (picked && !csvName) setCsvName(picked.name.replace(/\.csv$/i, "").replaceAll("_", " "))
              }}
            />
          </label>
          <Input label={t("project.name")} required maxLength={200} value={csvName} onChange={(e) => setCsvName(e.target.value)} />
          <div><Button type="submit" variant="primary" disabled={!!busy || !file || !csvName.trim()}>{t("import.csvStart")}</Button></div>
        </form>
      </Card>
    </Page>
  )
}
