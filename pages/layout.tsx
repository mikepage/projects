// The signed-in frame around every page (src/components/Shell.tsx), with this
// app's navigation: the pages, then the projects under their team. Collapsed,
// a project is a tile in its colour with its first letter.
import "../src/app.css"
import { Sidebar } from "@cloudflare/kumo"
import { useShared } from "@void/react"
import type { ReactNode } from "react"
import type { Color } from "../lib/values.ts"
import Shell from "../src/components/Shell.tsx"
import { useI18n } from "../src/i18n.ts"
import { nav } from "../src/nav.ts"

interface NavProject {
  id: string
  name: string
  color: Color
  team: string | null
}
/** Its first letter or digit, whole when it is an emoji. */
const initial = (name: string) => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? [...name][0] ?? "").toUpperCase()

const Tile = ({ project }: { project: NavProject }) => (
  <span aria-hidden className={`c-${project.color} grid size-5 shrink-0 place-items-center rounded bg-dot text-[11px] font-semibold text-white`}>{initial(project.name)}</span>
)

const Nav = () => {
  const { path, projects, unread } = useShared<{ path: string; projects: NavProject[]; unread: number }>()
  const { t } = useI18n()
  // A project has its own line below, so Projects is current on the list only.
  const current = (href: string) => path === href || (href !== "/projects" && path.startsWith(`${href}/`))
  /** By team, those without one last: the order they come in (middleware/01.session.ts). */
  const teams = [...new Set(projects.map((p) => p.team))]
  return (
    <>
      <Sidebar.Group>
        <Sidebar.Menu>
          {nav.map((item) => (
            <Sidebar.MenuItem key={item.href}>
              <Sidebar.MenuButton icon={item.icon} href={item.href} active={current(item.href)} tooltip={t(item.key)} aria-current={current(item.href) ? "page" : undefined}>
                {t(item.key)}
                {item.href === "/inbox" && unread > 0 && (
                  <Sidebar.MenuBadge>
                    <span aria-hidden>{unread > 99 ? "99+" : unread}</span>
                    <span className="sr-only">{t("nav.unread", { count: unread })}</span>
                  </Sidebar.MenuBadge>
                )}
              </Sidebar.MenuButton>
            </Sidebar.MenuItem>
          ))}
        </Sidebar.Menu>
      </Sidebar.Group>
      {teams.map((team) => (
        <Sidebar.Group key={team ?? ""}>
          <Sidebar.GroupLabel>{team ?? t("nav.projects")}</Sidebar.GroupLabel>
          <Sidebar.Menu>
            {projects.filter((p) => p.team === team).map((p) => (
              <Sidebar.MenuItem key={p.id}>
                <Sidebar.MenuButton icon={<Tile project={p} />} href={`/projects/${p.id}`} active={current(`/projects/${p.id}`)} tooltip={p.name} aria-current={current(`/projects/${p.id}`) ? "page" : undefined}>
                  {p.name}
                </Sidebar.MenuButton>
              </Sidebar.MenuItem>
            ))}
          </Sidebar.Menu>
        </Sidebar.Group>
      ))}
    </>
  )
}

export default function Layout({ children }: { children: ReactNode }) {
  return <Shell name="Projects" home="/tasks" nav={<Nav />}>{children}</Shell>
}
