// A project as a list, a board or a calendar. Tasks drag between sections
// (list, board) and days (calendar); the task panel does the same without a
// mouse. A drop shows at once and is put back if saving fails.
import { Badge, Button, Checkbox, Input, LayerCard, LinkButton, cn } from "@cloudflare/kumo"
import { ArchiveIcon, ArrowLeftIcon, ArrowRightIcon, CalendarBlankIcon, CaretLeftIcon, CaretRightIcon, CopyIcon, KanbanIcon, ListBulletsIcon, PencilSimpleIcon, PlusIcon, SlidersHorizontalIcon, TrashIcon } from "@phosphor-icons/react"
import { action } from "@void/react"
import { type DragEvent, useEffect, useState } from "react"
import { hasOptions } from "../../lib/values.ts"
import { useActions } from "../../src/actions.ts"
import FieldsDialog from "../../src/components/FieldsDialog.tsx"
import KanbanBoard, { cardClass, type LaneChange, lowerHalf } from "../../src/components/KanbanBoard.tsx"
import { Alert, Avatar, Choice, ConfirmDelete, DateField, Fold, FormDialog, Link, MoreMenu, Page, PageHeader, Switcher } from "../../src/components/kit.tsx"
import { Dot, QuickAdd, TaskLine } from "../../src/components/parts.tsx"
import ProjectFields, { type ProjectData } from "../../src/components/ProjectFields.tsx"
import WithTask from "../../src/components/TaskPane.tsx"
import { addMonths, monthWeeks } from "../../src/dates.ts"
import { useI18n } from "../../src/i18n.ts"
import type { Props } from "./[id].server.ts"

type Section = Props["sections"][number]
type Task = Section["tasks"][number]
type Dialogs = "project" | "section" | "deleteSection" | "fields" | "copy" | "start" | "delete"

const views = [
  { view: "list", icon: <ListBulletsIcon /> },
  { view: "board", icon: <KanbanIcon /> },
  { view: "calendar", icon: <CalendarBlankIcon /> },
] as const

export default function Project(props: Props) {
  // A new project starts with fresh state: what is folded, typed or open.
  return <ProjectPage key={props.project.id} {...props} />
}

