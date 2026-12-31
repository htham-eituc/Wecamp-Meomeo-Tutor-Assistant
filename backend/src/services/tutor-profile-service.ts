import { prisma } from '../config/prisma.js';
import { ServiceError } from './service-error.js';

/** Student-facing profile: deliberately excludes account metadata and private contact data. */
export async function getStudentTutorProfile(userId: string, tutorId: string, db = prisma) {
  if (!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(tutorId)) throw new ServiceError(400, 'INVALID_TUTOR', 'Invalid tutor profile.');
  const profile = await db.appUser.findFirst({ where: {
    id: tutorId, role: 'TUTOR', OR: [
      { students: { some: { access: { some: { userId, accessType: 'SELF' } } } } },
      { conversationMembers: { some: { leftAt: null, conversation: {
        kind: { in: ['DIRECT', 'GROUP'] }, members: { some: { userId, leftAt: null } },
      } } } },
    ],
  }, select: { id: true, fullName: true, avatarPath: true, bio: true, credentialSummary: true } });
  if (!profile) throw new ServiceError(404, 'TUTOR_UNAVAILABLE', 'This tutor profile is unavailable.');
  return profile;
}
