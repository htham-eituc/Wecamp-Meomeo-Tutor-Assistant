import { cx } from "../../lib/cx";

type Shape = [string, Record<string, string | number>];

const ICONS = {
  "chevrons-left": [["path", { d: "m11 6-6 6 6 6m8-12-6 6 6 6" }]],
  "sidebar-hide": [["rect", { x: 3, y: 3, width: 18, height: 18, rx: 4 }], ["path", { d: "M10 3v18M6.5 7h.5M6.5 11h.5M6.5 15h.5m9-6-3 3 3 3" }]],
  "sidebar-show": [["rect", { x: 3, y: 3, width: 18, height: 18, rx: 4 }], ["path", { d: "M10 3v18M6.5 7h.5M6.5 11h.5M6.5 15h.5m6-6 3 3-3 3" }]],
  eye: [["path", { d: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" }], ["circle", { cx: 12, cy: 12, r: 3 }]],
  "eye-off": [["path", { d: "m3 3 18 18M10.5 5.1 12 5c6.5 0 10 7 10 7a19 19 0 0 1-3 4M6.3 6.3C3.5 8.5 2 12 2 12s3.5 7 10 7c2.2 0 4.1-.8 5.7-1.8M10 10a3 3 0 0 0 4 4" }]],
  home: [["rect", { x: 3.5, y: 3.5, width: 7, height: 7, rx: 2 }], ["rect", { x: 13.5, y: 3.5, width: 7, height: 7, rx: 2 }], ["rect", { x: 3.5, y: 13.5, width: 7, height: 7, rx: 2 }], ["rect", { x: 13.5, y: 13.5, width: 7, height: 7, rx: 2 }]],
  calendar: [["rect", { x: 3.5, y: 5, width: 17, height: 15.5, rx: 3 }], ["path", { d: "M3.5 10h17M8 3v4M16 3v4" }]],
  users: [["circle", { cx: 9, cy: 8.5, r: 3 }], ["path", { d: "M3.5 19c.6-3 3-4.5 5.5-4.5s4.9 1.5 5.5 4.5" }], ["circle", { cx: 17, cy: 9.5, r: 2.3 }], ["path", { d: "M16.5 14.6c2.2.2 3.6 1.6 4 4" }]],
  wallet: [["rect", { x: 3.5, y: 6, width: 17, height: 13, rx: 3 }], ["path", { d: "M3.5 10h17" }], ["circle", { cx: 16.5, cy: 14.5, r: 1 }]],
  book: [["path", { d: "M6 4h11a2 2 0 0 1 2 2v14H8a2 2 0 0 1-2-2z" }], ["path", { d: "M6 18a2 2 0 0 1 2-2h11" }]],
  chart: [["path", { d: "M5 20V11M12 20V4M19 20v-6" }]],
  search: [["circle", { cx: 11, cy: 11, r: 6.5 }], ["path", { d: "M16 16l4.5 4.5" }]],
  plus: [["path", { d: "M12 5v14M5 12h14" }]],
  check: [["path", { d: "M5 12.5l4.5 4.5L19 7.5" }]],
  x: [["path", { d: "M6 6l12 12M18 6L6 18" }]],
  "arrow-up-right": [["path", { d: "M7 17L17 7M8 7h9v9" }]],
  clock: [["circle", { cx: 12, cy: 12, r: 8.5 }], ["path", { d: "M12 7.5V12l3 2" }]],
  repeat: [["path", { d: "M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4" }]],
  file: [["path", { d: "M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" }], ["path", { d: "M14 3v5h5" }]],
  bell: [["path", { d: "M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z" }], ["path", { d: "M10 20.5a2 2 0 0 0 4 0" }]],
  "chevron-right": [["path", { d: "M9 6l6 6-6 6" }]],
  "chevron-down": [["path", { d: "M6 9l6 6 6-6" }]],
  alert: [["circle", { cx: 12, cy: 12, r: 8.5 }], ["path", { d: "M12 7.5v5.5M12 16.5v.01" }]],
  "check-circle": [["circle", { cx: 12, cy: 12, r: 8.5 }], ["path", { d: "M8.5 12.3l2.5 2.5 4.5-5" }]],
  "x-circle": [["circle", { cx: 12, cy: 12, r: 8.5 }], ["path", { d: "M9.5 9.5l5 5M14.5 9.5l-5 5" }]],
  more: [["circle", { cx: 6, cy: 12, r: 1 }], ["circle", { cx: 12, cy: 12, r: 1 }], ["circle", { cx: 18, cy: 12, r: 1 }]],
  "chevron-left": [["path", { d: "M15 6l-6 6 6 6" }]],
  "chevron-up": [["path", { d: "M6 15l6-6 6 6" }]],
  info: [["circle", { cx: 12, cy: 12, r: 8.5 }], ["path", { d: "M12 11v5.5M12 7.5v.01" }]],
  minus: [["path", { d: "M6 12h12" }]],
  trash: [["path", { d: "M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5" }]],
  edit: [["path", { d: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4" }]],
  upload: [["path", { d: "M12 16V4M7 9l5-5 5 5M4.5 19.5h15" }]],
  download: [["path", { d: "M12 4v12M7 11l5 5 5-5M4.5 19.5h15" }]],
  copy: [["rect", { x: 9, y: 9, width: 11, height: 11, rx: 2 }], ["path", { d: "M5 15V6a2 2 0 0 1 2-2h8" }]],
  link: [["path", { d: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" }]],
  filter: [["path", { d: "M4 6h16M7 12h10M10 18h4" }]],
  menu: [["path", { d: "M4 7h16M4 12h16M4 17h16" }]],
  sun: [["circle", { cx: 12, cy: 12, r: 4 }], ["path", { d: "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" }]],
  moon: [["path", { d: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" }]],
  settings: [["path", { d: "M9.5 2.5h5l.6 2.2a8 8 0 0 1 1.6.7l2.1-.7 2.5 4.3-1.5 1.8a8 8 0 0 1 0 2l1.5 1.8-2.5 4.3-2.1-.7a8 8 0 0 1-1.6.7l-.6 2.2h-5l-.6-2.2a8 8 0 0 1-1.6-.7l-2.1.7-2.5-4.3 1.5-1.8a8 8 0 0 1 0-2L2.7 9l2.5-4.3 2.1.7a8 8 0 0 1 1.6-.7z" }], ["circle", { cx: 12, cy: 12, r: 3 }]],
  message: [["path", { d: "M4.5 5h15a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H10l-4.5 3.5v-3.5h-1a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" }]],
  archive: [["rect", { x: 3.5, y: 3, width: 17, height: 5, rx: 1 }], ["path", { d: "M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8M10 12h4" }]],
} satisfies Record<string, Shape[]>;

export type IconName = keyof typeof ICONS;

type IconProps = {
  name: IconName;
  size?: number;
  className?: string;
};

export function Icon({ name, size = 20, className }: IconProps) {
  const shapes: Shape[] = ICONS[name];

  return (
    <svg
      className={cx("pw-icon", className)}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {shapes.map(([tag, attrs], index) => {
        const Tag = tag as "path";
        return <Tag key={index} {...attrs} />;
      })}
    </svg>
  );
}
