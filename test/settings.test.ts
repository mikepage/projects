// Managing users without Cloudflare Access: through the page's actions, with a password.
import { expect, it } from "vitest"
import { addUser, call, owner, password, rows, signIn } from "./harness.ts"

const act = (by: { cookie: string }, action: string, json: unknown) => call(`/settings?${action}`, { method: "POST", json, cookie: by.cookie })

it("lets the owner add, change and remove users, and nobody else", async () => {
  const ann = await owner()
  expect((await act(ann, "add", { name: "Cas", email: "cas@example.com", role: "member" })).status).toBe(303)
  const [cas] = await rows<{ id: string; role: string }>("SELECT id, role FROM user WHERE email = 'cas@example.com'")
  expect(cas!.role).toBe("member")

  expect((await act(ann, "update", { id: cas!.id, name: "Cas B", email: "cas@example.com", role: "viewer", password })).status).toBe(303)
  expect(await signIn("cas@example.com")).toMatchObject({ id: cas!.id })
  expect(await rows("SELECT name, role FROM user WHERE id = ?", cas!.id)).toEqual([{ name: "Cas B", role: "viewer" }])

  const bob = await addUser("bob@example.com", "member")
  expect((await act(bob, "update", { id: bob.id, name: "Bob", email: "bob@example.com", role: "owner" })).status).toBe(403)
  expect((await act(bob, "remove", { id: cas!.id })).status).toBe(403)
  expect((await act(ann, "remove", { id: cas!.id })).status).toBe(303)
  expect(await rows("SELECT id FROM user WHERE id = ?", cas!.id)).toEqual([])
})
