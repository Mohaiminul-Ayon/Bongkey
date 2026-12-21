// Phone photos are often larger than the server's 5MB limit and carry the place they were taken.
const smallEnough = 1_500_000;
const longestSide = 2000;

/**
 * shrinkPhoto redraws a large photo at up to 2000px as a JPEG, which also drops its location data. A small file, or one
 * the browser cannot open, is returned as it is, so the server still decides and explains what it refuses.
 */
export async function shrinkPhoto(file: File): Promise<File> {
  if (file.size <= smallEnough) return file;
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) return file;
  const scale = Math.min(1, longestSide / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext("2d");
  if (context) {
    // JPEG has no transparency, so a clear background becomes white instead of black.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
  }
  image.close();
  const blob = context ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88)) : null;
  return blob ? new File([blob], file.name.replace(/\.[^.]*$/, "") + ".jpg", { type: "image/jpeg" }) : file;
}
