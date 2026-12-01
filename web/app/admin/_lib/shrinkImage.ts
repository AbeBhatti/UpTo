/**
 * Phone photos of flyers are often 4 to 12 MB. Gemini reads a flyer fine at
 * 1600 px on the long side, so shrink before uploading: faster, inside the
 * server's 5 MB limit, and less of the free quota. A format the browser
 * cannot draw (HEIC outside Safari) is sent as it is.
 */
const LONG_SIDE = 1600;
const QUALITY = 0.85;

export async function shrinkImage(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  const scale = Math.min(1, LONG_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.type === "image/jpeg") {
    bitmap.close();
    return file;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
  return blob ?? file;
}
