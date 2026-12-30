// The app's users, and for owners and admins, adding someone and changing or
// removing a user in one dialog, through settings.server.ts. A new user gets
// a link to set their password (lib/users.ts); behind Cloudflare Access there
// are no passwords, and they sign in through Access.
import { Badge, Button, Input, LayerCard, Table } from "@cloudflare/kumo"
import { PlusIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { useState } from "react"
import { useActions } from "../src/actions.ts"
import { Alert, Choice, FormDialog, Page, PageHeader } from "../src/components/kit.tsx"
import { type MessageKey, useI18n } from "../src/i18n.ts"
import type { Props } from "./settings.server.ts"

const roles = ["owner", "admin", "member", "viewer"] as const
type Role = (typeof roles)[number]
const validEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
/** `id` is null for a new user, `title` the name they had when the dialog opened. */
interface Form {
  id: string | null
  title: string
  name: string
  email: string
  password: string
  role: Role
}

export default function Settings({ users, canManage, passwords }: Props) {
  const { t } = useI18n()
  const { act, error, clear, pending } = useActions()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<Form>({ id: null, title: "", name: "", email: "", password: "", role: "member" })
  const [wrong, setWrong] = useState<{ email?: string; password?: string }>({})
  const roleLabel = (role: string) => ((roles as readonly string[]).includes(role) ? t(`role.${role}` as MessageKey) : role)

  const show = (user?: { id: string | null; name: string; email: string; role: string }) => {
    clear()
    setWrong({})
    setForm({ id: user?.id ?? null, title: user?.name ?? "", name: user?.name ?? "", email: user?.email ?? "", password: "", role: (user?.role as Role) || "member" })
    setOpen(true)
  }
  const save = async () => {
    const { id, title, role, password } = form
    const email = form.email.trim()
    const name = form.name.trim()
    if (!validEmail(email)) return setWrong({ email: t("settings.invalidEmail") })
    if (password && password.length < 10) return setWrong({ password: t("settings.passwordShort") })
    setWrong({})
    const ok = await act(() =>
      id
        ? action("/settings?update", { data: { id, name: name || title, email, role, ...(password ? { password } : {}) } })
        : action("/settings?add", { data: { email, name: name || email.split("@")[0]!, role } }),
    )
    if (ok) setOpen(false)
  }
  const remove = async () => {
    const { id } = form
    if (id && (await act(() => action("/settings?remove", { data: { id } })))) setOpen(false)
  }
  const hint = form.id ? (passwords ? t("settings.editHint") : null) : t(passwords ? "settings.addHint" : "settings.addAccessHint")

  return (
    <Page>
      <PageHeader title={t("settings.title")}>
        {canManage && <Button variant="primary" icon={<PlusIcon />} onClick={() => show()}>{t("settings.add")}</Button>}
      </PageHeader>
      {!open && <Alert>{error}</Alert>}
      <LayerCard className="overflow-x-auto">
        <Table>
          <caption className="sr-only">{t("settings.users")}</caption>
          <Table.Header>
            <Table.Row>
              <Table.Head>{t("settings.name")}</Table.Head>
              <Table.Head>{t("settings.email")}</Table.Head>
              <Table.Head>{t("settings.role")}</Table.Head>
              {canManage && <Table.Head><span className="sr-only">{t("action.actions")}</span></Table.Head>}
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {users.map((user) => (
              <Table.Row key={user.key}>
                <Table.Cell>
                  {user.name}
                  {user.isMe && <span className="text-kumo-subtle"> ({t("settings.you")})</span>}
                </Table.Cell>
                <Table.Cell>{user.email}</Table.Cell>
                <Table.Cell>{user.role && <Badge variant="secondary">{roleLabel(user.role)}</Badge>}</Table.Cell>
                {canManage && <Table.Cell className="text-right">{user.id && <Button variant="ghost" size="sm" onClick={() => show(user)}>{t("action.edit")}</Button>}</Table.Cell>}
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      </LayerCard>
      {canManage && (
        <FormDialog open={open} onClose={() => setOpen(false)} title={form.id ? t("settings.editTitle", { name: form.title }) : t("settings.addTitle")} submitLabel={form.id ? t("action.save") : t(passwords ? "settings.addSubmit" : "settings.add")} pending={pending} error={error} onSubmit={() => void save()}>
          <Input label={t("settings.name")} autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label={t("settings.email")} type="email" autoComplete="off" required error={wrong.email} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          {form.id && passwords && <Input label={t("settings.newPassword")} type="password" autoComplete="new-password" error={wrong.password} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />}
          <Choice showLabel label={t("settings.role")} value={form.role} options={roles.map((role) => ({ value: role, label: roleLabel(role) }))} onChange={(role) => setForm({ ...form, role: role as Role })} />
          {hint && <p className="text-kumo-subtle">{hint}</p>}
          {form.id && <div><Button variant="secondary-destructive" size="sm" disabled={pending} onClick={() => void remove()}>{t("settings.remove")}</Button></div>}
        </FormDialog>
      )}
    </Page>
  )
}
