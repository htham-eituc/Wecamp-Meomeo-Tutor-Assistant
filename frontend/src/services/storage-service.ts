import { authClient } from "../lib/supabase";

export type StorageBucket = "class-covers" | "avatars" | "materials";

const MAX_FILE_SIZE: Record<StorageBucket, number> = {
  "class-covers": 2 * 1024 * 1024,
  avatars: 1 * 1024 * 1024,
  materials: 10 * 1024 * 1024,
};

const ACCEPT: Record<StorageBucket, string[]> = {
  "class-covers": ["image/jpeg", "image/png", "image/webp"],
  avatars: ["image/jpeg", "image/png", "image/webp"],
  materials: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
};

export class StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageError";
  }
}

function validateType(file: File, bucket: StorageBucket): void {
  const accepted = ACCEPT[bucket];
  if (!accepted.includes(file.type)) {
    throw new StorageError(`File type "${file.type}" is not supported.`);
  }
}

function validateSize(file: File, bucket: StorageBucket): void {
  const maxSize = MAX_FILE_SIZE[bucket];
  if (file.size > maxSize) {
    const mb = (maxSize / (1024 * 1024)).toFixed(0);
    throw new StorageError(`File size exceeds ${mb} MB limit.`);
  }
}

/** Kept for callers that check a pick before uploading it. */
export function validateFile(file: File, bucket: StorageBucket): void {
  validateType(file, bucket);
  validateSize(file, bucket);
}

/**
 * Longest edge kept per bucket. Covers show at ~360x120 and avatars at 96px,
 * so anything past twice that is bytes nobody sees.
 */
const MAX_EDGE: Partial<Record<StorageBucket, number>> = {
  "class-covers": 1280,
  avatars: 256,
};

/** A year, because every upload gets its own path and is never rewritten. */
const IMMUTABLE = "public, max-age=31536000, immutable";

const VARIANTS = { avatars: [100, 200], "class-covers": [640, 1280] } as const;

/** The versioned filename records that both variants were successfully uploaded. */
function variantPaths(bucket: StorageBucket, path: string): string[] {
  if (bucket === "materials" || !/-variants-v1-\d+\.(webp|png)$/.test(path)) return [path];
  return VARIANTS[bucket].map((width) => path.replace(/-\d+(\.(?:webp|png))$/, `-${width}$1`));
}

async function imageVariants(bucket: StorageBucket, file: File): Promise<File[] | null> {
  if (bucket === "materials" || typeof createImageBitmap !== "function") return null;
  const bitmap = await createImageBitmap(file);
  try {
    return await Promise.all(VARIANTS[bucket].map(async (width) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = bucket === "avatars" ? width : Math.max(1, Math.round(bitmap.height * width / bitmap.width));
      const context = canvas.getContext("2d");
      if (!context) throw new StorageError("Could not resize the image. Please retry.");
      if (bucket === "avatars") {
        const edge = Math.min(bitmap.width, bitmap.height);
        context.drawImage(bitmap, (bitmap.width - edge) / 2, (bitmap.height - edge) / 2, edge, edge, 0, 0, width, width);
      } else {
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      }
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
      if (!blob || !["image/webp", "image/png"].includes(blob.type)) throw new StorageError("Could not encode the image. Please retry.");
      const variant = new File([blob], `image.${blob.type === "image/webp" ? "webp" : "png"}`, { type: blob.type });
      validateSize(variant, bucket);
      return variant;
    }));
  } finally {
    bitmap.close();
  }
}

export function getImageSources(bucket: StorageBucket, path: string): { src: string; srcSet?: string } {
  const paths = variantPaths(bucket, path);
  if (paths.length === 1) return { src: getPublicUrl(bucket, path) };
  const widths = VARIANTS[bucket as keyof typeof VARIANTS];
  return {
    src: getPublicUrl(bucket, paths[0]),
    srcSet: paths.map((item, index) => `${getPublicUrl(bucket, item)} ${widths[index]}w`).join(", "),
  };
}

/**
 * Shrinks an oversized photo in the browser so the stored object is the one
 * the page actually shows. Any failure keeps the original: a slow image beats
 * a lost upload.
 */
export async function shrinkImage(file: File, maxEdge: number): Promise<File> {
  if (!file.type.startsWith("image/") || typeof createImageBitmap !== "function") return file;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file);
    const scale = maxEdge / Math.max(bitmap.width, bitmap.height);
    if (scale >= 1) return file;

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.82));
    // Keep the original when re-encoding did not actually save anything.
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".webp", { type: "image/webp" });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}

const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

function buildPath(userId: string, file: File): string {
  const fromName = file.name.includes(".") ? file.name.split(".").pop()?.toLowerCase() : undefined;
  const ext = MIME_EXT[file.type] ?? (fromName && /^[a-z0-9]{1,8}$/.test(fromName) ? fromName : "jpg");
  const ts = Date.now();
  const rand = Math.random().toString(36).slice(2, 8);
  return `${userId}/${ts}-${rand}.${ext}`;
}

export async function uploadFile(
  bucket: StorageBucket,
  file: File,
): Promise<{ path: string; publicUrl: string }> {
  // The type is judged on what the person picked; the size on what is stored,
  // so an ordinary phone photo is shrunk to fit instead of being turned away.
  validateType(file, bucket);
  const variants = await imageVariants(bucket, file);
  const maxEdge = MAX_EDGE[bucket];
  const upload = variants ? variants[1] : maxEdge ? await shrinkImage(file, maxEdge) : file;
  validateSize(upload, bucket);

  const client = authClient();
  const { data: session } = await client.auth.getSession();
  const userId = session.session?.user?.id;
  if (!userId) throw new StorageError("Not authenticated.");

  const basePath = buildPath(userId, upload);
  const path = variants && bucket !== "materials"
    ? basePath.replace(/\.(webp|png)$/, `-variants-v1-${VARIANTS[bucket][1]}.$1`)
    : basePath;
  if (variants) {
    const paths = variantPaths(bucket, path);
    // Await every upload before cleanup, including uploads still in flight when one fails.
    const results = await Promise.allSettled(paths.map(async (item, index) => {
      const { error } = await client.storage.from(bucket).upload(item, variants[index], {
        cacheControl: IMMUTABLE, upsert: false,
      });
      if (error) throw new StorageError(error.message);
    }));
    const failed = results.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") {
      await client.storage.from(bucket).remove(paths);
      throw failed.reason;
    }
    return { path, publicUrl: getPublicUrl(bucket, path) };
  }

  const { error } = await client.storage.from(bucket).upload(path, upload, {
    cacheControl: IMMUTABLE,
    upsert: false,
  });

  if (error) throw new StorageError(error.message);

  const { data: urlData } = client.storage.from(bucket).getPublicUrl(path);

  return { path, publicUrl: urlData.publicUrl };
}

export async function deleteFile(bucket: StorageBucket, path: string): Promise<void> {
  const client = authClient();
  const { error } = await client.storage.from(bucket).remove(variantPaths(bucket, path));
  if (error) throw new StorageError(error.message);
}

export function getPublicUrl(bucket: StorageBucket, path: string): string {
  const client = authClient();
  const { data } = client.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
}

export function getAcceptString(bucket: StorageBucket): string {
  return ACCEPT[bucket].join(",");
}

export function getMaxSizeMB(bucket: StorageBucket): number {
  return MAX_FILE_SIZE[bucket] / (1024 * 1024);
}
