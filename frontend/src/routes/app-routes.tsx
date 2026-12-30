import { EmailRequestPage } from "../pages/auth/email-request";
import { EmailVerifiedPage } from "../pages/auth/email-verified";
import { ResetPasswordPage } from "../pages/auth/reset-password";
import { OAuthCallbackPage } from "../pages/auth/oauth-callback";
import { OnboardingPage } from "../pages/auth/onboarding";
import { ProtectedRoute } from "../auth/protected-route";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";

import { AuthLayout } from "../layouts/auth-layout";
import { StudentLayout } from "../layouts/student-layout";
import { TutorLayout } from "../layouts/tutor-layout";
import { SignInPage } from "../pages/auth/sign-in";
import { LandingPage } from "../pages/landing/landing-page";
import { AcceptInvitationPage } from "../pages/invite/accept-invitation";
import { UiPlaygroundPage } from "../pages/playground/ui-playground";
import { StatusPage } from "../pages/status-page";
import { AttendancePage } from "../pages/tutor/attendance";
import { CalendarPage } from "../pages/tutor/calendar";
import { ClassesPage } from "../pages/tutor/classes";
import { TutorClassMembersPage } from "../pages/tutor/class-members";
import { DashboardPage } from "../pages/tutor/dashboard";
import { MessagesPage } from "../pages/tutor/messages";
import { ProfilePage } from "../pages/tutor/profile";
import { SettingsPage } from "../pages/tutor/settings";
import { StudentsPage } from "../pages/tutor/students";
import { TuitionPage } from "../pages/tutor/tuition";
import { StudentBalancePage } from "../pages/student/balance";
import { StudentClassDetailPage } from "../pages/student/class-detail";
import { StudentClassesPage } from "../pages/student/classes";
import { StudentMessagesPage } from "../pages/student/messages";
import { StudentSchedulePage } from "../pages/student/schedule";

export function AppRoutes() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <Routes>

      <Route index element={<LandingPage />} />

      <Route element={<AuthLayout />}>
        <Route path="forgot-password" element={<EmailRequestPage />} />
        <Route path="resend-verification" element={<EmailRequestPage verification />} />
        <Route path="email-verified" element={<EmailVerifiedPage />} />
        <Route path="reset-password" element={<ResetPasswordPage />} />
        <Route path="auth/callback" element={<OAuthCallbackPage />} />
        <Route path="onboarding" element={<OnboardingPage />} />
        <Route path="sign-in" element={<SignInPage />} />
        <Route path="invite/:token" element={<AcceptInvitationPage />} />
        <Route path="register" element={<SignInPage register />} />
      </Route>

      <Route element={<ProtectedRoute role="TUTOR" />}>
      <Route path="tutor" element={<TutorLayout />}>
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="classes" element={<ClassesPage key={location.key} initialClassId={location.state?.classId}
          initialEditId={location.state?.editClassId}
          onEditDone={() => navigate(`/tutor/classes/${location.state?.editClassId}`, { replace: true })}
          onViewClass={(id, tab) => navigate(`/tutor/classes/${id}${tab === "students" ? "?tab=students" : ""}`)} />} />
        <Route path="classes/:classId" element={<TutorClassMembersPage key={location.pathname} />} />
        <Route path="students" element={<StudentsPage key={location.key} initialStudentId={location.state?.studentId ?? new URLSearchParams(location.search).get("studentId") ?? undefined} />} />
        <Route path="calendar" element={<CalendarPage key={location.key} initialLessonId={location.state?.lessonId ?? new URLSearchParams(location.search).get("lessonId") ?? undefined} />} />
        <Route path="attendance" element={<AttendancePage />} />
        <Route path="tuition" element={<TuitionPage />} />
        <Route path="messages" element={<MessagesPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="playground" element={<UiPlaygroundPage />} />
        <Route path="status" element={<StatusPage />} />
      </Route>

      </Route>
      <Route element={<ProtectedRoute role="STUDENT" />}>
      <Route path="student" element={<StudentLayout />}>
        <Route index element={<Navigate to="schedule" replace />} />
        <Route path="classes" element={<StudentClassesPage key={location.key} />} />
        <Route path="classes/:classId" element={<StudentClassDetailPage />} />
        <Route path="schedule" element={<StudentSchedulePage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="balance" element={<StudentBalancePage />} />
        <Route path="messages" element={<StudentMessagesPage />} />
      </Route>

      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
