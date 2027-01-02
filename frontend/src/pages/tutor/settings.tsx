import { useState, type ComponentType } from "react";

import { Card } from "../../components/ui/card";
import { ChangePassword } from "../../components/common/change-password";
import { PageHeader } from "../../components/common/page-header";

export function SettingsPage() {
  return <>
    <PageHeader title="Settings / Privacy" description="Account security and privacy." />
    <ChangePassword />
  </>;
}
