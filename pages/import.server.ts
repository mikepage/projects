import { defineHandler, definePageAction } from "void"
import { access } from "../lib/access.ts"
import { asanaProjects, readAsanaCsv, readAsanaProject } from "../lib/asana.ts"
import { copyFiles, saveImport } from "../lib/import.ts"
import { AsanaConnect, AsanaFiles, AsanaImport, CsvImport } from "../lib/schemas.ts"

const importer = { project: ["create", "update"], task: ["create", "update"] } as const
const requireImporter = (c: Parameters<typeof access.requireRole>[0]) => access.requireRole(c, { project: [...importer.project], task: [...importer.task] })

export const loader = defineHandler(async (c) => {
  await requireImporter(c)
  return {}
})

// The page keeps the token in memory and sends it with each request; it is
// passed on to Asana and never stored. `reload: false` returns the result
// without loading the page again.
export const actions = {
  connect: definePageAction(
    defineHandler.withValidator({ body: AsanaConnect })(async (c, { body }) => {
      await requireImporter(c)
      return { workspaces: await asanaProjects(body.token) }
    }),
    { reload: false },
  ),

  /** One project per request, so the page can show how far it is. */
  asana: definePageAction(
    defineHandler.withValidator({ body: AsanaImport })(async (c, { body }) => {
      const m = await requireImporter(c)
      return saveImport(m, await readAsanaProject(body.token, body.gid, body))
    }),
    { reload: false },
  ),

  /** What was attached to the project's tasks, a few files per request. */
  files: definePageAction(
    defineHandler.withValidator({ body: AsanaFiles })(async (c, { body }) => copyFiles(await requireImporter(c), body)),
    { reload: false },
  ),

  csv: definePageAction(
    defineHandler.withValidator({ body: CsvImport })(async (c, { body }) => saveImport(await requireImporter(c), readAsanaCsv(body.name, body.csv))),
    { reload: false },
  ),
}
