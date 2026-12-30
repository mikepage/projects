// A project's fields, for the new and edit dialogs.
import { Checkbox, Input, InputArea, cn } from "@cloudflare/kumo"
import { COLORS, SWIMLANES, type Color, type Swimlanes } from "../../lib/values.ts"
import { useI18n } from "../i18n.ts"
import { Choice } from "./kit.tsx"
import { Dot } from "./parts.tsx"

export interface ProjectData {
  name: string
  description: string
  color: Color
  teamId: string | null
  kanban: boolean
  swimlanes: Swimlanes
}

export default function ProjectFields({ data, errors, teams, onChange }: { data: ProjectData; errors: Partial<Record<string, string>>; teams: { id: string; name: string }[]; onChange: (change: Partial<ProjectData>) => void }) {
  const { t } = useI18n()
  return (
    <>
      <Input label={t("project.name")} required maxLength={200} error={errors["name"]} value={data.name} onChange={(e) => onChange({ name: e.target.value })} />
      <InputArea label={t("project.description")} rows={3} error={errors["description"]} value={data.description} onChange={(e) => onChange({ description: e.target.value })} />
      {teams.length > 0 && <Choice showLabel label={t("project.team")} empty={t("project.noTeam")} options={teams.map((x) => ({ value: x.id, label: x.name }))} value={data.teamId} onChange={(id) => onChange({ teamId: id || null })} />}
      <fieldset className="flex flex-wrap gap-1.5">
        <legend className="mb-1.5 font-medium">{t("project.color")}</legend>
        {COLORS.map((c) => (
          <label key={c} title={t(`color.${c}`)} className={cn("grid size-8 cursor-pointer place-items-center rounded-md has-focus-visible:ring-2 has-focus-visible:ring-kumo-focus", data.color === c ? "bg-kumo-tint ring ring-kumo-line" : "hover:bg-kumo-tint")}>
            <input type="radio" name="color" className="sr-only" value={c} checked={data.color === c} onChange={() => onChange({ color: c })} />
            <Dot color={c} large />
            <span className="sr-only">{t(`color.${c}`)}</span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1">
        <Checkbox label={t("project.kanban")} checked={data.kanban} onCheckedChange={(kanban) => onChange({ kanban })} />
        <p className="pl-6 text-sm text-kumo-subtle">{t("project.kanbanHint")}</p>
      </div>
      {data.kanban && <Choice showLabel label={t("project.swimlanes")} options={SWIMLANES.map((s) => ({ value: s, label: t(`swimlanes.${s}`) }))} value={data.swimlanes} onChange={(s) => onChange({ swimlanes: s as Swimlanes })} />}
    </>
  )
}
