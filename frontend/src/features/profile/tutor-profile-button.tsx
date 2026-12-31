import { useEffect, useState } from 'react';
import { Avatar, Banner, Button, Dialog } from '../../components/ui';
import { authedRequest } from '../../services/authed';
import { LogoLoader } from '../../components/common/logo-loader';
import './tutor-profile.css';

type TutorProfile = { id: string; fullName: string; avatarPath: string | null; bio: string | null; credentialSummary: string | null };
function TutorProfileDialog({ tutorId, onClose }: { tutorId: string; onClose: () => void }) {
  const [profile, setProfile] = useState<TutorProfile | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    authedRequest<TutorProfile>(`/api/student/tutors/${encodeURIComponent(tutorId)}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setProfile(result); })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load this tutor profile.'); });
    return () => controller.abort();
  }, [tutorId, attempt]);
  return <Dialog open title="Tutor profile" onClose={onClose}>
    {!profile && !error && <LogoLoader message="Loading tutor profile" />}
    {error && <Banner tone="danger" title={error} action={<Button variant="secondary" onClick={() => { setError(''); setAttempt(n => n + 1); }}>Retry</Button>} />}
    {profile && <div className="tutor-profile">
      <Avatar avatarPath={profile.avatarPath} name={profile.fullName} size="xl" />
      <h3>{profile.fullName}</h3><p className="tutor-profile__role">Tutor</p>
      <section><h4>About</h4><p>{profile.bio || 'This tutor has not added a bio yet.'}</p></section>
      <section><h4>Qualifications and experience</h4><p>{profile.credentialSummary || 'No qualifications or experience added yet.'}</p></section>
    </div>}
  </Dialog>;
}

export function TutorProfileButton({ tutorId, name, avatarPath, label = false, avatarOnly = false }: {
  tutorId?: string; name: string; avatarPath?: string | null; label?: boolean; avatarOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!tutorId) return <><Avatar name={name} avatarPath={avatarPath} size="sm" /><span>{name}</span></>;
  return <>
    <button type="button" className="tutor-profile-trigger" aria-label={`View tutor profile of ${name}`} onKeyDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); setOpen(true); }}>
      <Avatar name={name} avatarPath={avatarPath} size="sm" />{!avatarOnly && <span>{name}</span>}{label && <span className="tutor-profile-trigger__label"></span>}
    </button>
    {open && <TutorProfileDialog key={tutorId} tutorId={tutorId} onClose={() => setOpen(false)} />}
  </>;
}
