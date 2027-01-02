import { useState, type ComponentType } from "react";

import { ProfileForm } from "../../features/profile/profile-form";
import { MfaSecurity } from "../../components/common/mfa-security";
import { ChangePassword } from "../../components/common/change-password";
import { PageHeader } from "../../components/common/page-header";
import { Card } from "../../components/ui/card";
import { useAuth } from "../../auth/auth-context";
import "./settings.css";

type SettingsSection = {
  id: string;
  label: string;
  description: string;
  component: ComponentType;
};

function PrivacySettings() {
  const { profile } = useAuth();
  return (
    <>
      {profile?.role === "TUTOR" && <MfaSecurity />}
      <Card as="section" padding="lg" className="settings-page__placeholder">
        <h3 className="heading">Privacy controls</h3>
        <p>Privacy settings will be available here in a future update.</p>
      </Card>
    </>
  );
}

function SecuritySettings() {
  return <ChangePassword />;
}

const settingsSections: SettingsSection[] = [
  {
    id: "profile",
    label: "Manage profile",
    description: "Manage how your profile appears to others.",
    component: ProfileForm,
  },
  {
    id: "privacy",
    label: "Privacy",
    description: "Manage your account privacy preferences.",
    component: PrivacySettings,
  },
  {
    id: "password",
    label: "Password",
    description: "Update your account password.",
    component: SecuritySettings,
  },
];

export function SettingsPage() {
  const [activeId, setActiveId] = useState(settingsSections[0].id);
  const activeSection = settingsSections.find((section) => section.id === activeId) ?? settingsSections[0];
  const ActiveSection = activeSection.component;

  return (
    <>
      <PageHeader title="Settings" />
      <div className="settings-page">
        <nav className="settings-page__sidebar" aria-label="Settings sections">
          <h2 className="settings-page__nav-heading">Account settings</h2>
          <ul className="settings-page__list">
            {settingsSections.map((section) => (
              <li key={section.id}>
                <button
                  type="button"
                  className="settings-page__item"
                  aria-current={activeSection.id === section.id ? "page" : undefined}
                  onClick={() => setActiveId(section.id)}
                >
                  {section.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <section className="settings-page__main" aria-labelledby="settings-section-title">
          <header className="settings-page__section-header">
            <h2 id="settings-section-title" className="heading">{activeSection.label}</h2>
            <p>{activeSection.description}</p>
          </header>
          <ActiveSection />
        </section>
      </div>
    </>
  );
}