import { Badge, type BadgeTone } from "./badge";
import type { IconName } from "./icon";

export type StatusName =
  | "scheduled"
  | "completed"
  | "present"
  | "absent"
  | "no-show"
  | "makeup"
  | "paid"
  | "partial"
  | "unpaid"
  | "cancelled"
  | "pending"
  | "approved"
  | "declined"
  | "inactive"
  | "active"
  | "upcoming"
  | "ended";

const STATUS: Record<
  StatusName,
  { tone: BadgeTone; icon: IconName; en: string; vi: string }
> = {
  completed: { tone: "neutral", icon: "check-circle", en: "Completed", vi: "?? ho?n th?nh" },
  scheduled: { tone: "neutral", icon: "clock", en: "Scheduled", vi: "Đã lên lịch" },
  present: { tone: "success", icon: "check-circle", en: "Present", vi: "Có mặt" },
  absent: { tone: "danger", icon: "x-circle", en: "Absent", vi: "Vắng" },
  "no-show": { tone: "warning", icon: "minus", en: "No-show", vi: "Vắng không báo" },
  makeup: { tone: "makeup", icon: "repeat", en: "Make-up", vi: "Học bù" },
  paid: { tone: "success", icon: "check-circle", en: "Paid", vi: "Đã thanh toán" },
  partial: { tone: "warning", icon: "alert", en: "Partly paid", vi: "Thanh toán một phần" },
  unpaid: { tone: "danger", icon: "x-circle", en: "Unpaid", vi: "Chưa thanh toán" },
  cancelled: { tone: "neutral", icon: "x", en: "Cancelled", vi: "Đã hủy" },
  pending: { tone: "warning", icon: "clock", en: "Pending", vi: "Chờ duyệt" },
  approved: { tone: "success", icon: "check-circle", en: "Approved", vi: "Đã duyệt" },
  declined: { tone: "danger", icon: "x-circle", en: "Declined", vi: "Từ chối" },
  inactive: { tone: "neutral", icon: "file", en: "Inactive", vi: "Ngừng học" },
  active: { tone: "success", icon: "check-circle", en: "Active", vi: "Đang học" },
  upcoming: { tone: "accent", icon: "clock", en: "Upcoming", vi: "Sắp học" },
  ended: { tone: "neutral", icon: "x", en: "Ended", vi: "Đã kết thúc" },
};

type StatusBadgeProps = {
  status: StatusName;
  lang?: "en" | "vi";
  className?: string;
};

export function StatusBadge({ status, lang = "en", className }: StatusBadgeProps) {
  const config = STATUS[status];

  return (
    <Badge tone={config.tone} icon={config.icon} className={className}>
      {config[lang]}
    </Badge>
  );
}
