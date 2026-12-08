/**
 * Kompresi gambar sisi klien sebelum diunggah ke Vercel Functions (batas body 4,5 MB).
 * Foto kamera ponsel (4-8 MB) diperkecil ke JPEG ~250-550 KB tanpa mengurangi ketajaman OMR/tulisan.
 */

const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".bmp"]);

function isCompressibleImage(file: File): boolean {
  if (file.type.startsWith("image/") && file.type !== "image/svg+xml") {
    return true;
  }
  const dotIdx = file.name.lastIndexOf(".");
  if (dotIdx === -1) return false;
  return IMAGE_EXTENSIONS.has(file.name.slice(dotIdx).toLowerCase());
}

function toJpegFileName(name: string): string {
  const trimmed = name.trim() || "lembar-jawaban";
  const dotIdx = trimmed.lastIndexOf(".");
  const base = dotIdx > 0 ? trimmed.slice(0, dotIdx) : trimmed;
  return `${base}.jpg`;
}

async function decodeImageSource(
  file: File,
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback ke HTMLImageElement bila createImageBitmap gagal
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Gagal membaca gambar"));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export async function compressImageFile(
  file: File,
  options: { maxDim?: number; quality?: number } = {},
): Promise<File> {
  if (typeof document === "undefined" || !isCompressibleImage(file)) {
    return file;
  }

  const maxDim = options.maxDim ?? 1850;
  const quality = options.quality ?? 0.84;

  try {
    const decoded = await decodeImageSource(file);
    try {
      const { width, height } = decoded;
      if (!width || !height) return file;

      const scale = Math.min(1, maxDim / Math.max(width, height));
      const targetWidth = Math.max(1, Math.round(width * scale));
      const targetHeight = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = targetWidth;
      canvas.height = targetHeight;

      const ctx = canvas.getContext("2d");
      if (!ctx) return file;

      // Isi latar putih agar PNG transparan tidak menjadi hitam saat dikonversi ke JPEG.
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      decoded.draw(ctx, targetWidth, targetHeight);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality),
      );
      if (!blob || blob.size >= file.size) {
        return file;
      }

      return new File([blob], toJpegFileName(file.name), {
        type: "image/jpeg",
        lastModified: file.lastModified,
      });
    } finally {
      decoded.cleanup();
    }
  } catch {
    return file;
  }
}

export async function compressFilesWithinBudget(
  files: File[],
  maxTotalBytes = 3_600_000,
): Promise<File[]> {
  if (files.length === 0) return files;

  const passes: Array<{ maxDim: number; quality: number }> = [
    { maxDim: 1850, quality: 0.84 },
    { maxDim: 1450, quality: 0.74 },
    { maxDim: 1200, quality: 0.66 },
  ];

  let current = files;
  for (const pass of passes) {
    current = await Promise.all(
      files.map((orig) => compressImageFile(orig, pass)),
    );
    const totalBytes = current.reduce((sum, f) => sum + f.size, 0);
    const hasImage = files.some(isCompressibleImage);
    if (!hasImage || totalBytes <= maxTotalBytes) {
      return current;
    }
  }

  return current;
}

export const VERCEL_SAFE_UPLOAD_BYTES = 4_300_000;
