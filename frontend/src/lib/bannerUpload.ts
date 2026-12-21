import { adminUpload } from "@/lib/api";

const MAX_SIDE = 2000;

/** jpeg draws a photo or a video frame no larger than MAX_SIDE and returns it as a JPG file. */
async function jpeg(source: HTMLImageElement | HTMLVideoElement, width: number, height: number) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
  if (!blob) throw new Error("This photo could not be prepared. Try another one.");
  return new File([blob], "banner.jpg", { type: "image/jpeg" });
}

/** once waits for one media event, or fails when the browser cannot read the file. */
function once(video: HTMLVideoElement, event: "loadeddata" | "seeked") {
  return new Promise<void>((resolve, reject) => {
    video.addEventListener(event, () => resolve(), { once: true });
    video.addEventListener("error", () => reject(new Error("unreadable video")), { once: true });
  });
}

/** uploadBannerFile sends a photo (made smaller first) or a video with one still picture from it, and returns the
 * stored addresses. The server checks type and size again. */
export async function uploadBannerFile(file: File): Promise<{ image: string; video: string }> {
  const url = URL.createObjectURL(file);
  try {
    if (!file.type.startsWith("video/")) {
      const image = new Image();
      image.src = url;
      await image.decode().catch(() => { throw new Error("The shop cannot open this photo. Try a JPG or PNG."); });
      const saved = await adminUpload("/api/admin/uploads/banner-image", await jpeg(image, image.naturalWidth, image.naturalHeight));
      return { image: saved.url, video: "" };
    }
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    try {
      const loaded = once(video, "loadeddata");
      video.src = url;
      await loaded;
      const moved = once(video, "seeked");
      // A moment into the film: the first frame is often black.
      video.currentTime = Math.min(video.duration / 2, 2);
      await moved;
    } catch {
      throw new Error("The shop cannot open this video. Try an MP4.");
    }
    const still = await adminUpload("/api/admin/uploads/banner-image", await jpeg(video, video.videoWidth, video.videoHeight));
    const film = await adminUpload("/api/admin/uploads/banner-video", file, "video");
    return { image: still.url, video: film.url };
  } finally {
    URL.revokeObjectURL(url);
  }
}
