import { useAuth } from "../auth/auth-context";
import { useQueryClient } from "@tanstack/react-query";
import { cacheTimes, queryKeys } from "../lib/query-client";
import { fetchClasses } from "../services/class-service";
import { useState } from "react";
import { useSidebarCollapse } from "../hooks/use-sidebar-collapse";
import { useUnreadMessages } from '../features/messaging/use-unread-messages';
import { Outlet } from "react-router-dom";

import { Footer } from "../components/layout/footer";
import { Header } from "../components/layout/header";
import { tutorNavItems } from "../components/layout/nav-items";
import { Sidebar } from "../components/layout/sidebar";
import "./layouts.css";

export function TutorLayout() {
  const { session } = useAuth();
  const client = useQueryClient();
  const hasUnreadMessages = useUnreadMessages();
  const { collapsed, toggle } = useSidebarCollapse();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  return (
    <div className={`app-layout${collapsed ? " app-layout--sidebar-collapsed" : ""}`}>
      <Sidebar
        items={tutorNavItems}
        onIntent={path => { if (path === "/tutor/classes") void client.prefetchQuery({ queryKey: queryKeys.resource(session?.user.id ?? "anonymous", "classes", "list"), queryFn: ({ signal }) => fetchClasses(undefined, signal), staleTime: cacheTimes.reference }); }}
        hasUnreadMessages={hasUnreadMessages}
        collapsed={collapsed}
        onToggleCollapse={toggle}
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
      />
      <div className="app-layout__main">
        <Header onMenuClick={() => setIsSidebarOpen(true)} />
        <main className="app-layout__content">
          <Outlet />
        </main>
        <Footer />
      </div>
    </div>
  );
}
