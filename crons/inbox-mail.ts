// Mail about unread news (lib/inbox-mail.ts), every five minutes.
import { defineScheduled } from "void"
import { env } from "void/env"
import { sendInboxMail } from "../lib/inbox-mail.ts"

export const cron = "*/5 * * * *"

export default defineScheduled(async () => {
  const { sent, failed } = await sendInboxMail(new Date(), { appUrl: env.APP_URL, from: env.MAIL_FROM })
  if (sent || failed) console.log(`inbox-mail: ${sent} sent, ${failed} failed`)
})
