// A task on its own page: a link to share.
import { LayerCard } from "@cloudflare/kumo"
import { Link, Page } from "../../src/components/kit.tsx"
import { ProjectMark } from "../../src/components/parts.tsx"
import TaskDetail from "../../src/components/TaskDetail.tsx"
import type { Props } from "./[id].server.ts"

const taskHref = (id: string) => `/tasks/${id}`

export default function TaskPage({ task, today }: Props) {
  return (
    <Page narrow className="gap-3">
      <Link href={`/projects/${task.project.id}`} className="self-start no-underline hover:underline"><ProjectMark project={task.project} /></Link>
      <LayerCard className="p-5"><TaskDetail key={task.id} task={task} today={today} taskHref={taskHref} /></LayerCard>
    </Page>
  )
}
