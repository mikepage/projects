// cloudflare-email/: mail through Cloudflare Email Sending
// (void/email's SEND_EMAIL binding), with every send in the sent_mail log.
//
//   // db/schema.ts
//   export { sentMail } from "../lib/cloudflare-email/log.ts"
//
//   // anywhere on the server
//   import { send } from "../lib/cloudflare-email/index.ts"
//   await send({ to, subject, text }, { category: "invitation" })
//
// `send` answers what void/email's sendEmail answers. `withMailLog` adds the
// log to another send function; `listSentMail` reads the log.

import { sendEmail } from "void/email"
import { withMailLog } from "./log.ts"

export * from "./log.ts"
export * from "./outcome.ts"

/** void/email's `sendEmail`, with a sent_mail row for every call. */
export const send = withMailLog(sendEmail)
