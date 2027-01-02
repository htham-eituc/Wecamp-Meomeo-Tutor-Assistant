import { useServerAction } from "../../hooks/use-server-query";
import { useRef, useState, type FormEvent } from "react";

import { useAuth } from "../../auth/auth-context";
import { Avatar, Banner, Button, Card, TextField } from "../../components/ui";
import { updateMyProfile, type ProfilePayload } from "../../services/profile-service";
import { deleteFile, getAcceptString, getMaxSizeMB, getImageSources, uploadFile } from "../../services/storage-service";

const LIMITS = { fullName: 100, bio: 2000, credentialSummary: 1000 };

// Stable ids so a rejected field can take focus, and the caption can describe the button.
const FIELD_IDS = {
  fullName: "profile-full-name", bio: "profile-bio", credentialSummary: "profile-credentials",
} as const;
const SIZE_HINT_ID = "profile-picture-size";

/** Moves to the first field the server or the form rejected, so the reason is read out. */
function focusFirstError(fields: Record<string, string>) {
  const first = (Object.keys(FIELD_IDS) as (keyof typeof FIELD_IDS)[]).find((name) => fields[name]);
  if (first) document.getElementById(FIELD_IDS[first])?.focus();
}

type Draft = { fullName: string; bio: string; credentialSummary: string };
type Saved = { fullName: string; bio: string | null; credentialSummary: string | null };

const draftOf = (profile: Saved): Draft => ({
  fullName: profile.fullName,
  bio: profile.bio ?? "",
  credentialSummary: profile.credentialSummary ?? "",
});

const orNull = (value: string) => value.trim() || null;

/** Best effort: a left-over picture is untidy, never a reason to fail a saved profile. */
async function discard(paths: string[]) {
  await Promise.allSettled(paths.map((path) => deleteFile("avatars", path)));
}

