import { appearanceStore } from "../src/stores/appearance-store";
import { afterEach, beforeEach, expect, it } from 'vitest';
import { cleanup, render, screen } from './test-utils';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { Sidebar } from '../src/components/layout/sidebar';
import { tutorNavItems, studentNavItems } from '../src/components/layout/nav-items';
import { useSidebarCollapse } from '../src/hooks/use-sidebar-collapse';

beforeEach(() => { localStorage.removeItem('meodesk.sidebar.collapsed'); void appearanceStore.persist.rehydrate(); });
afterEach(() => { cleanup(); localStorage.removeItem('meodesk.sidebar.collapsed'); });
function Shell({student=false}:{student?:boolean}) {
  const {collapsed,toggle} = useSidebarCollapse();
  return <MemoryRouter><div className={collapsed ? 'app-layout app-layout--sidebar-collapsed' : 'app-layout'}><Sidebar items={student ? studentNavItems : tutorNavItems} isOpen onClose={() => {}} collapsed={collapsed} onToggleCollapse={toggle} hasUnreadMessages /></div></MemoryRouter>;
}
it.each([false,true])('collapses to accessible icon navigation with unread dot and expands again (student=%s)', async student => {
  const view = render(<Shell student={student} />);
  await userEvent.click(screen.getByRole('button',{name:'Collapse sidebar'}));
  expect(view.container.querySelector('.app-layout--sidebar-collapsed')).toBeTruthy();
  const messages = screen.getByRole('link',{name:'Messages, unread messages'});
  expect(messages.querySelector('svg')).toBeTruthy();
  expect(messages.getAttribute('title')).toBe('Messages');
  expect(screen.getByRole('img',{name:'Unread messages'}).closest('.pw-nav__icon')).toBeTruthy();
  expect(screen.getByRole('button',{name:'Expand sidebar'}).getAttribute('aria-expanded')).toBe('false');
  await userEvent.click(screen.getByRole('button',{name:'Expand sidebar'}));
  expect(view.container.querySelector('.app-layout--sidebar-collapsed')).toBeNull();
});
it('remembers the desktop collapse preference after remounting', async () => {
  const first = render(<Shell />);
  await userEvent.click(screen.getByRole('button',{name:'Collapse sidebar'}));
  first.unmount();
  render(<Shell student />);
  expect(screen.getByRole('button',{name:'Expand sidebar'})).toBeTruthy();
  expect(localStorage.getItem('meodesk.sidebar.collapsed')).toBe('true');
});
