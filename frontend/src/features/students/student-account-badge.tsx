import { Badge } from "../../components/ui";
import type { InviteState } from "./invitation-service";

const inviteLabels = {
  none: "Not linked", pending: "Invite pending", expired: "Invite expired", "correction-requested": "Correction requested",
} as const;

export function StudentAccountBadge({ linked, inviteState }: { linked: boolean; inviteState: InviteState }) {
  return <Badge tone={linked ? "success" : inviteState === "none" ? "neutral" : "accent"}>
    {linked ? "Linked" : inviteLabels[inviteState]}
  </Badge>;
}
