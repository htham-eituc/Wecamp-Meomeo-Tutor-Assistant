import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import logoUrl from "../../assets/meodesk-logo-round-yellow.svg";
import { cx } from "../../lib/cx";
import { formatVND } from "../../lib/format";
import { BrandName } from "../layout/brand-name";
import { studentNavItems, tutorNavItems } from "../layout/nav-items";
import { Avatar } from "../ui/avatar";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { SessionBlock } from "../ui/session-block";
import { StatusBadge } from "../ui/status-badge";
import { Toast } from "../ui/toast";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Plays a short script: returns how many of the `times` (ms after mount) have passed.
 * Each screen is mounted with a fresh key, so the script restarts whenever the step changes.
 */
function usePhase(times: number[]) {
  const [phase, setPhase] = useState(() => (reducedMotion() ? times.length : 0));
  useEffect(() => {
    if (reducedMotion()) return;
    const timers = times.map((time, index) => window.setTimeout(() => setPhase(index + 1), time));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
    // The scripts are constants, so they never change between renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return phase;
}

/* Timing of one click: the cursor travels, presses, releases, then the screen reacts. */
const START = 700;
const MOVE = 900; // a little longer than the cursor's 0.8s transition, so it has arrived
const PRESS = 220;
const PAUSE = 500;

type Click = { target: string; /** Extra time to look at the result before the next move. */ wait?: number };
type DemoEvent = { at: number; type: "move" | "press" | "release"; target: string };

/**
 * Runs a list of clicks. `clicks` counts the clicks that have finished, so a screen changes only
 * after the cursor has reached its target and let go of it.
 */
function useClicks(script: Click[]) {
  const events = useMemo(() => {
    const list: DemoEvent[] = [];
    let at = START;
    for (const { target, wait = 0 } of script) {
      list.push({ at, type: "move", target });
      list.push({ at: at + MOVE, type: "press", target });
      list.push({ at: at + MOVE + PRESS, type: "release", target });
      at += MOVE + PRESS + PAUSE + wait;
    }
    return list;
    // The scripts are constants.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const phase = usePhase(events.map((event) => event.at));
  const fired = events.slice(0, phase);
  const last = fired[fired.length - 1];
  const target = [...fired].reverse().find((event) => event.type === "move")?.target ?? null;
  const pressed = last?.type === "press";
  return {
    clicks: fired.filter((event) => event.type === "release").length,
    target,
    pressed,
    /** True while the cursor is holding this target down. */
    pressing: (id: string) => pressed && target === id,
    hidden: reducedMotion(),
  };
}

/**
 * A fake pointer. It finds its target by `data-demo` inside the stage and points at its centre,
 * so it always lands on the button it clicks, whatever the screen size.
 */
function Cursor({ target, pressed, hidden }: { target: string | null; pressed: boolean; hidden?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const stage = ref.current?.parentElement;
    if (!stage) return;
    const place = () => {
      const box = stage.getBoundingClientRect();
      const node = target ? stage.querySelector(`[data-demo="${target}"]`) : null;
      if (!node) {
        setPos({ x: box.width * 0.72, y: box.height * 0.92 });
        return;
      }
      const rect = node.getBoundingClientRect();
      setPos({ x: rect.left - box.left + rect.width / 2, y: rect.top - box.top + rect.height / 2 });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [target]);

  if (hidden) return null;
  return (
    <span
      ref={ref}
      className={cx("demo-cursor", pressed && "is-pressed")}
      style={pos ? { left: pos.x, top: pos.y } : { visibility: "hidden" }}
      aria-hidden="true"
    >
      <svg width="22" height="22" viewBox="0 0 24 24">
        <path d="M5 3l14 8-6 1.6L10.5 19z" fill="var(--ink)" stroke="var(--paper)" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/* The demo window copies the real tutor shell: the same nav items, header actions and page titles. */

const DEMO_TUTOR = "Thu Van"; // made-up sample name
const DEMO_STUDENT = "Minh Anh";

type WindowProps = {
  role?: "tutor" | "student";
  /** Label of the active nav item; it is also the page title, as in the app. */
  page: string;
  action?: ReactNode;
  children: ReactNode;
};

function AppWindow({ role = "tutor", page, action, children }: WindowProps) {
  const items = role === "tutor" ? tutorNavItems : studentNavItems;
  const current = items.find((item) => item.label === page) ?? items[0];
  return (
    <div className={cx("demo-window", `demo-window--${role}`)}>
      <div className="demo-window__bar">
        <span /> <span /> <span />
        <p>{current.to}</p>
      </div>
      <div className="demo-window__body">
        <div className="pw-nav demo-window__side">
          <div className="pw-nav__brand demo-window__brand">
            <img src={logoUrl} alt="" width={28} height={28} />
            <BrandName className="demo-window__brandname" />
          </div>
          <ul className="pw-nav__list">
            {items.map((item) => (
              <li key={item.to}>
                <span className={cx("pw-nav__item", item === current && "is-active")}>
                  <Icon name={item.icon} size={18} />
                  <span className="pw-nav__label">{item.label}</span>
                </span>
              </li>
            ))}
          </ul>
          {role === "tutor" && (
            <div className="pw-nav__footer">
              <span className="pw-nav__item">
                <Icon name="settings" size={18} />
                <span className="pw-nav__label">Settings</span>
              </span>
            </div>
          )}
        </div>
        <div className="demo-window__main">
          <div className="demo-window__top">
            <span className="demo-window__actions">
              <Icon name="moon" size={18} />
              <Avatar name={role === "tutor" ? DEMO_TUTOR : DEMO_STUDENT} size="sm" />
              <span className="demo-window__signout">Sign out</span>
            </span>
          </div>
          <div className="demo-window__content">
            <div className="page-header demo-window__head">
              <div className="page-header__text">
                <p className="title">{current.label}</p>
              </div>
              {action && <div className="page-header__actions">{action}</div>}
            </div>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

function DemoToast({ show, title, children }: { show: boolean; title: string; children?: string }) {
  if (!show) return null;
  return (
    <div className="demo-toast">
      <Toast tone="success" title={title}>
        {children}
      </Toast>
    </div>
  );
}

/* 1. Add a session, the Calendar flow: Schedule lessons → Preview & check conflicts → Confirm. */

const WEEK = [
  { day: "Mon 15", items: [{ student: "Linh", time: "16:00", subject: "English 7" }] },
  { day: "Tue 16", items: [{ student: "Gia Huy", time: "17:00", subject: "IELTS" }] },
  { day: "Wed 17", items: [{ student: "Bảo Ngọc", time: "18:00", subject: "Math 9" }] },
  { day: "Thu 18", items: [] },
];

const SCHEDULE_SCRIPT: Click[] = [{ target: "add", wait: 400 }, { target: "preview", wait: 400 }, { target: "confirm" }];

export function ScheduleScreen() {
  const run = useClicks(SCHEDULE_SCRIPT);
  const formOpen = run.clicks === 1 || run.clicks === 2;
  const reviewing = run.clicks === 2;
  const added = run.clicks >= 3;
  const press = (id: string) => cx(run.pressing(id) && "is-demo-pressed");
  return (
    <>
      <AppWindow
        page="Calendar"
        action={
          <Button size="sm" icon="plus" data-demo="add" className={press("add")} tabIndex={-1}>
            Schedule lessons
          </Button>
        }
      >
        <div className="demo-week">
          {WEEK.map((column) => (
            <div key={column.day} className="demo-week__col">
              <p className="demo-week__day">{column.day}</p>
              {column.day === "Wed 17" && added && (
                <SessionBlock compact className="demo-pop" student="Minh Anh" time="16:00" subject="Math 9" tabIndex={-1} />
              )}
              {column.items.map((item) => (
                <SessionBlock key={item.student} compact student={item.student} time={item.time} subject={item.subject} tabIndex={-1} />
              ))}
            </div>
          ))}
        </div>
        {formOpen && (
          <div className="demo-form demo-pop">
            <p className="demo-form__title">Schedule lessons</p>
            {reviewing ? (
              <p className="demo-form__ok demo-pop">
                <Icon name="check-circle" size={18} />
                No schedule conflicts · 1 lesson ready to confirm.
              </p>
            ) : (
              <dl className="demo-form__rows">
                <div>
                  <dt>Class</dt>
                  <dd>
                    Math 9 · <Avatar name="Minh Anh" size="sm" /> Minh Anh
                  </dd>
                </div>
                <div>
                  <dt>Start date</dt>
                  <dd className="pw-num">Wed 17/12</dd>
                </div>
                <div>
                  <dt>Time</dt>
                  <dd className="pw-num">16:00 – 17:00</dd>
                </div>
              </dl>
            )}
            <div className="demo-form__actions">
              <Button size="sm" variant="secondary" tabIndex={-1}>
                {reviewing ? "Back to edit" : "Discard"}
              </Button>
              {reviewing ? (
                <Button size="sm" data-demo="confirm" className={press("confirm")} tabIndex={-1}>
                  Confirm 1 lesson
                </Button>
              ) : (
                <Button size="sm" data-demo="preview" className={press("preview")} tabIndex={-1}>
                  Preview & check conflicts
                </Button>
              )}
            </div>
          </div>
        )}
      </AppWindow>
      <Cursor target={run.target} pressed={run.pressed} hidden={run.hidden} />
      <DemoToast show={added} title="1 lesson(s) scheduled." />
    </>
  );
}

/* 2. Take attendance: one tap per student, then Save. */

const ROSTER = [
  { name: "Minh Anh", mark: "present" },
  { name: "Bảo Ngọc", mark: "present" },
  { name: "Gia Huy", mark: "absent" },
] as const;

const ATTENDANCE_SCRIPT: Click[] = [
  { target: "row-0-present" },
  { target: "row-1-present" },
  { target: "row-2-absent" },
  { target: "save" },
];

export function AttendanceScreen() {
  const run = useClicks(ATTENDANCE_SCRIPT);
  const marked = Math.min(run.clicks, ROSTER.length);
  const saved = run.clicks > ROSTER.length;
  const present = ROSTER.slice(0, marked).filter((row) => row.mark === "present").length;
  return (
    <>
      <AppWindow
        page="Attendance"
        action={
          <Button
            size="sm"
            icon="check"
            data-demo="save"
            disabled={saved}
            className={cx(run.pressing("save") && "is-demo-pressed")}
            tabIndex={-1}
          >
            {saved ? "Saved" : "Save"}
          </Button>
        }
      >
        <p className="demo-lesson">
          Math 9 <span className="pw-num">· Today, 16:00 – 17:00</span>
        </p>
        <ul className="demo-roster">
          {ROSTER.map((row, index) => {
            const done = index < marked;
            const status = done ? row.mark : "scheduled";
            return (
              <li key={row.name} className="demo-roster__row">
                <Avatar name={row.name} size="sm" />
                <span className="demo-roster__name">{row.name}</span>
                <StatusBadge key={status} status={status} className={done ? "demo-pop" : undefined} />
                <span className="demo-roster__buttons">
                  {(["present", "absent"] as const).map((mark) => {
                    const id = `row-${index}-${mark}`;
                    return (
                      <Button
                        key={mark}
                        size="sm"
                        variant={done && row.mark === mark ? "primary" : "secondary"}
                        data-demo={id}
                        className={cx(run.pressing(id) && "is-demo-pressed")}
                        tabIndex={-1}
                      >
                        {mark === "present" ? "Present" : "Absent"}
                      </Button>
                    );
                  })}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="demo-summary pw-num">
          {present} present · {marked - present} absent · {ROSTER.length - marked} to mark
        </p>
      </AppWindow>
      <Cursor target={run.target} pressed={run.pressed} hidden={run.hidden} />
      <DemoToast show={saved} title="Attendance saved">
        Math 9, 2 present, 1 absent
      </DemoToast>
    </>
  );
}

/* 3. Track the fee: Mark as paid → the balance clears. */

const FEES_SCRIPT: Click[] = [{ target: "pay" }];

export function FeesScreen() {
  const run = useClicks(FEES_SCRIPT);
  const paid = run.clicks >= 1;
  return (
    <>
      <AppWindow page="Tuition & Payments">
        <div className="demo-fee">
          <div className="demo-fee__who">
            <Avatar name="Minh Anh" size="sm" />
            <span>Minh Anh · December</span>
            <StatusBadge key={paid ? "paid" : "unpaid"} status={paid ? "paid" : "unpaid"} className={paid ? "demo-pop" : undefined} />
          </div>
          <dl className="demo-fee__rows pw-num">
            <div>
              <dt>Math 9, 8 sessions × {formatVND(300000)}</dt>
              <dd>{formatVND(2400000)}</dd>
            </div>
            <div>
              <dt>Make-up lesson</dt>
              <dd>{formatVND(0)}</dd>
            </div>
            <div className="demo-fee__total">
              <dt>Balance due</dt>
              <dd className={cx(paid && "is-zero")}>{formatVND(paid ? 0 : 2400000)}</dd>
            </div>
          </dl>
          <Button
            size="sm"
            icon="check"
            data-demo="pay"
            disabled={paid}
            className={cx(run.pressing("pay") && "is-demo-pressed")}
            tabIndex={-1}
          >
            {paid ? "Paid" : "Mark as paid"}
          </Button>
        </div>
      </AppWindow>
      <Cursor target={run.target} pressed={run.pressed} hidden={run.hidden} />
      <DemoToast show={paid} title="Marked as paid">
        Minh Anh, December
      </DemoToast>
    </>
  );
}

/* 4. The student's own view. Nobody clicks here: the new lesson simply shows up. */

export function StudentScreen() {
  const phase = usePhase([700, 1500]);
  return (
    <>
      <AppWindow role="student" page="Schedule">
        <div className="demo-student">
          <div className={cx("demo-next", phase >= 1 && "demo-pop")}>
            <p className="demo-next__label">Next lesson</p>
            <p className="demo-next__title">Math 9</p>
            <p className="demo-next__time pw-num">
              <Icon name="clock" size={16} /> Wed 17/12, 16:00 – 17:00
            </p>
          </div>
          <ul className="demo-student__list pw-num">
            <li><span>Fri 19/12</span><span>16:00 – 17:00</span><StatusBadge status="scheduled" /></li>
            <li><span>Mon 15/12</span><span>16:00 – 17:00</span><StatusBadge status="present" /></li>
          </ul>
        </div>
      </AppWindow>
      <DemoToast show={phase >= 2} title="New lesson added">
        Math 9, Wed 17/12 at 16:00
      </DemoToast>
    </>
  );
}
