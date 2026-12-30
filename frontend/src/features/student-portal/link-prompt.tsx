import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

import { Banner } from "../../components/ui";
import { getLinkStatus } from "./student-portal-service";

/**
 * Tells a student whose account no tutor has linked yet how to get access. Checked again on
 * every page change, so it disappears once they join a class by code or accept an invitation.
 */
export function LinkPrompt() {
  const { pathname } = useLocation();
  const [linked, setLinked] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    getLinkStatus()
      .then((status) => {
        if (!cancelled) setLinked(status.linked);
      })
      // A failed check is not proof of being unlinked; the page shows its own load errors.
      .catch(() => {
        if (!cancelled) setLinked(null);
      });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  if (linked !== false) return null;
  return (
    <Banner tone="info" title="Your account is not linked to a tutor yet" className="student-link-prompt">
      Ask your tutor to send you an invitation link, then open it while signed in to see your classes,
      schedule, attendance and tuition. If your tutor gave you a class code, use Join by code on the
      Classes page.
    </Banner>
  );
}
