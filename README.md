# projects

Projects, tasks and boards for a small team, with an import from Asana.
A [Void](https://void.cloud) app on Cloudflare Workers, with React pages in
[Kumo](https://kumo-ui.com), Cloudflare's component library.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/board-dark.webp">
  <img alt="A project as a board: three columns with cards that show tags, priority, date and who has the task" src="docs/board-light.webp">
</picture>

## What it does

- **Projects** as a list, a board or a calendar, with the open task beside it.
- **Full kanban**, per project (Edit project): a limit per column, columns that
  finish tasks, swimlanes, and how long a card has been in its column. A limit
  warns; it doesn't stop anyone.
- **Tasks** with subtasks, comments, tags, dates, priority and repeats.
  Finishing a repeating task makes the next one.
- **Files** with a task, up to 100 MB each, in a private R2 bucket: choose, drop
  or paste them.
- **Custom fields**, per project (Custom fields in its menu): text, a number, a
  date, or one or several of its own options. Shown on cards if you like, and an
  option can be filtered on.
- **Templates** (a tab on Projects): save a project as a template, or make one,
  and start projects from it. Its dates move along with the day you pick, and
  the assignees come over if you like. Comments and files don't.
- **Teams** group people and projects, and choose what is in your sidebar.
  They give no access: every signed-in user sees every project.
- **Inbox**: tasks someone gave you, mentions, and comments on tasks you follow.
  You follow a task you made, got, wrote on or were mentioned in, until you stop.
- **Mentions**: type @ in a comment or a description.
- **Mail** about what is still unread after a few minutes, in one mail. In your
  inbox you choose what you get: everything, only mentions and tasks, or nothing.
  What the assistant does is never mailed.
- **Assistant**: finds, plans and changes tasks in a conversation, with the
  rights of whoever asks. It asks before it deletes anything or changes more
  than five tasks for one question. It also starts projects from templates.
- **MCP**: your own Claude Code or another MCP client can do the same, as you
  ([below](#mcp)).
- **Import from Asana** with a personal access token or a CSV export. The token
  goes to Asana only and is never stored. Importing again adds what is new and
  leaves the rest. Files are copied after the tasks; one that can't be stays a
  link to Asana.

## Screenshots

All data in them is made up.

**A task opens beside the list**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/task-dark.webp">
  <img alt="A project as a list, with one task open beside it" src="docs/task-light.webp">
</picture>

**The same tasks on a calendar**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/calendar-dark.webp">
  <img alt="A project as a calendar, with tasks on their due dates" src="docs/calendar-light.webp">
</picture>

## Run it

```bash
echo "BETTER_AUTH_SECRET=$(openssl rand -base64 32)" > .env
pnpm install
pnpm db:migrate
pnpm dev
```

The first to sign up is the owner; after that owners and admins add people.
Mail stays on your machine: `pnpm dev` writes each one to a file and prints its
path. The mail job doesn't run by itself locally; `pnpm dev` prints the `curl`
that runs it.

## The assistant

It uses Claude through Cloudflare AI Gateway on the Worker's `AI` binding, so
there is no API key; the account needs AI Gateway credits (unified billing).
Questions and the tasks it looks up go to Cloudflare and Anthropic; the gateway
doesn't log them. `pnpm dev` has no model, so the page says it isn't connected.
To work on it, set `AI_API_URL` to a local fake that answers like Anthropic's
Messages API.

## MCP

`/mcp` gives MCP clients the assistant's tools, with the rights of whoever
connected. It only works deployed: Cloudflare Access's Managed OAuth signs the
client in and keeps its tokens. The app stores none and has no OAuth server;
Access's own token on each request becomes the Better Auth session, which
carries the role. Locally `/mcp` is a 401.

```bash
claude mcp add -s user --transport http projects https://projects.mikepage.nl/mcp
```

Then `/mcp` in Claude Code to sign in. Here the client asks before a change, not
the app: each tool says whether it reads, changes or deletes. Nothing done this
way is mailed.

## Signing in

Deployed, Cloudflare Access is the sign-in: whoever it lets through gets an
account on their first visit, as a member (the very first one is the owner).
Locally and in most tests it is email and password: `CF_ACCESS_TEAM_DOMAIN` and
`CF_ACCESS_AUD` are unset.

## What's in it

| Path | What |
|---|---|
| `db/schema.ts` | The tables; `pnpm db:generate` writes a migration |
| `lib/access.ts`, `lib/roles.ts` | What owner, admin, member and viewer may do |
| `lib/tasks.ts`, `lib/projects.ts`, `lib/templates.ts`, `lib/teams.ts`, `lib/inbox.ts`, `lib/followers.ts`, `lib/tags.ts` | Queries, for the API and the pages |
| `lib/asana.ts`, `lib/import.ts` | Reading Asana, and saving what it read |
| `lib/assistant.ts`, `lib/assistant-tools.ts`, `lib/model.ts` | The assistant: the conversation, what it can do, and the call to the model |
| `lib/mcp.ts`, `lib/mcp/`, `routes/mcp.ts` | The MCP server, with the assistant's tools |
| `lib/inbox-mail.ts`, `lib/cloudflare-email/`, `crons/` | Mail about unread news, every five minutes, with a log of each send (`sent_mail`), never the text |
| `routes/api/` | The JSON API for projects and tasks |
| `lib/cloudflare-access.ts`, `auth.ts` | Signing in, through Cloudflare Access once deployed |
| `pages/` | React pages, server-rendered, each with its loader and actions in `*.server.ts` |
| `src/components/` | `kit.tsx` has the parts every page uses, `Shell.tsx` the frame, the rest is about tasks |
| `src/messages.ts` | The strings, in English and Dutch |
| `test/` | The API and pages on the built Worker, the import on a local D1 |

## Deploy

`void.config.ts` describes the Worker. The first time, sign in with
`cf auth login --profile personal` and set `BETTER_AUTH_SECRET`,
`CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` (`env.ts`). Put Cloudflare Access in
front of the domain before anyone uses it. Then:

```bash
pnpm run deploy
```
