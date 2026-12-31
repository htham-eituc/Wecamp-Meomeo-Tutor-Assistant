import { Checkbox, DatePicker, FieldRow, RadioGroup, TextField, TimePicker } from "../../components/ui";
import { DAYS, type Draft, type Mode } from "./schedule-model";

type Props = {
  draft: Draft;
  mode: Mode;
  update: <K extends keyof Draft>(key: K, value: Draft[K]) => void;
  min?: string;
  allowRepeat?: boolean;
};

export function ScheduleFields({ draft, mode, update, min, allowRepeat = true }: Props) {
  return <>
    <DatePicker label={mode === "create" ? "Start date" : "New date"} value={draft.date} min={min} onChange={(value) => update("date", value)} />
    <FieldRow>
    <TimePicker label="Start time" value={draft.start} onChange={(value) => update("start", value)} />
    <TimePicker label="End time" value={draft.end} onChange={(value) => update("end", value)} />
    </FieldRow>
    {mode === "create" && allowRepeat && <>
      <Checkbox label="Repeat weekly" checked={draft.repeat} onChange={(event) => update("repeat", event.target.checked)} />
      {draft.repeat && <>
        <fieldset className="pw-fieldset"><legend className="pw-visually-hidden">Repeat on</legend>
          <div className="pw-radios">
          <span className="pw-label" aria-hidden="true">Repeat on</span>
          <div className="pw-radios pw-radios--inline">{DAYS.map((day, index) => <Checkbox key={day} label={day}
            checked={draft.weekdays.includes(index)} onChange={(event) => update("weekdays", event.target.checked
              ? [...draft.weekdays, index] : draft.weekdays.filter((value) => value !== index))} />)}</div>
          </div>
        </fieldset>
        <FieldRow className="pw-field-row--compact-end">
        <RadioGroup legend="Series ends" value={draft.ending} onChange={(value) => update("ending", value)}
          options={[{ value: "count", label: "After a number of lessons" }, { value: "date", label: "On a date" }]} />
        {draft.ending === "count" ? <TextField label="Number of lessons" type="number" min={1} max={104} value={draft.count}
          onChange={(event) => update("count", Number(event.target.value))} />
          : <DatePicker label="End date" min={draft.date} value={draft.until} onChange={(value) => update("until", value)} />}
        </FieldRow>
      </>}
    </>}
  </>;
}
