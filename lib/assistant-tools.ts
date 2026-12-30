// What the assistant and MCP clients (lib/mcp.ts) can do: each tool runs the same functions in lib/ as the
// pages do, as the person who asks, so their role decides here too. The model
// picks the tools; it never picks whose rights they run with.
import * as z from "zod"
import type { Changes, Planned } from "../src/assistant.ts"
import { access } from "./access.ts"
import { describeValues, listFields } from "./fields.ts"
import { listPeople } from "./people.ts"
import { createProject, getProject, listProjects, listSections } from "./projects.ts"
import type { Caller } from "./roles.ts"
import { Id, ProjectCreate, TaskFields, TemplateSave } from "./schemas.ts"
import { listTags } from "./tags.ts"
import { addComment, canDelete, createTask, deleteTask, findTask, getTask, moveTask, searchTasks, taskDetail, updateTask } from "./tasks.ts"
import { teamNames } from "./teams.ts"
import { saveAsTemplate, templateFacts, useTemplate } from "./templates.ts"
import { PRIORITIES } from "./values.ts"

/** Something a tool did, or why not; `id` and `title` make the link in the chat. */
export interface Done {
  id?: string
  title: string
  error?: string
}

interface Tool<S extends z.ZodType> {
  about: string
  input: S
  needs: Parameters<typeof access.can>[1]
  run: (m: Caller, input: z.output<S>) => Promise<unknown>
  /** For a tool that changes things: how many, whether it always asks first, and what it is about to do. */
  writes?: { count: (input: z.output<S>, m: Caller) => number | Promise<number>; always?: boolean; plan: (m: Caller, input: z.output<S>) => Promise<Planned[]> }
}
const tool = <S extends z.ZodType>(t: Tool<S>) => t as unknown as Tool<z.ZodType<any>>

const day = z.iso.date()
const NewTask = TaskFields.extend({
  projectId: Id,
  sectionId: Id.optional().describe("Default: the project's first section"),
  parentId: Id.optional().describe("Makes it a subtask of this task"),
  subtasks: z.array(z.string().trim().min(1).max(500)).max(30).optional().describe("Titles"),
})
const Change = TaskFields.partial().extend({
  id: Id,
  done: z.boolean().optional(),
  sectionId: Id.optional().describe("Moves it to the end of this section of its own project"),
})

/** One after another, each with its own outcome: one that fails doesn't stop the rest. */
const each = async <T>(items: T[], label: (item: T) => string, run: (item: T) => Promise<Done>): Promise<{ done: Done[] }> => {
  const done: Done[] = []
  for (const item of items) {
    try {
      done.push(await run(item))
    } catch (e) {
      done.push({ title: label(item), error: messageOf(e) })
    }
  }
  return { done }
}

/** An error the model can act on; anything unexpected is logged and kept vague. */
export const messageOf = (e: unknown) => {
  if (e instanceof z.ZodError) return z.prettifyError(e)
  if (typeof (e as { status?: unknown }).status === "number") return (e as Error).message
  console.error("assistant tool failed", e)
  return "It failed"
}

/** The fields of a task as people read them: names for ids. Enum values stay, for the page to translate. */
const readable = async (projectId: string | undefined, m: Caller, fields: Partial<z.output<typeof Change>> & { subtasks?: string[] }): Promise<Changes> => {
  const { title, notes, assigneeId, sectionId, tags, subtasks, done, priority, startOn, dueOn, repeat, fields: own } = fields
  const [people, sections, values] = await Promise.all([assigneeId ? listPeople() : [], sectionId && projectId ? listSections(m, projectId) : [], own && projectId ? describeValues(m, projectId, own) : []])
  return {
    ...(title === undefined ? {} : { title }),
    ...(assigneeId === undefined ? {} : { assignee: people.find((p) => p.id === assigneeId)?.name ?? null }),
    ...(sectionId === undefined ? {} : { section: sections.find((s) => s.id === sectionId)?.name ?? null }),
    ...(dueOn === undefined ? {} : { due: dueOn }),
    ...(startOn === undefined ? {} : { start: startOn }),
    ...(priority === undefined ? {} : { priority }),
    ...(repeat === undefined ? {} : { repeat }),
    ...(done === undefined ? {} : { done }),
    ...(tags === undefined ? {} : { tags: tags.join(", ") || null }),
    ...(values.length ? { fields: values.join(", ") } : {}),
    ...(notes === undefined ? {} : { description: notes || null }),
    ...(subtasks?.length ? { subtasks: subtasks.join(", ") } : {}),
  }
}

/** A new project or template, as a tool reports it. */
const made = async (m: Caller, id: string) => {
  const [p, sections] = await Promise.all([getProject(m, id), listSections(m, id)])
  return { project: { id, name: p.name }, sections: sections.map((s) => ({ id: s.id, name: s.name })) }
}

