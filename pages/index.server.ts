import { defineHandler } from "void"

// The middleware sends anonymous visitors to /sign-in; members start at their tasks.
export const loader = defineHandler((c) => c.redirect("/tasks"))
