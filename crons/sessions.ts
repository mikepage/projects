// Clears ended sessions (lib/users.ts), every night.
import { defineScheduled } from "void"
import { forgetEndedSessions } from "../lib/users.ts"

export const cron = "17 2 * * *"

export default defineScheduled(async () => {
  await forgetEndedSessions(new Date())
})
