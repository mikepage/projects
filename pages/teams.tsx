// Teams with their people and projects. A project joins one in its own form.
import { Button, Input, LayerCard } from "@cloudflare/kumo"
import { PencilSimpleIcon, PlusIcon, TrashIcon, UsersThreeIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { useState } from "react"
import { useActions } from "../src/actions.ts"
import { Avatar, ConfirmDelete, Empty, FormDialog, Link, MoreMenu, MultiChoice, Page, PageHeader } from "../src/components/kit.tsx"
import { Dot } from "../src/components/parts.tsx"
import { useI18n } from "../src/i18n.ts"
import type { Props } from "./teams.server.ts"

type Team = Props["teams"][number]

export default function Teams({ teams, people, me, can }: Props) {
  const { t } = useI18n()
  const { act, error, clear, pending } = useActions()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ id: null as string | null, name: "", members: [] as string[] })
  const [doomed, setDoomed] = useState<Team | null>(null)

  const show = (team?: Team) => {
    clear()
    setForm(team ? { id: team.id, name: team.name, members: team.members.map((p) => p.id) } : { id: null, name: "", members: [me] })
    setOpen(true)
  }
  const save = async () => {
    const { id, name, members } = form
    if (await act(() => (id ? action("/teams?update", { data: { id, name, members } }) : action("/teams?create", { data: { name, members } })))) setOpen(false)
  }
  const remove = async () => {
    const id = doomed?.id
    if (id && (await act(() => action("/teams?delete", { data: { id } })))) setDoomed(null)
  }
  return (
    <Page>
      <PageHeader title={t("teams.title")} description={t("teams.intro")}>
        {can.create && <Button variant="primary" icon={<PlusIcon />} onClick={() => show()}>{t("teams.new")}</Button>}
      </PageHeader>
      {!teams.length && <Empty icon={<UsersThreeIcon />} title={t("teams.empty")}>{t("teams.emptyText")}</Empty>}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(17rem,100%),1fr))] gap-4 empty:hidden">
        {teams.map((team) => (
          <li key={team.id}>
            <LayerCard className="flex h-full flex-col gap-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="truncate font-semibold">{team.name}</h2>
                <MoreMenu
                  label={t("teams.actionsFor", { name: team.name })}
                  items={[
                    can.update && { label: t("action.edit"), icon: <PencilSimpleIcon />, onClick: () => show(team) },
                    team.deletable && {
                      label: t("action.delete"),
                      icon: <TrashIcon />,
                      danger: true,
                      onClick: () => {
                        clear()
                        setDoomed(team)
                      },
                    },
                  ]}
                />
              </div>
              {team.members.length ? <ul className="flex flex-wrap gap-1" aria-label={t("teams.members")}>{team.members.map((p) => <li key={p.id}><Avatar name={p.name} named /></li>)}</ul> : <p className="text-sm text-kumo-subtle">{t("teams.noMembers")}</p>}
              {team.projects.length ? (
                <ul className="flex flex-col gap-1" aria-label={t("teams.projects")}>
                  {team.projects.map((p) => <li key={p.id}><Link href={`/projects/${p.id}`} className="flex min-w-0 items-center gap-2 text-kumo-default no-underline hover:underline"><Dot color={p.color} /><span className="truncate">{p.name}</span></Link></li>)}
                </ul>
              ) : (
                <p className="text-sm text-kumo-subtle">{t("teams.noProjects")}</p>
              )}
            </LayerCard>
          </li>
        ))}
      </ul>
      {can.create && (
        <FormDialog open={open} onClose={() => setOpen(false)} title={t(form.id ? "teams.edit" : "teams.new")} submitLabel={t(form.id ? "action.save" : "teams.create")} pending={pending} disabled={!form.name.trim()} error={error} onSubmit={() => void save()}>
          <Input label={t("teams.name")} required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <MultiChoice showLabel label={t("teams.members")} options={people.map((p) => ({ value: p.id, label: p.name, icon: <Avatar name={p.name} size="xs" /> }))} value={form.members} onChange={(members) => setForm({ ...form, members })} />
        </FormDialog>
      )}
      <ConfirmDelete open={doomed !== null} onClose={() => setDoomed(null)} title={t("teams.deleteTitle")} pending={pending} error={error} onConfirm={() => void remove()}>
        <p>{t("teams.deleteText", { name: doomed?.name ?? "" })}</p>
      </ConfirmDelete>
    </Page>
  )
}
