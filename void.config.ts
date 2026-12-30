// The Worker, for Void: `pnpm dev`, the tests and `pnpm run deploy`.
import { defineConfig } from "void/config"

export default defineConfig({
  worker: { compatibility_date: "2026-10-11", compatibility_flags: ["nodejs_compat"] },
  // `pnpm dev` writes mail to a file and the tests keep it in workerd: only the
  // deployed Worker delivers.
  email: { from: "Projects <projects@mikepage.nl>" },
  // A page always shows what was just saved.
  database: { readReplication: false },
  routing: { isr: false },
  head: {
    title: "Projects",
    // <html lang> is the page's language, set per request in middleware/01.session.ts.
    meta: [{ charset: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, { name: "robots", content: "noindex" }],
  },
  cloudflare: {
    name: "projects",
    // The personal account (the profile in package.json's scripts).
    account_id: "eee4e88ce8e7906927dbf3b285a9cf92",
    routes: [{ pattern: "projects.mikepage.nl", custom_domain: true }],
    workers_dev: false,
    preview_urls: false,
    observability: { enabled: true },
    d1_databases: [{ binding: "DB", database_name: "projects", migrations_dir: "db/migrations" }],
    // Only `void deploy` binds SEND_EMAIL for `email.from`; we deploy with cf, so it is written out. The address of MAIL_FROM (env.ts).
    send_email: [{ name: "SEND_EMAIL", allowed_sender_addresses: ["projects@mikepage.nl"] }],
    r2_buckets: [{ binding: "STORAGE", bucket_name: "projects-attachments" }],
    // The assistant (lib/model.ts): Claude through AI Gateway. Only in the build
    // that is deployed: it has no local stand-in, and `pnpm dev` would need a
    // Cloudflare sign-in.
    ...(process.env["DEPLOY"] ? { ai: { binding: "AI" } } : {}),
  },
})
