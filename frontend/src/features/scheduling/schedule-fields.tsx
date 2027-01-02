import { Button, Card, Checkbox, DatePicker, FieldRow, RadioGroup, TextField, TimePicker } from "../../components/ui";
import { addDays, parseISO, toISO } from "../../lib/date";
import { DAYS, expandSlots, initialDraft, slotPayload, type SlotDraft, type Draft, type Mode } from "./schedule-model";

type Props = {
  draft: Draft;
  mode: Mode;
  update: <K extends keyof Draft>(key: K, value: Draft[K]) => void;
  min?: string;
  allowRepeat?: boolean;
  showSlotErrors?: boolean;
  individual?: (draft: Draft) => void;
};

export function ScheduleFields({ draft, mode, update, min, allowRepeat = true, individual, showSlotErrors = true }: Props) {
  if (mode === "create" && individual) return <IndividualSlots draft={draft} min={min} publish={individual} showErrors={showSlotErrors} />;
  return <TimeFields draft={draft} mode={mode} min={min} update={update} allowRepeat={allowRepeat} />;
}

function TimeFields({ draft, mode, min, update, allowRepeat = true }: {
  draft: SlotDraft;
  mode: Mode;
  min?: string;
  update: <K extends keyof SlotDraft>(key: K, value: Draft[K]) => void;
  allowRepeat?: boolean;
}) {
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

function IndividualSlots({ draft, min, publish, showErrors }: {
  showErrors: boolean;
  draft: Draft; min?: string; publish: (next: Draft) => void;
}) {
  const { date, start, end, until, repeat, weekdays, ending, count } = draft;
  const slots = [{ date, start, end, until, repeat, weekdays, ending, count }, ...(draft.additionalSlots ?? [])];
  const last = slots[slots.length - 1];
  const preview = expandSlots(slots.map(slotPayload));

  function change([first, ...additionalSlots]: SlotDraft[]) {
    publish({ ...draft, ...first, additionalSlots });
  }

  function edit<K extends keyof SlotDraft>(index: number, key: K, value: Draft[K]) {
    const next = { ...slots[index], [key]: value };
    if (key === "date" && next.date && !next.repeat) {
      const defaults = initialDraft(next.date);
      next.weekdays = defaults.weekdays;
      next.until = defaults.until;
    }
    change(slots.map((slot, i) => i === index ? next : slot));
  }

  function add() {
    const date = toISO(addDays(parseISO(last.date), 1));
    const { weekdays, until, ending, count } = initialDraft(date);
    change([...slots, { date, start: last.start, end: last.end, repeat: false, weekdays, until, ending, count }]);
  }

  return <>
    {slots.map((slot, i) => (
      <Card key={i} padding="md" tone="sunken" className="pw-radios">
        <div className="pw-stat__top">
          <strong>Slot {i + 1}</strong>
          {slots.length > 1 && <Button variant="ghost" icon="trash" size="sm"
            aria-label={"Remove slot " + (i + 1)} onClick={() => change(slots.filter((_, j) => j !== i))}>
            Remove
          </Button>}
        </div>
        <TimeFields mode="create" draft={slot} min={min} update={(key, value) => edit(i, key, value)} />
      </Card>
    ))}
    {showErrors && preview.error && <div role="alert">{preview.error}</div>}
    <div className="pw-stat__top">
      <Button icon="plus" variant="secondary" disabled={!last.date || slots.length >= 104}
        onClick={add}>
        Add another slot
      </Button>
      {!preview.error && <small aria-live="polite">{preview.slots.length} {preview.slots.length === 1 ? "slot" : "slots"} in total</small>}
    </div>
  </>;
}
