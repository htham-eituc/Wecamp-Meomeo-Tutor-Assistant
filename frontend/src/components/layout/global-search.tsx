import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { authedRequest } from "../../services/authed";
import { localParts } from "../../services/scheduling-service";
import { Button, Dialog, Select, TextField } from "../ui";

type Results = {
  students: { id: string; fullName: string; status: string }[];
  classes: { id: string; name: string; subject: string | null; status: string }[];
  sessions: { id: string; className: string; startsAt: string; topic: string | null }[];
  notes: { sessionId: string; studentId: string; fullName: string; startsAt: string; notes: string }[];
};

function ResultsList({ query, group, close }: { query: string; group: string; close: () => void }) {
  const [results, setResults] = useState<Results>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void authedRequest<Results>("/api/search?" + new URLSearchParams({ q: query }), { signal: controller.signal })
        .then(setResults)
        .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);

  if (failed) return <p role="alert">Could not search. Please try again.</p>;
  if (!results) return <p role="status">Searching...</p>;
  const students = !group || group === "students" ? results.students : [];
  const classes = !group || group === "classes" ? results.classes : [];
  const sessions = !group || group === "sessions" ? results.sessions : [];
  const notes = !group || group === "notes" ? results.notes : [];
  if (!students.length && !classes.length && !sessions.length && !notes.length) return <p role="status">No matches found.</p>;

  function lessonLink(id: string, startsAt: string, label: string) {
    const { date, time } = localParts(startsAt);
    return <Link to={"/tutor/calendar?calendarDate=" + date} state={{ lessonId: id }} onClick={close}>
      {label}<small>{date} at {time}</small>
    </Link>;
  }

  return <div className="search-results">
    {students.length > 0 && <section>
      <h3>Students</h3>
      {students.map(s => <Link key={s.id} to="/tutor/students" state={{ studentId: s.id }} onClick={close}>
        {s.fullName}{s.status === "ARCHIVED" && <small>Archived</small>}
      </Link>)}
    </section>}
    {classes.length > 0 && <section>
      <h3>Classes</h3>
      {classes.map(c => <Link key={c.id} to="/tutor/classes" state={{ classId: c.id }} onClick={close}>
        {c.name}<small>{[c.subject, c.status].filter(Boolean).join(" - ")}</small>
      </Link>)}
    </section>}
    {sessions.length > 0 && <section>
      <h3>Lessons</h3>
      {sessions.map(s => <div key={s.id}>{lessonLink(s.id, s.startsAt, [s.className, s.topic].filter(Boolean).join(" - "))}</div>)}
    </section>}
    {notes.length > 0 && <section>
      <h3>Notes</h3>
      {notes.map(n => <div key={n.sessionId + n.studentId}>{lessonLink(n.sessionId, n.startsAt, n.fullName + " - " + n.notes)}</div>)}
    </section>}
  </div>;
}

export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [group, setGroup] = useState("");
  const query = value.trim();
  function close() { setOpen(false); setValue(""); setGroup(""); }
  useEffect(() => {
    if (open) document.querySelector<HTMLInputElement>(".global-search input")?.focus();
  }, [open]);
  return <>
    <Button variant="ghost" iconOnly icon="search" aria-label="Global search" onClick={() => setOpen(true)} />
    <Dialog open={open} title="Search" onClose={close} className="global-search">
      <div className="global-search__controls">
        <TextField label="Students, classes, lessons and notes" type="search" icon="search" maxLength={120}
          value={value} onChange={event => setValue(event.target.value)} placeholder="Search by name, phone, topic or note" />
        <Select label="Filter by record type" value={group} onChange={e => setGroup(e.target.value)} options={[
          { value: "", label: "All records" },
          { value: "students", label: "Students" },
          { value: "classes", label: "Classes" },
          { value: "sessions", label: "Lessons" },
          { value: "notes", label: "Notes" },
        ]} />
      </div>
      {query && <ResultsList key={query} group={group} query={query} close={close} />}
    </Dialog>
  </>;
}
