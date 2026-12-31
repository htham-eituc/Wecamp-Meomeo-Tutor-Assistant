import { useState } from "react";
import { useSidebarCollapse } from "../hooks/use-sidebar-collapse";
import { useUnreadMessages } from '../features/messaging/use-unread-messages';
import { Outlet } from "react-router-dom";

import { Footer } from "../components/layout/footer";
import { Header } from "../components/layout/header";
import { studentNavItems } from "../components/layout/nav-items";
import { Sidebar } from "../components/layout/sidebar";
import { LinkPrompt } from "../features/student-portal/link-prompt";
import { BreadcrumbContext } from "../components/layout/breadcrumb-context";
import "./layouts.css";

export function StudentLayout() {
  const hasUnreadMessages = useUnreadMessages();
  const { collapsed, toggle } = useSidebarCollapse();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [breadcrumbLabel, setBreadcrumbLabel] = useState<string>();

  return (
    <BreadcrumbContext.Provider value={{ pageLabel: breadcrumbLabel, setPageLabel: setBreadcrumbLabel }}>
    <div className={`app-layout${collapsed ? " app-layout--sidebar-collapsed" : ""}`}>
      <Sidebar
        items={studentNavItems}
        hasUnreadMessages={hasUnreadMessages}
        collapsed={collapsed}
        onToggleCollapse={toggle}
        brandTo="/student/schedule"
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
      />
      <div className="app-layout__main">
        <Header userName="Student" onMenuClick={() => setIsSidebarOpen(true)} />
        <main className="app-layout__content">
          <LinkPrompt />
          <Outlet />
        </main>
        <Footer />
      </div>
    </div>
    </BreadcrumbContext.Provider>
  );
}