/** The signed-in tutor or student edits their own profile. Role and sign-in stay elsewhere. */
export function ProfileForm() {
  const { profile } = useAuth();
  const mutate = useServerAction([["me"]]);
  const uploadImage = useServerAction([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  // undefined means "unchanged"; null means the picture was removed.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Pictures uploaded but not kept. A public bucket would serve them forever.
  const orphans = useRef<string[]>([]);

  if (!profile) return null;
  const isTutor = profile.role === "TUTOR";
  const form = draft ?? draftOf(profile);
  const avatarPath = picked === undefined ? profile.avatarPath : picked;

  function edit(patch: Partial<Draft>) {
    setDraft({ ...form, ...patch });
    setSaved(false);
  }

  async function upload(file: File) {
    setUploading(true);
    setErrors({});
    setSaved(false);
    try {
      const { path } = await uploadImage(() => uploadFile("avatars", file));
      if (picked) orphans.current.push(picked);
      setPicked(path);
    } catch (cause) {
      setErrors({ avatarPath: cause instanceof Error ? cause.message : "Could not upload the picture." });
    } finally {
      setUploading(false);
    }
  }

  function validate(fullName: string): Record<string, string> {
    const next: Record<string, string> = {};
    if (fullName.length < 2 || !/\p{L}/u.test(fullName)) {
      next.fullName = "Use at least 2 characters, including a letter.";
    } else if (fullName.length > LIMITS.fullName) {
      next.fullName = `Use ${LIMITS.fullName} characters or fewer.`;
    }
    if (form.bio.trim().length > LIMITS.bio) next.bio = `Use ${LIMITS.bio} characters or fewer.`;
    if (isTutor && form.credentialSummary.trim().length > LIMITS.credentialSummary) {
      next.credentialSummary = `Use ${LIMITS.credentialSummary} characters or fewer.`;
    }
    return next;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || uploading || !profile) return;

    const fullName = form.fullName.trim();
    const invalid = validate(fullName);
    if (Object.keys(invalid).length > 0) { setErrors(invalid); focusFirstError(invalid); return; }

    // Send only what changed, so an untouched field is never overwritten.
    const payload: ProfilePayload = {};
    if (fullName !== profile.fullName) payload.fullName = fullName;
    if (orNull(form.bio) !== profile.bio) payload.bio = orNull(form.bio);
    if (isTutor && orNull(form.credentialSummary) !== profile.credentialSummary) {
      payload.credentialSummary = orNull(form.credentialSummary);
    }
    if (avatarPath !== profile.avatarPath) payload.avatarPath = avatarPath;

    if (Object.keys(payload).length === 0) { setErrors({}); setSaved(true); return; }

    setSaving(true);
    setErrors({});
    try {
      await mutate(() => updateMyProfile(payload));
      if (payload.avatarPath !== undefined && profile.avatarPath) orphans.current.push(profile.avatarPath);
      void discard(orphans.current.splice(0));
      setDraft(null);
      setPicked(undefined);
      setSaved(true);
      // Reloads /api/me so the new name and picture appear everywhere at once.
    } catch (cause) {
      const fields = (cause as { fields?: Record<string, string> }).fields;
      setErrors(fields ?? { _form: cause instanceof Error ? cause.message : "Could not save your profile." });
      if (fields) focusFirstError(fields);
    } finally {
      setSaving(false);
    }
  }

  const busy = saving || uploading;

  return (
    <Card as="section" padding="lg" style={{ maxWidth: 560, display: "grid", gap: "var(--space-4)" }}>
      <h2 className="heading">Your profile</h2>
      {errors._form && <Banner tone="danger">{errors._form}</Banner>}
      {errors.avatarPath && <Banner tone="danger">{errors.avatarPath}</Banner>}
      {saved && <Banner tone="success">Profile saved.</Banner>}

      <form onSubmit={submit} style={{ display: "grid", gap: "var(--space-4)" }} aria-busy={busy}>
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-4)", flexWrap: "wrap" }}>
          <Avatar
            name={form.fullName || profile.fullName}
            {...(avatarPath ? getImageSources("avatars", avatarPath) : { src: null })}
            size="xl"
          />
          <div className="cover-upload__actions">
            <input
              ref={fileRef}
              type="file"
              accept={getAcceptString("avatars")}
              className="pw-visually-hidden"
              aria-label="Profile picture"
              // The visible Button opens this input; it is not a second tab stop.
              tabIndex={-1}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void upload(file);
                event.target.value = "";
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              icon="upload"
              loading={uploading}
              aria-describedby={SIZE_HINT_ID}
              onClick={() => fileRef.current?.click()}
            >
              {avatarPath ? "Change picture" : "Upload picture"}
            </Button>
            {avatarPath && (
              <Button
                variant="secondary"
                size="sm"
                icon="trash"
                disabled={busy}
                onClick={() => { setPicked(null); setSaved(false); }}
              >
                Remove picture
              </Button>
            )}
            <span id={SIZE_HINT_ID} style={{ font: "var(--text-caption)", color: "var(--ink-muted)" }}>
              JPG, PNG or WebP, max {getMaxSizeMB("avatars")} MB
            </span>
          </div>
        </div>

        <TextField
          id={FIELD_IDS.fullName}
          label="Display name"
          value={form.fullName}
          error={errors.fullName}
          maxLength={LIMITS.fullName}
          onChange={(event) => edit({ fullName: event.target.value })}
        />

        <TextField
          id={FIELD_IDS.bio}
          label="About you"
          multiline
          value={form.bio}
          error={errors.bio}
          maxLength={LIMITS.bio}
          hint={isTutor ? "Shown to students browsing your classes." : "A short note for your tutor."}
          onChange={(event) => edit({ bio: event.target.value })}
        />

        {isTutor && (
          <TextField
            id={FIELD_IDS.credentialSummary}
            label="Qualifications and achievements"
            multiline
            value={form.credentialSummary}
            error={errors.credentialSummary}
            maxLength={LIMITS.credentialSummary}
            hint="Degrees, certificates or results worth showing."
            onChange={(event) => edit({ credentialSummary: event.target.value })}
          />
        )}

        <div>
          <Button type="submit" loading={saving} disabled={uploading}>Save profile</Button>
        </div>
      </form>
    </Card>
  );
}
