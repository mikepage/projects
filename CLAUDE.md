# projects

A Void app. Void owns routing, auth, D1 and the build; the app is plain
files. Roles (`lib/roles.ts`) and translations (`lib/i18n.ts`) are the app's
own code.

**Always use the Cloudflare CLI (`cf`) with the `personal` profile**: deploys,
secrets, D1. Never `wrangler deploy` or `void deploy`. The Worker is
`void.config.ts`.

**Check before pushing:** `pnpm lint`, `pnpm check` and `pnpm test`.

**House rules:**

- Never show ids or UUIDs in a page: show names, link by id.
- Every page string is a key in `src/messages.ts`, in English and Dutch. The
  test fails while a translation is missing.
- Kumo first: a `@cloudflare/kumo` component, through `src/components/kit.tsx`
  where that has one. Else Tailwind with Kumo's semantic colours
  (`bg-kumo-base`, `text-kumo-subtle`), never raw colours or `dark:`. Icons come
  from `@phosphor-icons/react`.
- Pages change data with `useActions` (`src/actions.ts`): one action after
  another, with the last error to show.
- Teams never give or take access. Every signed-in user sees every project
  (`lib/access.ts`); a page that says otherwise is wrong.
- The Asana token is passed on to Asana and never stored or logged.
- The assistant acts only through `lib/assistant-tools.ts`, as the caller, with
  the functions the pages use. A tool that changes something has `writes`, so
  the app can ask first; one that deletes has `always`. What it asks comes from
  the tool call, never from the model's text. No tool sends anything outside
  the app: it reads text that others wrote. MCP clients get the same tools
  (`lib/mcp.ts`), and there the client asks, from the hints `writes` and `always`
  give. `/mcp` only takes the session Cloudflare Access gives; the app has no
  OAuth server or tokens of its own.
- Every loader, action and route checks the role first
  (`access.requireRole`); the user id comes from it, never from input.
- Scheduled work is a file in `crons/` (`defineScheduled` from `void`)
  with its schedule in `export const cron`.
- Import Drizzle through `void/db` and `void/schema-d1`, not `drizzle-orm`.
- After changing `db/schema.ts`: `pnpm db:generate`, then commit the migration.
- A resource's queries live in `lib/` (see `lib/tasks.ts`), shared by its
  API route and its pages.