export const tools = {
  list_workspace: tool({
    about: "The projects (not the archived ones), the templates to start projects from, people, teams and tags, with the ids the other tools need.",
    input: z.object({}),
    needs: { project: ["list"] },
    run: async (m) => {
      const [projects, templates, people, teams, tags] = await Promise.all([listProjects(m), listProjects(m, { template: true }), listPeople(), teamNames(), listTags()])
      const short = (all: typeof projects) => all.map((p) => ({ id: p.id, name: p.name, team: p.team }))
      return { projects: short(projects), templates: short(templates), people, teams, tags }
    },
  }),
  read_project: tool({
    about: "A project's or template's description, settings, sections and own fields (with the ids of their options). On a kanban project a section with isDone finishes the tasks that land in it, and wipLimit is the most open tasks it should hold. For a template, `template` says whether its tasks have dates and assignees; find its tasks with search_tasks and its id.",
    input: z.object({ id: Id }),
    needs: { project: ["read"] },
    run: async (m, { id }) => {
      const p = await getProject(m, id)
      const [sections, fields, template] = await Promise.all([listSections(m, id), listFields(m, id), p.template ? templateFacts(m, id) : null])
      return { id, name: p.name, template, description: p.description, kanban: p.kanban, archived: Boolean(p.archivedAt), sections: sections.map((s) => ({ id: s.id, name: s.name, isDone: s.isDone, wipLimit: s.wipLimit })), fields: fields.map(({ id, name, kind, options }) => ({ id, name, kind, options: options.map((o) => ({ id: o.id, name: o.name })) })) }
    },
  }),
  search_tasks: tool({
    about: "Finds tasks and subtasks, the soonest due first. All filters are optional and combine. `more` says there are more than it returned.",
    input: z.object({
      text: z.string().max(200).optional().describe("In the title or the description"),
      projectId: Id.optional(),
      assignee: Id.optional().describe('A person\'s id, "me" or "none"'),
      status: z.enum(["open", "done", "any"]).default("open"),
      dueFrom: day.optional(),
      dueTo: day.optional().describe("Including this day"),
      tag: z.string().max(60).optional(),
      option: z.object({ fieldId: Id, optionId: Id }).optional().describe("With this option in one of a project's own select or multi fields; ids from read_project"),
      priority: z.enum(PRIORITIES).optional(),
      limit: z.number().int().min(1).max(100).default(50),
    }),
    needs: { task: ["list"] },
    run: (m, input) => searchTasks(m, input),
  }),
  read_task: tool({
    about: "Everything about one task: description, subtasks, comments, tags, the names of its files (not what is in them), the project's own fields and its sections.",
    input: z.object({ id: Id }),
    needs: { task: ["read"] },
    run: async (m, { id }) => {
      const { people: _people, allTags: _tags, can: _can, comments, subtasks, files, ...t } = await taskDetail(m, await getTask(m, id))
      return { ...t, subtasks: subtasks.map((s) => ({ id: s.id, title: s.title, done: s.done, assignee: s.assignee, dueOn: s.dueOn })), files: files.map((a) => a.name), comments: comments.slice(-30).map((c) => ({ author: c.author, body: c.body, at: new Date(c.createdAt).toISOString() })) }
    },
  }),
  create_tasks: tool({
    about: "Makes tasks, each with its subtasks. A repeat needs a due date.",
    input: z.object({ tasks: z.array(NewTask).min(1).max(30) }),
    needs: { task: ["create"] },
    run: (m, { tasks }) =>
      each(tasks, (t) => t.title, async ({ subtasks = [], ...body }) => {
        const row = await createTask(m, body)
        for (const title of subtasks) await createTask(m, { title, projectId: row.projectId, parentId: row.id })
        return { id: row.id, title: row.title }
      }),
    writes: {
      count: ({ tasks }) => tasks.reduce((n, t) => n + 1 + (t.subtasks?.length ?? 0), 0),
      plan: (m, { tasks }) => Promise.all(tasks.map(async ({ title, ...t }) => ({ kind: "create" as const, title, changes: { project: (await getProject(m, t.projectId).catch(() => null))?.name ?? null, ...(await readable(t.projectId, m, t)) } }))),
    },
  }),
  update_tasks: tool({
    about: "Changes tasks: only the fields given. `tags` replaces all tags, `notes` the whole description; null clears a date or the assignee.",
    input: z.object({ changes: z.array(Change).min(1).max(50) }),
    needs: { task: ["update"] },
    run: (m, { changes }) =>
      each(changes, (c) => c.title ?? c.id, async ({ id, sectionId, ...body }) => {
        const before = await getTask(m, id)
        if (sectionId && sectionId !== before.sectionId) await moveTask(m, id, { sectionId, beforeId: null })
        const row = Object.keys(body).length ? await updateTask(m, id, body) : before
        return { id, title: row.title }
      }),
    writes: {
      count: ({ changes }) => changes.length,
      plan: (m, { changes }) =>
        Promise.all(
          changes.map(async ({ id, ...c }) => {
            const task = await findTask(m, id)
            return { kind: "update" as const, title: task?.title ?? "?", changes: await readable(task?.projectId, m, c) }
          }),
        ),
    },
  }),
  comment_on_task: tool({
    about: "Adds a comment in the user's name. Its followers get it in their inbox, and so does anyone mentioned as @ and their full name, so only when the user asks for it.",
    input: z.object({ id: Id, body: z.string().trim().min(1).max(20_000) }),
    needs: { task: ["update"] },
    run: async (m, { id, body }) => {
      const task = await getTask(m, id)
      await addComment(m, id, body)
      return { done: [{ id, title: task.title }] }
    },
    writes: { count: () => 1, plan: async (m, { id, body }) => [{ kind: "comment", title: (await findTask(m, id))?.title ?? "?", changes: { comment: body } }] },
  }),
  delete_tasks: tool({
    about: "Deletes tasks for good, with their subtasks and comments.",
    input: z.object({ ids: z.array(Id).min(1).max(50) }),
    needs: { task: ["update"] },
    run: (m, { ids }) => each(ids, (id) => id, async (id) => ({ title: (await deleteTask(m, id)).title })),
    writes: {
      count: ({ ids }) => ids.length,
      always: true,
      plan: (m, { ids }) =>
        Promise.all(
          ids.map(async (id) => {
            const task = await findTask(m, id)
            return { kind: "delete" as const, title: task?.title ?? "?", changes: {}, refused: !task || !canDelete(m, task) }
          }),
        ),
    },
  }),
  create_project: tool({
    about: "Makes a project. Its sections are To do, Doing and Done unless you name them. With kanban the last section finishes tasks.",
    input: ProjectCreate.extend({ sections: z.array(z.string().trim().min(1).max(100)).min(1).max(15).optional() }),
    needs: { project: ["create"] },
    run: async (m, { sections, ...body }) => {
      return made(m, (await createProject(m, body, sections)).id)
    },
    writes: { count: () => 1, plan: async (_m, { name, description, sections }) => [{ kind: "project", title: name, changes: { ...(description ? { description } : {}), ...(sections ? { section: sections.join(", ") } : {}) } }] },
  }),
  create_project_from_template: tool({
    about: "Makes a project from a template: its sections, fields and tasks, all open. Read the template first: when its tasks have dates, `startOn` is the day its first date goes to and the others move along; left out, the tasks get no dates. With `assignees` the people in it get their tasks, and one message each in their inbox.",
    input: z.object({ templateId: Id, name: TemplateSave.shape.name, startOn: day.optional(), assignees: z.boolean().default(true) }),
    needs: { project: ["create"], task: ["create"] },
    run: async (m, { templateId, startOn = null, ...body }) => made(m, await useTemplate(m, templateId, { ...body, startOn })),
    writes: {
      // Every task it makes counts, so a big template is asked about first.
      count: async ({ templateId }, m) => Math.max(1, (await templateFacts(m, templateId)).tasks),
      plan: async (m, { templateId, name, startOn, assignees }) => {
        const source = await getProject(m, templateId).catch(() => null)
        const facts = await templateFacts(m, templateId)
        return [{ kind: "project", title: name, changes: { template: source?.name ?? null, tasks: String(facts.tasks), ...(facts.dates ? { start: startOn ?? null } : {}), ...(facts.assignees ? { assignees } : {}) }, refused: !source?.template }]
      },
    },
  }),
  save_project_as_template: tool({
    about: "Copies a project to a new template, with its sections, fields and tasks, all as not finished. Comments and files are left out; the project stays as it is.",
    input: TemplateSave.extend({ projectId: Id }),
    needs: { project: ["create"], task: ["create"] },
    run: async (m, { projectId, name }) => made(m, await saveAsTemplate(m, projectId, { name })),
    writes: { count: () => 1, plan: async (m, { projectId, name }) => [{ kind: "template", title: name, changes: { project: (await getProject(m, projectId).catch(() => null))?.name ?? null } }] },
  }),
}
export type ToolName = keyof typeof tools

/** A tool by the name the model gave, if the role allows it. */
export const toolFor = (m: Caller, name: string) => {
  const found = Object.hasOwn(tools, name) ? tools[name as ToolName] : undefined
  return found && access.can(m.role, found.needs) ? found : undefined
}

/** The tools a role gets, as the Messages API wants them. */
export const toolList = (m: Caller) =>
  (Object.keys(tools) as ToolName[])
    .filter((name) => toolFor(m, name))
    .map((name) => {
      const { $schema: _, ...input_schema } = z.toJSONSchema(tools[name].input, { io: "input" })
      return { name, description: tools[name].about, input_schema }
    })
