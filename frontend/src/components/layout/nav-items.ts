import type { IconName } from "../ui/icon";

export type NavItem = {
  label: string;
  to: string;
  icon: IconName;
};

export const tutorNavItems: NavItem[] = [
  { label: "Dashboard", to: "/tutor/dashboard", icon: "home" },
  { label: "Classes", to: "/tutor/classes", icon: "book" },
  { label: "Students", to: "/tutor/students", icon: "users" },
  { label: "Calendar", to: "/tutor/calendar", icon: "calendar" },
  { label: "Attendance", to: "/tutor/attendance", icon: "check-circle" },
  { label: "Tuition & Payments", to: "/tutor/tuition", icon: "wallet" },
  { label: "Messages", to: "/tutor/messages", icon: "message" },
];

export const studentNavItems: NavItem[] = [
  { label: "Classes", to: "/student/classes", icon: "book" },
  { label: "Schedule", to: "/student/schedule", icon: "calendar" },
  { label: "My Tuition", to: "/student/balance", icon: "wallet" },
  { label: "Messages", to: "/student/messages", icon: "message" },
];
