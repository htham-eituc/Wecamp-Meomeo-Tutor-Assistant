import { ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES } from "./constants";

type FileLike = { type: string; size: number };

function formatMegabytes(bytes: number): string {
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
}

/** Returns a message for the user when the file cannot be attached, otherwise null. */
export function validateImage(file: FileLike): string | null {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    return "This file type is not supported. Choose a JPEG, PNG or WebP image.";
  }
  if (file.size <= 0) return "This image is empty. Choose another one.";
  if (file.size > MAX_IMAGE_BYTES) {
    return `This image is too large. The limit is ${formatMegabytes(MAX_IMAGE_BYTES)}.`;
  }
  return null;
}
