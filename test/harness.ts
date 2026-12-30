// The built Worker (`vite build`) in workerd through Void's createTestApp(),
// which migrates its D1, and helpers to sign up the owner and add users
// through Void's auth.
import { afterAll, beforeAll, expect } from "vitest"
import { createTestApp, type TestApp } from "void/testing"

const origin = "http://localhost:8787"
let app: TestApp
/** More values for this test file's Worker; set them at the file's top level. */
export const vars: Record<string, string> = {}
let n = 0

beforeAll(async () => {
  app = await createTestApp({ root: new URL("..", import.meta.url).pathname, vars })
})
afterAll(() => app?.dispose())

export const d1 = () => app.env["DB"] as D1Database
export const rows = async <T = any>(sql: string, ...values: unknown[]) => (await d1().prepare(sql).bind(...values).all<T>()).results

/** The files in the bucket. */
export const stored = async () => (await (app.env["STORAGE"] as R2Bucket).list()).objects.map((o) => o.key)

export type Res = { status: number; headers: Headers; body: any; text: string }

export const call = async (path: string, init: { method?: string; json?: unknown; body?: string; cookie?: string; headers?: Record<string, string> } = {}): Promise<Res> => {
  // A new client IP per request, so per-IP limits don't add up across tests.
  const headers: Record<string, string> = { origin, "cf-connecting-ip": `203.0.113.${++n % 250}`, ...init.headers }
  if (init.cookie) headers["cookie"] = init.cookie
  if (init.json !== undefined) headers["content-type"] = "application/json"
  if (init.body !== undefined) headers["content-length"] ??= String(new TextEncoder().encode(init.body).length)
  const res = await app.fetch(origin + path, { method: init.method ?? "GET", headers, ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : init.body !== undefined ? { body: init.body } : {}), redirect: "manual" })
  const text = await res.text()
  return { status: res.status, headers: res.headers as unknown as Headers, text, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text }
}

// Later Set-Cookie values replace earlier ones of the same name.
export const mergeCookies = (cookie: string, res: Pick<Res, "headers">) => {
  const jar = new Map(cookie.split("; ").filter(Boolean).map((c) => [c.split("=")[0], c] as const))
  for (const c of res.headers.getSetCookie()) jar.set(c.split("=")[0]!, c.split(";")[0]!)
  return [...jar.values()].join("; ")
}

export const password = "correct horse battery staple"

export const signIn = async (email: string) => {
  const res = await call("/api/auth/sign-in/email", { method: "POST", json: { email, password } })
  expect(res.status).toBe(200)
  return { cookie: mergeCookies("", res), id: res.body.user.id as string }
}

let first: Promise<{ cookie: string; id: string }> | undefined

/** The owner: the first sign-up (lib/users.ts), made once per test file. */
export const owner = () =>
  (first ??= (async () => {
    const res = await call("/api/auth/sign-up/email", { method: "POST", json: { email: "owner@example.com", password, name: "owner" } })
    expect(res.status).toBe(200)
    return { cookie: mergeCookies("", res), id: res.body.user.id as string }
  })())

/** An owner or admin adds a user with a role through the admin plugin; they sign in. */
export const addUser = async (email: string, role: "admin" | "member" | "viewer", by?: { cookie: string }) => {
  const res = await call("/api/auth/admin/create-user", { method: "POST", json: { email, name: email.split("@")[0], role, password }, cookie: (by ?? (await owner())).cookie })
  expect(res.status).toBe(200)
  return signIn(email)
}

/** A new project with its sections. */
export const project = async (by: { cookie: string }, name = "Website") => {
  const res = await call("/api/projects", { method: "POST", json: { name }, cookie: by.cookie })
  expect(res.status).toBe(201)
  return (await call(`/api/projects/${res.body.id}`, { cookie: by.cookie })).body
}

export const task = async (by: { cookie: string }, projectId: string, title: string, more: object = {}) => {
  const res = await call("/api/tasks", { method: "POST", json: { title, projectId, ...more }, cookie: by.cookie })
  expect(res.status).toBe(201)
  return res.body
}

/** A page's visible text: markup, attributes, scripts and styles dropped. */
export const visible = (html: string) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
