import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const upload = vi.fn();
const remove = vi.fn();
const getPublicUrl = vi.fn(() => ({ data: { publicUrl: "https://cdn.example.test/x" } }));

vi.mock("../src/lib/supabase", () => ({
  authClient: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) },
    storage: { from: () => ({ upload, remove, getPublicUrl }) },
  }),
}));

const { shrinkImage, uploadFile, deleteFile, getImageSources, StorageError } = await import("../src/services/storage-service");

function imageOf(bytes: number, type = "image/jpeg") {
  return new File([new Uint8Array(bytes)], "photo.jpg", { type });
}

beforeEach(() => {
  vi.clearAllMocks();
  upload.mockResolvedValue({ error: null });
  remove.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as Record<string, unknown>).createImageBitmap;
});

/** Stands in for a browser that can decode and re-encode an image. */
function stubCanvas(source: { width: number; height: number }, encodedBytes: number) {
  const drawn: { w: number; h: number }[] = [];
  (globalThis as Record<string, unknown>).createImageBitmap = async () => ({
    width: source.width, height: source.height, close: () => {},
  });
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    if (tag !== "canvas") throw new Error(`unexpected ${tag}`);
    const canvas = {
      width: 0, height: 0,
      getContext: () => ({ drawImage: () => drawn.push({ w: canvas.width, h: canvas.height }) }),
      toBlob: (done: (blob: Blob) => void) =>
        done(new Blob([new Uint8Array(encodedBytes)], { type: "image/webp" })),
    };
    return canvas as unknown as HTMLElement;
  }) as typeof document.createElement);
  return drawn;
}

describe("stored images", () => {
  it("are uploaded with a cache header that lasts, because each path is written once", async () => {
    await uploadFile("avatars", imageOf(1000));
    expect(upload.mock.calls[0][2]).toMatchObject({
      cacheControl: "public, max-age=31536000, immutable",
      upsert: false,
    });
  });

  it("are shrunk to the size the page shows, and the limit judges the result", async () => {
    const drawn = stubCanvas({ width: 4000, height: 3000 }, 40_000);
    // 5 MB from a phone camera: far past the 1 MB avatar limit before shrinking.
    const { path } = await uploadFile("avatars", imageOf(5 * 1024 * 1024));

    expect(drawn).toEqual([{ w: 100, h: 100 }, { w: 200, h: 200 }]);
    expect(path.endsWith(".webp")).toBe(true);
    expect((upload.mock.calls[0][1] as File).size).toBe(40_000);
  });

  it("produce variants even when the original is smaller in bytes", async () => {
    stubCanvas({ width: 4000, height: 3000 }, 900_000);
    const original = imageOf(500_000);
    await uploadFile("avatars", original);
    expect(upload.mock.calls[0][1]).not.toBe(original);
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it("are refused on type before any decoding is attempted", async () => {
    (globalThis as Record<string, unknown>).createImageBitmap = () => {
      throw new Error("should not be reached");
    };
    await expect(uploadFile("avatars", imageOf(10, "application/pdf")))
      .rejects.toThrow(StorageError);
    expect(upload).not.toHaveBeenCalled();
  });

  it("are still refused when they are too big and the browser cannot shrink them", async () => {
    await expect(uploadFile("avatars", imageOf(2 * 1024 * 1024)))
      .rejects.toThrow("File size exceeds 1 MB limit.");
    expect(upload).not.toHaveBeenCalled();
  });

  it("pass through untouched for buckets that are not pictures", async () => {
    const pdf = new File([new Uint8Array(10)], "notes.pdf", { type: "application/pdf" });
    await uploadFile("materials", pdf);
    expect(upload.mock.calls[0][1]).toBe(pdf);
  });

  it("survive a browser with no image decoding at all", async () => {
    const original = imageOf(1000);
    expect(await shrinkImage(original, 256)).toBe(original);
  });
});


describe("image variants", () => {
  it("preserves cover aspect ratio at both widths", async () => {
    const drawn = stubCanvas({ width: 4000, height: 2000 }, 40_000);
    const { path } = await uploadFile("class-covers", imageOf(1000));
    expect(drawn).toEqual([{ w: 640, h: 320 }, { w: 1280, h: 640 }]);
    expect(path).toMatch(/-variants-v1-1280.webp$/);
    expect(upload.mock.calls.map(([path]) => path)).toEqual([path.replace("1280.webp", "640.webp"), path]);
  });
  it("selects only existing variants and deletes both together", async () => {
    const path = "u1/photo-variants-v1-200.webp";
    expect(getImageSources("avatars", path).srcSet).toContain("100w");
    expect(getImageSources("avatars", path).srcSet).toContain("200w");
    expect(getPublicUrl).toHaveBeenCalledWith("u1/photo-variants-v1-100.webp");
    expect(getImageSources("avatars", "u1/old.jpg").srcSet).toBeUndefined();
    await deleteFile("avatars", path);
    expect(remove).toHaveBeenCalledWith(["u1/photo-variants-v1-100.webp", path]);
  });
  it("cleans up both paths after partial upload failure", async () => {
    stubCanvas({ width: 400, height: 300 }, 1000);
    upload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: "Upload failed" } });
    await expect(uploadFile("avatars", imageOf(1000))).rejects.toThrow("Upload failed");
    expect(remove).toHaveBeenCalledWith(upload.mock.calls.map(([path]) => path));
  });
});
