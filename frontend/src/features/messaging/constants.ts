export const ALLOWED_IMAGE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];

/** Largest image a user can attach. Change this one number to change the limit. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** How often the open thread asks the service for new messages. */
export const POLL_INTERVAL_MS = 4000;

/** A chat with this many students or more is a group chat; fewer is a direct chat. */
export const GROUP_MIN_RECIPIENTS = 2;

/** How long to wait after typing before searching. */
export const SEARCH_DEBOUNCE_MS = 250;
