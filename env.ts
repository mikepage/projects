// Server values, set with `pnpm void secret put <NAME>`; locally from .env.
import { defineEnv, string, url } from "void/env"

export default defineEnv({
  // Generate with: openssl rand -base64 32
  BETTER_AUTH_SECRET: string(),
  /**
   * Sign-in through Cloudflare Access (lib/cloudflare-access.ts): the team's
   * full host (`your-team.cloudflareaccess.com`) and the Access application's
   * Audience (AUD) tag. With them set, Access's token is the sign-in and
   * passwords are off; unset (local dev, tests), email and password. One
   * without the other refuses everyone.
   */
  CF_ACCESS_TEAM_DOMAIN: string().optional(),
  CF_ACCESS_AUD: string().optional(),
  /** Where people open this app, for links in its mail. */
  APP_URL: url().default("https://projects.mikepage.nl"),
  /** Who the app's mail is from; its domain must be on Cloudflare Email Sending. */
  MAIL_FROM: string().default("Projects <projects@mikepage.nl>"),
  /**
   * The assistant (lib/model.ts) uses the Worker's `AI` binding
   * (void.config.ts) unless this is set: a local fake that answers like
   * Anthropic's Messages API. Never set it deployed.
   */
  AI_API_URL: url().optional(),
})