function ProjectPage({ project, view, filter, month, today, now, sections, people, tags, teams, fields, task: openTask, can }: Props) {
  const { t, f } = useI18n()
  const { act, go, error } = useActions()
  const params = { id: project.id }

  /** This page's URL with some of its state changed; the open task only when asked. */
  const href = (change: { view?: string; q?: string; assignee?: string; tag?: string; field?: string; done?: boolean; month?: string; task?: string } = {}) => {
    const s = { view: view as string, ...filter, month, ...change }
    const query = new URLSearchParams()
    if (s.view !== "list") query.set("view", s.view)
    if (s.q) query.set("q", s.q)
    if (s.assignee) query.set("assignee", s.assignee)
    if (s.tag) query.set("tag", s.tag)
    if (s.field) query.set("field", s.field)
    if (s.done) query.set("done", "1")
    if (s.view === "calendar" && s.month !== today.slice(0, 7)) query.set("month", s.month)
    if (change.task) query.set("task", change.task)
    const search = query.toString()
    return `/projects/${project.id}${search ? `?${search}` : ""}`
  }
  const taskHref = (task: string) => href({ task })
  const [search, setSearch] = useState(filter.q ?? "")
  useEffect(() => setSearch(filter.q ?? ""), [filter.q])
  const filtered = Boolean(filter.q || filter.assignee || filter.tag || filter.field)
  /** Every option of the project's own pick lists, as "Status: Open". */
  const fieldOptions = fields.filter((x) => hasOptions(x.kind)).flatMap((x) => x.options.map((o) => ({ value: `${x.id}:${o.id}`, label: `${x.name}: ${o.name}`, icon: <Dot color={o.color} /> })))

  // The tasks as shown: the server's, with a drop applied before it is saved.
  // `from` is the server's list the drop was applied to: a newer one replaces it.
  const [moved, setMoved] = useState<{ from: Section[]; sections: Section[] } | null>(null)
  const shown = moved?.from === sections ? moved.sections : sections
  const all = shown.flatMap((s) => s.tasks)
  const [dragging, setDragging] = useState<string | null>(null)
  /** Where a drop would land: before a task, or at the end of a section. */
  const [over, setOver] = useState<{ section: string; before: string | null } | null>(null)
  const [overDay, setOverDay] = useState<string | null>(null)

  const start = (e: DragEvent, task: Task) => {
    if (!can.update) return
    e.dataTransfer.effectAllowed = "move"
    e.dataTransfer.setData("text/plain", task.title)
    setDragging(task.id)
  }
  const stop = () => {
    setDragging(null)
    setOver(null)
    setOverDay(null)
  }
  const hover = (e: DragEvent, section: Section, index: number | null) => {
    if (!dragging) return
    e.preventDefault()
    e.stopPropagation()
    let at = index === null ? section.tasks.length : index + (lowerHalf(e) ? 1 : 0)
    // The dragged task itself is no place to land before.
    while (section.tasks[at]?.id === dragging) at++
    const before = section.tasks[at]?.id ?? null
    if (over?.section !== section.id || over.before !== before) setOver({ section: section.id, before })
  }
  /** Shows the change at once, saves it, and puts it back when that fails. */
  const apply = async (next: Section[], send: Parameters<typeof act>[0]) => {
    setMoved({ from: sections, sections: next })
    if (!(await act(send))) setMoved(null)
  }
  const moveCard = (id: string, sectionId: string, beforeId: string | null, lane: LaneChange = {}) => {
    const from = shown.find((s) => s.tasks.some((x) => x.id === id))
    const task = from?.tasks.find((x) => x.id === id)
    if (!from || !task) return
    if (from.id === sectionId && !Object.keys(lane).length && (from.tasks[from.tasks.indexOf(task) + 1]?.id ?? null) === beforeId) return
    const next = shown.map((s) => {
      const rest = s.tasks.filter((x) => x.id !== id)
      if (s.id !== sectionId) return { ...s, tasks: rest }
      const index = beforeId ? rest.findIndex((x) => x.id === beforeId) : -1
      return { ...s, tasks: rest.toSpliced(index < 0 ? rest.length : index, 0, { ...task, ...lane }) }
    })
    void apply(next, () => action("/tasks/:id?move", { params: { id }, data: { sectionId, beforeId, ...lane } }))
  }
  const drop = (e: DragEvent) => {
    e.preventDefault()
    if (dragging && over) moveCard(dragging, over.section, over.before)
    stop()
  }
  const dropOnDay = (e: DragEvent, day: string) => {
    e.preventDefault()
    const task = all.find((x) => x.id === dragging)
    stop()
    if (!task || task.dueOn === day) return
    void apply(shown.map((s) => ({ ...s, tasks: s.tasks.map((x) => (x.id === task.id ? { ...x, dueOn: day } : x)) })), () => action("/tasks/:id?update", { params: { id: task.id }, data: { dueOn: day } }))
  }
  const toggle = (task: Task) => void act(() => action("/tasks/:id?update", { params: { id: task.id }, data: { done: !task.done } }))
  const addTask = (data: { title: string; sectionId?: string } & LaneChange) => act(() => action("/projects/:id?task", { params, data }))

  // One dialog at a time, with its own error.
  const form = useActions()
  const [dialog, setDialog] = useState<Dialogs | null>(null)
  const [data, setData] = useState<ProjectData>({ name: "", description: "", color: "blue", teamId: null, kanban: false, swimlanes: "none" })
  const [section, setSection] = useState({ id: null as string | null, name: "", wipLimit: "", isDone: false })
  const [copy, setCopy] = useState({ name: "", startOn: null as string | null, assignees: true })
  const close = () => setDialog(null)
  const show = (which: Dialogs) => {
    form.clear()
    setDialog(which)
  }
  const submit = async (send: Parameters<typeof act>[0]) => {
    if (await form.act(send)) close()
  }
  const editProject = () => {
    setData({ name: project.name, description: project.description, color: project.color, teamId: project.teamId, kanban: project.kanban, swimlanes: project.swimlanes })
    show("project")
  }
  const editSection = (s?: { id: string; name: string; wipLimit: number | null; isDone: boolean }) => {
    setSection({ id: s?.id ?? null, name: s?.name ?? "", wipLimit: s?.wipLimit?.toString() ?? "", isDone: s?.isDone ?? false })
    show("section")
  }
  const saveSection = () => {
    const { id, name, isDone } = section
    const wipLimit = Number(section.wipLimit) || null
    void submit(() => (id ? action("/projects/:id?updateSection", { params, data: { id, name, wipLimit, isDone } }) : action("/projects/:id?addSection", { params, data: { name } })))
  }
  const openCopy = (which: "copy" | "start") => {
    setCopy({ name: project.name, startOn: project.template?.dates ? today : null, assignees: true })
    show(which)
  }
  const shared = { onClose: close, pending: form.pending, error: form.error }

  const shift = (id: string, by: -1 | 1) => void act(() => action("/projects/:id?moveSection", { params, data: { id, by } }))
  const sectionMenu = (s: { id: string; name: string; wipLimit: number | null; isDone: boolean }, at: number) =>
    can.update && (
      <MoreMenu
        label={t("section.actionsFor", { name: s.name })}
        items={[
          { label: t("section.edit"), icon: <PencilSimpleIcon />, onClick: () => editSection(s) },
          at > 0 && { label: t("section.earlier"), icon: <ArrowLeftIcon />, onClick: () => shift(s.id, -1) },
          at < shown.length - 1 && { label: t("section.later"), icon: <ArrowRightIcon />, onClick: () => shift(s.id, 1) },
          shown.length > 1 && {
            label: t("section.delete"),
            icon: <TrashIcon />,
            danger: true,
            onClick: () => {
              setSection({ id: s.id, name: s.name, wipLimit: "", isDone: false })
              show("deleteSection")
            },
          },
        ]}
      />
    )

  const [folded, setFolded] = useState<string[]>([])
  const board = view === "board"
  const undated = all.filter((x) => !x.dueOn).length
  const sectionsView = (
    <div className={board ? "flex items-start gap-3 overflow-x-auto pb-2" : "flex flex-col gap-5"}>
      {shown.map((s, at) => {
        const open = board || !folded.includes(s.id)
        const heading = <h2 className="min-w-0 truncate font-semibold text-kumo-default">{s.name}</h2>
        return (
          <section key={s.id} className={cn("flex flex-col gap-2 rounded-lg", board && "w-72 shrink-0 bg-kumo-recessed p-2", over?.section === s.id && over.before === null && "drop-into")} onDragOver={(e) => hover(e, s, null)} onDrop={drop}>
            <header className={cn("flex items-center gap-2", board && "px-1")}>
              {board ? heading : <Fold open={open} onToggle={() => setFolded((x) => (open ? [...x, s.id] : x.filter((id) => id !== s.id)))}>{heading}</Fold>}
              <span className="text-sm text-kumo-subtle">{s.tasks.length}</span>
              <span className={cn(board && "ml-auto")}>{sectionMenu(s, at)}</span>
            </header>
            {open && (
              <>
                {s.tasks.length > 0 && (
                  <ul className={board ? "flex flex-col gap-2" : "divide-y divide-kumo-hairline rounded-lg bg-kumo-base ring ring-kumo-hairline"}>
                    {s.tasks.map((task, i) => (
                      <li
                        key={task.id}
                        draggable={can.update}
                        className={
                          board
                            ? cardClass({ open: openTask?.id === task.id, dragged: dragging === task.id, before: over?.before === task.id, done: task.done })
                            : cn("relative flex items-center gap-3 px-3 py-2.5 first:rounded-t-lg last:rounded-b-lg hover:bg-kumo-tint", openTask?.id === task.id && "bg-kumo-tint", dragging === task.id && "opacity-40", over?.before === task.id && "drop-before")
                        }
                        onDragStart={(e) => start(e, task)}
                        onDragEnd={stop}
                        onDragOver={(e) => hover(e, s, i)}
                      >
                        <TaskLine card={board} task={task} today={today} href={taskHref(task.id)} disabled={!can.update} onToggle={() => toggle(task)} />
                      </li>
                    ))}
                  </ul>
                )}
                {can.update ? <QuickAdd placeholder={t("task.add")} save={(title) => addTask({ title, sectionId: s.id })} /> : !s.tasks.length && <p className="px-1 text-sm text-kumo-subtle">{t("section.empty")}</p>}
              </>
            )}
          </section>
        )
      })}
      {can.update && <Button variant="ghost" className="shrink-0 self-start" icon={<PlusIcon />} onClick={() => editSection()}>{t("section.new")}</Button>}
    </div>
  )
  const weeks = monthWeeks(month)
  const calendar = (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">{f.date(`${month}-01`, { month: "long", year: "numeric" })}</h2>
        <div className="flex gap-1">
          <LinkButton size="sm" shape="square" href={href({ month: addMonths(month, -1) })} aria-label={t("calendar.previous")} icon={<CaretLeftIcon />} />
          <LinkButton size="sm" href={href({ month: today.slice(0, 7) })}>{t("calendar.today")}</LinkButton>
          <LinkButton size="sm" shape="square" href={href({ month: addMonths(month, 1) })} aria-label={t("calendar.next")} icon={<CaretRightIcon />} />
        </div>
        {undated > 0 && <span className="text-sm text-kumo-subtle">{t("calendar.undated", { count: undated })}</span>}
      </div>
      <LayerCard className="overflow-x-auto">
        <table className="w-full min-w-160 table-fixed border-collapse">
          <thead>
            <tr>{weeks[0]!.map((day) => <th key={day} scope="col" className="border-b border-kumo-hairline px-2 py-1.5 text-left text-xs font-medium text-kumo-subtle">{f.date(day, { weekday: "short" })}</th>)}</tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]}>
                {week.map((day) => (
                  <td
                    key={day}
                    className={cn("h-24 border border-kumo-hairline p-1.5 align-top first:border-l-0 last:border-r-0", day.slice(0, 7) !== month && "bg-kumo-recessed", overDay === day && "drop-into")}
                    onDragOver={(e) => {
                      if (!dragging) return
                      e.preventDefault()
                      if (overDay !== day) setOverDay(day)
                    }}
                    onDrop={(e) => dropOnDay(e, day)}
                  >
                    <time dateTime={day} className={cn("mb-1 grid size-5 place-items-center rounded-full text-xs", day === today ? "bg-kumo-brand font-semibold text-white" : "text-kumo-subtle")}>{Number(day.slice(8))}</time>
                    {all.filter((x) => x.dueOn === day).map((task) => (
                      <Link key={task.id} href={taskHref(task.id)} preserveScroll title={task.title} draggable={can.update} onDragStart={(e: DragEvent) => start(e, task)} onDragEnd={stop} className={cn(`c-${project.color} mb-1 block truncate rounded border-l-3 border-dot bg-dot-tint px-1.5 py-0.5 text-xs text-kumo-default no-underline`, task.done && "line-through opacity-60")}>
                        {task.title}
                      </Link>
                    ))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </LayerCard>
    </>
  )

  return (
    <>
      <WithTask task={openTask} today={today} closeHref={href()} taskHref={taskHref}>
        <Page>
          <PageHeader title={project.name} description={project.description || undefined} mark={<Dot color={project.color} large />} after={(project.archived || project.template) && <Badge variant="secondary">{t(project.template ? "templates.one" : "projects.archived")}</Badge>}>
            {project.template && can.create && <Button variant="primary" onClick={() => openCopy("start")}>{t("templates.use")}</Button>}
            <MoreMenu
              size="base"
              variant="secondary"
              label={t("action.actions")}
              items={[
                can.update && { label: t(project.template ? "templates.edit" : "project.edit"), icon: <PencilSimpleIcon />, onClick: editProject },
                can.update && { label: t("section.new"), icon: <PlusIcon />, onClick: () => editSection() },
                can.update && { label: t("fields.title"), icon: <SlidersHorizontalIcon />, onClick: () => show("fields") },
                can.create && !project.template && { label: t("templates.save"), icon: <CopyIcon />, onClick: () => openCopy("copy") },
                can.update && !project.template && { label: t(project.archived ? "project.unarchive" : "project.archive"), icon: <ArchiveIcon />, onClick: () => void act(() => action("/projects/:id?update", { params, data: { archived: !project.archived } })) },
                can.delete && { label: t("action.delete"), icon: <TrashIcon />, danger: true, onClick: () => show("delete") },
              ]}
            />
          </PageHeader>

          <div className="flex flex-wrap items-center gap-3">
            <Switcher label={t("view.label")} items={views.map((v) => ({ href: href({ view: v.view }), label: t(`view.${v.view}`), icon: v.icon, current: view === v.view }))} />
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <form
                role="search"
                onSubmit={(e) => {
                  e.preventDefault()
                  void go(href({ q: search.trim() }))
                }}
              >
                <Input size="sm" type="search" name="q" className="w-40" placeholder={t("filter.search")} aria-label={t("filter.search")} value={search} onChange={(e) => setSearch(e.target.value)} />
              </form>
              <Choice size="sm" label={t("filter.assignee")} empty={t("filter.everyone")} options={[{ value: "me", label: t("filter.me") }, { value: "none", label: t("filter.nobody") }, ...people.map((p) => ({ value: p.id, label: p.name, icon: <Avatar name={p.name} size="xs" /> }))]} value={filter.assignee ?? ""} onChange={(assignee) => void go(href({ assignee }))} />
              {tags.length > 0 && <Choice size="sm" label={t("filter.tag")} empty={t("filter.allTags")} options={tags.map((tag) => ({ value: tag, label: tag }))} value={filter.tag ?? ""} onChange={(tag) => void go(href({ tag }))} />}
              {fieldOptions.length > 0 && <Choice size="sm" label={t("filter.field")} empty={t("filter.allFields")} options={fieldOptions} value={filter.field ?? ""} onChange={(field) => void go(href({ field }))} />}
              <Checkbox label={t("filter.done")} checked={filter.done} onCheckedChange={(done) => void go(href({ done }))} />
            </div>
          </div>
          <Alert>{error}</Alert>
          {filtered && !all.length && <p className="text-kumo-subtle">{t("filter.noMatch")}</p>}

          {view === "calendar" ? calendar : board && project.kanban ? <KanbanBoard sections={shown} swimlanes={project.swimlanes} today={today} now={now} openId={openTask?.id} canUpdate={can.update} taskHref={taskHref} add={addTask} onToggle={toggle} onMove={moveCard} actions={sectionMenu} /> : sectionsView}
        </Page>
      </WithTask>

      {can.update && (
        <>
          <FormDialog {...shared} open={dialog === "project"} title={t(project.template ? "templates.edit" : "project.edit")} submitLabel={t("action.save")} onSubmit={() => void submit(() => action("/projects/:id?update", { params, data }))}>
            <ProjectFields data={data} errors={form.errors} teams={teams} onChange={(change) => setData((x) => ({ ...x, ...change }))} />
          </FormDialog>
          <FormDialog {...shared} open={dialog === "section"} title={t(section.id ? "section.edit" : "section.new")} submitLabel={t("action.save")} disabled={!section.name.trim()} onSubmit={saveSection}>
            <Input label={t("section.name")} required maxLength={100} value={section.name} onChange={(e) => setSection({ ...section, name: e.target.value })} />
            {project.kanban && section.id && (
              <>
                <Input type="number" min={1} max={999} label={t("section.limit")} description={t("section.limitHint")} value={section.wipLimit} onChange={(e) => setSection({ ...section, wipLimit: e.target.value })} />
                <Checkbox label={t("section.isDone")} checked={section.isDone} onCheckedChange={(isDone) => setSection({ ...section, isDone })} />
              </>
            )}
          </FormDialog>
          <ConfirmDelete {...shared} open={dialog === "deleteSection"} title={t("section.deleteTitle")} onConfirm={() => void submit(() => action("/projects/:id?deleteSection", { params, data: { id: section.id! } }))}>
            <p>{t("section.deleteText", { name: section.name })}</p>
          </ConfirmDelete>
          <FieldsDialog open={dialog === "fields"} onClose={close} projectId={project.id} fields={fields} />
        </>
      )}
      {can.create && (
        // Both open the copy.
        <>
          <FormDialog {...shared} open={dialog === "start"} title={t("templates.useTitle")} submitLabel={t("projects.create")} disabled={!copy.name.trim()} onSubmit={() => void submit(() => action("/projects/:id?useTemplate", { params, data: copy }))}>
            <Input label={t("project.name")} required maxLength={200} value={copy.name} onChange={(e) => setCopy({ ...copy, name: e.target.value })} />
            {project.template?.dates && (
              <div className="flex flex-col gap-1.5">
                <span className="font-medium">{t("templates.start")}</span>
                <DateField label={t("templates.start")} clearLabel={t("task.clearDate")} value={copy.startOn} onChange={(startOn) => setCopy({ ...copy, startOn })} />
                <p className="text-sm text-kumo-subtle">{t("templates.startHint")}</p>
              </div>
            )}
            {project.template?.assignees && (
              <div className="flex flex-col gap-1">
                <Checkbox label={t("templates.assignees")} checked={copy.assignees} onCheckedChange={(assignees) => setCopy({ ...copy, assignees })} />
                <p className="pl-6 text-sm text-kumo-subtle">{t("templates.assigneesHint")}</p>
              </div>
            )}
          </FormDialog>
          <FormDialog {...shared} open={dialog === "copy"} title={t("templates.save")} submitLabel={t("templates.create")} disabled={!copy.name.trim()} onSubmit={() => void submit(() => action("/projects/:id?saveAsTemplate", { params, data: { name: copy.name } }))}>
            <Input label={t("project.name")} required maxLength={200} value={copy.name} onChange={(e) => setCopy({ ...copy, name: e.target.value })} />
            <p className="text-kumo-subtle">{t("templates.saveHint")}</p>
          </FormDialog>
        </>
      )}
      {can.delete && (
        <ConfirmDelete {...shared} open={dialog === "delete"} title={t(project.template ? "templates.deleteTitle" : "project.deleteTitle")} onConfirm={() => void submit(() => action("/projects/:id?delete", { params }))}>
          <p>{t("project.deleteText", { name: project.name })}</p>
        </ConfirmDelete>
      )}
    </>
  )
}
