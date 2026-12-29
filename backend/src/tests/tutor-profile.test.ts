import { test } from 'node:test';
import assert from 'node:assert/strict';
import express, { type RequestHandler } from 'express';
import { getStudentTutorProfile } from '../services/tutor-profile-service.js';
import { createStudentPortalRouter } from '../routes/student-portal-routes.js';
import type { prisma } from '../config/prisma.js';
const tutor = '11111111-1111-4111-8111-111111111111';

test('student tutor profiles select only public fields and scope access to linked students or active chats', async () => {
  let query: unknown;
  const profile = { id: tutor, fullName: 'Tutor', avatarPath: 'tutor/profile.webp', bio: 'About', credentialSummary: 'Teaching' };
  const db = { appUser: { findFirst: async (input: unknown) => { query = input; return profile; } } } as unknown as typeof prisma;
  assert.deepEqual(await getStudentTutorProfile('student', tutor, db), profile);
  assert.deepEqual(query, { where: { id: tutor, role: 'TUTOR', OR: [
    { students: { some: { access: { some: { userId: 'student', accessType: 'SELF' } } } } },
    { conversationMembers: { some: { leftAt: null, conversation: { kind: { in: ['DIRECT', 'GROUP'] }, members: { some: { userId: 'student', leftAt: null } } } } } },
  ] }, select: { id: true, fullName: true, avatarPath: true, bio: true, credentialSummary: true } });
  const denied = { appUser: { findFirst: async () => null } } as unknown as typeof prisma;
  await assert.rejects(getStudentTutorProfile('stranger', tutor, denied), { status: 404 });
  await assert.rejects(getStudentTutorProfile('student', 'bad-id', db), { status: 400 });
});

test('tutor profile HTTP route requires a student and uses the verified identity', async () => {
  const seen: string[] = [];
  const auth: RequestHandler = (req, res, next) => {
    if (!req.headers.authorization) { res.sendStatus(401); return; }
    res.locals.profile = { id: 'verified-student', fullName: 'Student', role: req.headers.authorization === 'tutor' ? 'TUTOR' : 'STUDENT' };
    next();
  };
  const profile = { id: tutor, fullName: 'Tutor', avatarPath: null, bio: null, credentialSummary: null };
  const app = express().use(createStudentPortalRouter(undefined, auth, async (user, id) => { seen.push(user, id); return profile; }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.on('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/student/tutors/${tutor}?userId=forged`;
  try {
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, { headers: { authorization: 'tutor' } })).status, 403);
    const response = await fetch(url, { headers: { authorization: 'student' } });
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), profile);
    assert.deepEqual(seen, ['verified-student', tutor]);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
