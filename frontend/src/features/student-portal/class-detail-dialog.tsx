import { useState, type SyntheticEvent } from "react";

import defaultCover from "../../assets/class-cover-default.webp";
import { Badge, Banner, Button, Dialog } from "../../components/ui";
import { TutorProfileButton } from '../profile/tutor-profile-button';
import { ClassChatLink } from "../messaging/class-chat-link";
import { formatDMY, parseISO } from "../../lib/date";
import { formatVND } from "../../lib/format";
import { CLASS_TYPE_LABELS, TUITION_POLICY_LABELS } from "../../services/class-service";
import { getImageSources } from "../../services/storage-service";
import {
  enrollmentStatusOf,
  type StudentClassItem,
} from "./student-portal-service";

type ClassDetailDialogProps = {
  item: StudentClassItem;
  onEnroll: (classId: string) => Promise<void>;
  onOpenClass: () => void;
  onClose: () => void;
};

function handleCoverError(event: SyntheticEvent<HTMLImageElement>) {
  if (event.currentTarget.dataset.fallbackApplied) return;
  event.currentTarget.dataset.fallbackApplied = "true";
  event.currentTarget.removeAttribute("srcset");
  event.currentTarget.src = defaultCover;
}

export function ClassDetailDialog({
  item,
  onEnroll,
  onOpenClass,
  onClose,
}: ClassDetailDialogProps) {
  const [enrolling, setEnrolling] = useState(false);
  const [error, setError] = useState("");

  const enrollmentStatus = enrollmentStatusOf(item.enrollment);
  const isPrivate = item.classType === "FIXED_PRIVATE" || item.classType === "FLEXIBLE_PRIVATE";
  const capacityLabel = item.capacity != null ? String(item.capacity) : isPrivate ? "1" : "∞";
  const isFull = item.capacity != null && item.enrollmentCount >= item.capacity;
  const canEnroll = !item.enrollment && item.selfEnrollmentEnabled && !isFull;

  async function handleEnrollClick() {
    if (!canEnroll || enrolling) return;
    setEnrolling(true);
    setError("");
    try {
      await onEnroll(item.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not enroll in this class.");
    } finally {
      setEnrolling(false);
    }
  }

  return (
    <Dialog
      open
      size="md"
      title={item.name}
      description={CLASS_TYPE_LABELS[item.classType]}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {item.enrollment && <ClassChatLink classId={item.id} />}
          {item.enrollment ? (
            <Button icon="arrow-up-right" onClick={onOpenClass}>
              Open class
            </Button>
          ) : (
            <Button
              loading={enrolling}
              disabled={!canEnroll}
              onClick={handleEnrollClick}
            >
              {isFull ? "Class full" : "Enroll"}
            </Button>
          )}
        </>
      }
    >
      <div className="student-detail">
        <div className="student-detail__cover">
          <img
            {...(item.coverImagePath ? getImageSources("class-covers", item.coverImagePath) : { src: defaultCover })}
                    sizes="(max-width: 640px) 100vw, 640px"
            alt=""
            className="class-card__cover-img"
            decoding="async"
            onError={handleCoverError}
          />
          <div className="class-card__status">
            {enrollmentStatus === "ACTIVE" && <Badge tone="success">Enrolled</Badge>}
            {enrollmentStatus === "UPCOMING" && <Badge tone="accent">Upcoming</Badge>}
            {enrollmentStatus === "ENDED" && <Badge tone="neutral">Ended</Badge>}
            {!enrollmentStatus && (
              <Badge tone={isFull ? "warning" : "accent"}>{isFull ? "Full" : "Open"}</Badge>
            )}
          </div>
        </div>

        {item.subject && <span className="class-card__subject-tag">{item.subject}</span>}
        {item.description && <p className="student-detail__desc">{item.description}</p>}

        {error && (
          <Banner tone="danger" title="Could not enroll">
            {error}
          </Banner>
        )}

        {!item.enrollment && isFull && (
          <Banner tone="warning" title="This class is full">
            All spots are currently taken. Contact {item.tutorName} if you would like to join a waitlist.
          </Banner>
        )}

        <dl className="student-detail__list">
          <dt>Tutor</dt>
          <dd className="student-detail__tutor">
            <TutorProfileButton tutorId={item.tutorId} avatarPath={item.tutorAvatarPath} name={item.tutorName} label />
          </dd>
          <dt>Schedule</dt>
          <dd>{item.scheduleSummary}</dd>
          <dt>Tuition</dt>
          <dd className="pw-num">
            {item.tuitionAmount === null ? "Price not set" : `${formatVND(item.tuitionAmount)} (${TUITION_POLICY_LABELS[item.tuitionPolicy]})`}
          </dd>
          <dt>Places</dt>
          <dd className="pw-num">
            {item.enrollmentCount} / {capacityLabel}
          </dd>
          {item.totalSessions != null && (
            <>
              <dt>Total sessions</dt>
              <dd className="pw-num">{item.totalSessions} sessions</dd>
            </>
          )}
          {item.enrollment && (
            <>
              <dt>Enrollment</dt>
              <dd className="pw-num">
                From {formatDMY(parseISO(item.enrollment.startsOn))}
                {item.enrollment.endsOn ? ` to ${formatDMY(parseISO(item.enrollment.endsOn))}` : " · Ongoing"}
              </dd>
            </>
          )}
        </dl>
      </div>
    </Dialog>
  );
}
