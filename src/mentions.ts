// "@Ann Owner" in a text mentions Ann. Mentions are plain text: the names of
// the app's users decide what is one, on the server and on the page alike.
export interface TextPart<P> {
  text: string
  /** Who it mentions; two people with one name are both meant. */
  people: P[]
}

const WORD = /[\p{L}\p{N}_]/u

/** The text in parts. The longest name wins; "a@bob.nl" and "@Annette" don't mention Bob or Ann. */
export const mentionParts = <P extends { name: string }>(text: string, people: readonly P[]): TextPart<P>[] => {
  const names = people.filter((p) => p.name.trim()).map((p) => ({ p, name: p.name.trim().toLowerCase() }))
  const parts: TextPart<P>[] = []
  let from = 0
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    if (at > 0 && WORD.test(text[at - 1]!)) continue
    const found = names.filter(({ name }) => {
      const end = at + 1 + name.length
      return text.slice(at + 1, end).toLowerCase() === name && !WORD.test(text[end] ?? "")
    })
    if (!found.length) continue
    const length = Math.max(...found.map((f) => f.name.length))
    if (at > from) parts.push({ text: text.slice(from, at), people: [] })
    from = at + 1 + length
    parts.push({ text: text.slice(at, from), people: found.filter((f) => f.name.length === length).map((f) => f.p) })
    at = from - 1
  }
  if (from < text.length) parts.push({ text: text.slice(from), people: [] })
  return parts
}

export const mentioned = <P extends { id: string; name: string }>(text: string, people: readonly P[]) => [...new Set(mentionParts(text, people).flatMap((part) => part.people.map((p) => p.id)))]

/** What is being typed after an @ just before the caret, and where that @ is. */
export const mentionAt = (text: string, caret: number) => {
  const typed = /(?<![\p{L}\p{N}_])@([^\n@]{0,60})$/u.exec(text.slice(0, caret))
  return typed ? { at: typed.index, query: typed[1]! } : null
}

/** People whose name, or a word of it, starts with what was typed. */
export const suggest = <P extends { name: string }>(people: readonly P[], query: string, max = 6) => {
  const q = query.toLowerCase()
  if (q.startsWith(" ")) return []
  return people.filter(({ name }) => name.toLowerCase().startsWith(q) || name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q))).slice(0, max)
}
