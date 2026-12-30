// The sidebar's pages, in order.
import { FolderIcon, type Icon, ListChecksIcon, MagicWandIcon, TrayIcon, UsersThreeIcon } from "@phosphor-icons/react"
import type { MessageKey } from "./messages.ts"

export const nav = [
  { href: "/tasks", key: "nav.myTasks", icon: ListChecksIcon },
  { href: "/inbox", key: "nav.inbox", icon: TrayIcon },
  { href: "/assistant", key: "nav.assistant", icon: MagicWandIcon },
  { href: "/projects", key: "nav.projects", icon: FolderIcon },
  { href: "/teams", key: "nav.teams", icon: UsersThreeIcon },
] as const satisfies readonly { href: string; key: MessageKey; icon: Icon }[]
