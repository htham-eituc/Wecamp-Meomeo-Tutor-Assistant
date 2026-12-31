import { useAuth } from "../auth/auth-context";
import { ClassListContext, createClassList } from "../features/classes/class-list";
import { useMemo, useState } from "react";
import { useSidebarCollapse } from "../hooks/use-sidebar-collapse";
import { useUnreadMessages } from '../features/messaging/use-unread-messages';
import { Outlet } from "react-router-dom";

import { Footer } from "../components/layout/footer";
import { Header } from "../components/layout/header";
import { tutorNavItems } from "../components/layout/nav-items";
import { Sidebar } from "../components/layout/sidebar";
import "./layouts.css";

export function TutorLayout() {
  const { profile } = useAuth();
  const classList = useMemo(() => profile ? createClassList() : null, [profile]);
  const hasUnreadMessages = useUnreadMessages();
  const { collapsed, toggle } = useSidebarCollapse();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  return (
    <div className={`app-layout${collapsed ? " app-layout--sidebar-collapsed" : ""}`}>
      <Sidebar
        items={tutorNavItems}
        onIntent={path => { if (path === "/tutor/classes") classList?.preload(); }}
        hasUnreadMessages={hasUnreadMessages}
        collapsed={collapsed}
        onToggleCollapse={toggle}
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
      />
      <div className="app-layout__main">
        <Header onMenuClick={() => setIsSidebarOpen(true)} />
        <main className="app-layout__content">
          <ClassListContext.Provider value={classList}><Outlet /></ClassListContext.Provider>
        </main>
        <Footer />
      </div>
    </div>
  );
}
