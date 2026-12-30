import { defineHandler, type InferProps } from "void"
import { access } from "../../lib/access.ts"
import { createField, deleteField, listFields, moveField, updateField } from "../../lib/fields.ts"
import { back, seeOther, today } from "../../lib/pages.ts"
import { listPeople } from "../../lib/people.ts"
import { canDeleteProject, createSection, deleteProject, deleteSection, getProject, moveSection, updateProject, updateSection } from "../../lib/projects.ts"
import { FieldCreate, FieldUpdate, IdBody, MoveBody, ProjectQuery, ProjectUpdate, SectionName, SectionUpdate, TaskInProject, TemplateSave, TemplateUse } from "../../lib/schemas.ts"
import { listTags } from "../../lib/tags.ts"
import { teamNames } from "../../lib/teams.ts"
import { saveAsTemplate, templateFacts, useTemplate } from "../../lib/templates.ts"
import { createTask, findTask, projectBoard, taskDetail } from "../../lib/tasks.ts"

export type Props = InferProps<typeof loader>

type Ctx = Parameters<typeof back>[0] & { req: { param(name: "id"): string } }
const id = (c: Ctx) => c.req.param("id")
const page = (c: Ctx) => back(c, `/projects/${id(c)}`)

// The view, its filters and the open task are the URL, so any of it can be
// linked, reloaded and gone back to.
export const loader = defineHandler(async (c) => {
  const m = await access.requireRole(c, { project: ["read"], task: ["list", "read"] })
  const project = await getProject(m, id(c))
  const q = ProjectQuery.parse(Object.fromEntries(["view", "q", "assignee", "tag", "field", "done", "month", "task"].map((key) => [key, c.req.query(key) || undefined])))
  const kanban = project.kanban && q.view === "board"
  const [sections, people, open, tags, teams, fields, facts] = await Promise.all([
    projectBoard(m, project.id, { q: q.q, assignee: q.assignee, tag: q.tag, field: q.field, done: q.done === "1", recentDone: kanban }),
    listPeople(),
    q.task ? findTask(m, q.task) : undefined,
    listTags(),
    teamNames(),
    listFields(m, project.id),
    project.template ? templateFacts(m, project.id) : null,
  ])
  const day = today(c)
  return {
    project: { id: project.id, name: project.name, description: project.description, color: project.color, archived: Boolean(project.archivedAt), teamId: project.teamId, team: teams.find((x) => x.id === project.teamId)?.name ?? null, kanban: project.kanban, swimlanes: project.swimlanes, template: facts },
    view: q.view,
    filter: { q: q.q, assignee: q.assignee, tag: q.tag, field: q.field, done: q.done === "1" },
    month: q.month ?? day.slice(0, 7),
    today: day,
    sections,
    people,
    tags,
    teams,
    fields,
    now: Date.now(),
    task: open?.projectId === project.id ? await taskDetail(m, open) : null,
    can: { update: access.can(m.role, { project: ["update"], task: ["create", "update"] }), create: access.can(m.role, { project: ["create"], task: ["create"] }), delete: canDeleteProject(m, project) },
  }
})

export const actions = {
  update: defineHandler.withValidator({ body: ProjectUpdate })(async (c, { body }) => {
    await updateProject(await access.requireRole(c, { project: ["update"] }), id(c), body)
    return page(c)
  }),

  delete: defineHandler(async (c) => {
    const m = await access.requireRole(c, { project: ["read"] })
    const { template } = await getProject(m, id(c))
    await deleteProject(m, id(c))
    return seeOther(template ? "/projects?templates=1" : "/projects")
  }),

  /** Each opens the copy. */
  saveAsTemplate: defineHandler.withValidator({ body: TemplateSave })(async (c, { body }) => {
    return seeOther(`/projects/${await saveAsTemplate(await access.requireRole(c, { project: ["create"], task: ["create"] }), id(c), body)}`)
  }),

  useTemplate: defineHandler.withValidator({ body: TemplateUse })(async (c, { body }) => {
    return seeOther(`/projects/${await useTemplate(await access.requireRole(c, { project: ["create"], task: ["create"] }), id(c), body)}`)
  }),

  task: defineHandler.withValidator({ body: TaskInProject })(async (c, { body }) => {
    await createTask(await access.requireRole(c, { task: ["create"] }), { ...body, projectId: id(c) })
    return page(c)
  }),

  addSection: defineHandler.withValidator({ body: SectionName })(async (c, { body }) => {
    await createSection(await access.requireRole(c, { project: ["update"] }), id(c), body.name)
    return page(c)
  }),

  updateSection: defineHandler.withValidator({ body: SectionUpdate })(async (c, { body }) => {
    await updateSection(await access.requireRole(c, { project: ["update"] }), id(c), body)
    return page(c)
  }),

  moveSection: defineHandler.withValidator({ body: MoveBody })(async (c, { body }) => {
    await moveSection(await access.requireRole(c, { project: ["update"] }), id(c), body.id, body.by)
    return page(c)
  }),

  deleteSection: defineHandler.withValidator({ body: IdBody })(async (c, { body }) => {
    await deleteSection(await access.requireRole(c, { project: ["update"] }), id(c), body.id)
    return page(c)
  }),

  addField: defineHandler.withValidator({ body: FieldCreate })(async (c, { body }) => {
    await createField(await access.requireRole(c, { project: ["update"] }), id(c), body)
    return page(c)
  }),

  updateField: defineHandler.withValidator({ body: FieldUpdate })(async (c, { body }) => {
    await updateField(await access.requireRole(c, { project: ["update"] }), id(c), body)
    return page(c)
  }),

  moveField: defineHandler.withValidator({ body: MoveBody })(async (c, { body }) => {
    await moveField(await access.requireRole(c, { project: ["update"] }), id(c), body.id, body.by)
    return page(c)
  }),

  deleteField: defineHandler.withValidator({ body: IdBody })(async (c, { body }) => {
    await deleteField(await access.requireRole(c, { project: ["update"] }), id(c), body.id)
    return page(c)
  }),
}
