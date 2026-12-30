// Every project as a card with how far it is, and the templates.
import { Button, LinkButton } from "@cloudflare/kumo"
import { DownloadSimpleIcon, FolderIcon, PlusIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { useState } from "react"
import { useActions } from "../../src/actions.ts"
import { Empty, FormDialog, Link, Page, PageHeader, Switcher } from "../../src/components/kit.tsx"
import { Dot } from "../../src/components/parts.tsx"
import ProjectFields, { type ProjectData } from "../../src/components/ProjectFields.tsx"
import { useI18n } from "../../src/i18n.ts"
import type { Props } from "./index.server.ts"

const blank: ProjectData = { name: "", description: "", color: "blue", teamId: null, kanban: false, swimlanes: "none" }

export default function Projects({ items, archived, template, teams, canCreate }: Props) {
  const { t } = useI18n()
  const { act, error, errors, clear, pending } = useActions()
  const [open, setOpen] = useState(false)
  const [data, setData] = useState(blank)
  // By team; without teams, one group without a heading.
  const names = [...new Set(items.map((p) => p.team))].sort((a, b) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))

  const add = () => {
    clear()
    setData(blank)
    setOpen(true)
  }
  // On success the action goes on to the new project.
  const create = () => act(() => action("/projects?create", { data: { ...data, template } }))

  return (
    <Page>
      <PageHeader title={t("projects.title")}>
        {canCreate && (
          <>
            <LinkButton href="/import" icon={<DownloadSimpleIcon />}>{t("nav.import")}</LinkButton>
            <Button variant="primary" icon={<PlusIcon />} onClick={add}>{t(template ? "templates.new" : "projects.new")}</Button>
          </>
        )}
      </PageHeader>
      <Switcher
        label={t("projects.title")}
        items={[
          { href: "/projects", label: t("projects.active"), current: !archived && !template },
          { href: "/projects?templates=1", label: t("templates.title"), current: template },
          { href: "/projects?archived=1", label: t("projects.archived"), current: archived },
        ]}
      />
      {!items.length && <Empty icon={<FolderIcon />} title={t(template ? "templates.empty" : archived ? "projects.noArchived" : "projects.empty")}>{template ? t("templates.emptyText") : archived ? undefined : t("projects.emptyText")}</Empty>}
      {names.map((team) => (
        <section key={team ?? ""} className="flex flex-col gap-3">
          {(names.length > 1 || team) && <h2 className="font-semibold">{team ?? t("project.noTeam")}</h2>}
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(17rem,100%),1fr))] gap-4">
            {items.filter((p) => p.team === team).map((p) => (
              <li key={p.id} className={`c-${p.color}`}>
                <Link href={`/projects/${p.id}`} className="flex h-full flex-col gap-2 rounded-xl bg-kumo-base p-4 text-kumo-default no-underline shadow-xs ring ring-kumo-hairline hover:ring-kumo-line">
                  <span className="flex min-w-0 items-center gap-2"><Dot color={p.color} /><strong className="truncate font-semibold">{p.name}</strong></span>
                  <span className="line-clamp-2 flex-1 text-sm text-kumo-subtle">{p.description}</span>
                  {!template && (
                    <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-kumo-fill">
                      <span className="block h-full rounded-full bg-dot" style={{ width: `${p.total ? Math.round((p.done / p.total) * 100) : 0}%` }} />
                    </span>
                  )}
                  <span className="text-sm text-kumo-subtle">{template ? t("templates.tasks", { count: p.total }) : t("projects.progress", { done: p.done, total: p.total })}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {canCreate && (
        <FormDialog open={open} onClose={() => setOpen(false)} title={t(template ? "templates.new" : "projects.new")} submitLabel={t(template ? "templates.create" : "projects.create")} pending={pending} error={error} onSubmit={() => void create()}>
          <ProjectFields data={data} errors={errors} teams={teams} onChange={(change) => setData((x) => ({ ...x, ...change }))} />
        </FormDialog>
      )}
    </Page>
  )
}
