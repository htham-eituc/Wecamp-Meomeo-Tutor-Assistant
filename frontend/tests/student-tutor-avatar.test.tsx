import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { StudentClassDetailPage } from '../src/pages/student/class-detail';
vi.mock('../src/services/storage-service', () => ({ getImageSources: () => ({ src: '/avatar-100.webp', srcSet: '/avatar-100.webp 100w, /avatar-200.webp 200w' }) }));
vi.mock('../src/features/student-portal/student-portal-service', async importOriginal => ({
  ...await importOriginal<typeof import('../src/features/student-portal/student-portal-service')>(),
  listStudentClasses: async () => [{ id: 'class', name: 'Math', tutorId: 'tutor', tutorName: 'Teacher Lan', tutorAvatarPath: 'tutor/photo-variants-v1-200.webp', classType: 'FIXED_GROUP', scheduleSummary: 'Monday', enrollment: { id: 'enrollment', startsOn: '2026-01-01', endsOn: null } }],
  listStudentSessions: async () => [],
  getStudentBills: async () => ({ items: [], summary: { total: 0, paid: 0, remaining: 0 }, prepaid: [] }),
}));
afterEach(cleanup);
it('renders the tutor photo and responsive variants on enrolled class details with profile access', async () => {
  render(<MemoryRouter initialEntries={['/student/classes/class']}><Routes><Route path="/student/classes/:classId" element={<StudentClassDetailPage />} /></Routes></MemoryRouter>);
  const trigger = await screen.findByRole('button', { name: 'View tutor profile of Teacher Lan' });
  const image = trigger.querySelector('img');
  expect(image?.getAttribute('src')).toBe('/avatar-100.webp');
  expect(image?.getAttribute('srcset')).toContain('/avatar-200.webp 200w');
  expect(image?.getAttribute('sizes')).toBe('28px');
});
