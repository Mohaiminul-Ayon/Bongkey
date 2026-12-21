import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/Button";
import { assetUrl, type Banner } from "@/lib/api";
import { photoTone, toneStyle, type Tone } from "@/lib/banners";

/** useSmallScreen says whether the phone version of a banner should show. */
export function useSmallScreen() {
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 640px)");
    const update = () => setSmall(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return small;
}

/** usesTall says whether this banner has its own upright picture for a small screen. */
export const usesTall = (banner: Banner, small: boolean) => small && Boolean(banner.tall_image_url);

/** useTone reads the banner photo's colours; undefined until the photo has loaded. */
export function useTone(banner: Banner, small: boolean) {
  const photo = usesTall(banner, small) ? banner.tall_image_url : banner.image_url;
  const [tone, setTone] = useState<Tone>();
  useEffect(() => {
    let active = true;
    photoTone(photo).then((value) => { if (active) setTone(value); });
    return () => { active = false; };
  }, [photo]);
  return { tone, style: toneStyle(tone) };
}

/** BannerMedia is the banner's photo, or its silent looping video with the photo as the still picture. The video plays
 * only while playing is true, and never for visitors who ask for less motion. */
export function BannerMedia({ banner, small, playing, onLength }: { banner: Banner; small: boolean; playing: boolean; onLength?: (seconds: number) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const tall = usesTall(banner, small);
  const photo = assetUrl(tall ? banner.tall_image_url : banner.image_url);
  const film = tall ? banner.tall_video_url : banner.video_url;
  const position = { objectPosition: tall ? "50% 50%" : `${banner.focus_x}% ${banner.focus_y}%` };

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (playing && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // A browser may refuse to start a video, for example in data-saver mode; the still picture stays then.
      element.play().catch(() => undefined);
    } else element.pause();
  }, [playing, film]);

  return (
    <div className="slide-media">
      {film
        ? <video ref={video} key={film} src={assetUrl(film)} poster={photo} muted loop playsInline preload="metadata" style={position} aria-hidden="true"
            onLoadedMetadata={(event) => onLength?.(event.currentTarget.duration)} />
        : <img src={photo} alt="" style={position} draggable={false} />}
    </div>
  );
}

/** BannerCopy is the banner's title, sentence and button. A banner without words is one link, named for screen readers. */
export function BannerCopy({ banner }: { banner: Banner }) {
  return (
    <div className="banner-copy">
      {banner.title ? <h2 className="display">{banner.title}</h2> : null}
      {banner.text ? <p>{banner.text}</p> : null}
      {banner.button && banner.link ? <Button href={banner.link}>{banner.button}</Button> : null}
      {!banner.button && banner.link ? <Link className="banner-cover" href={banner.link} aria-label={banner.title || "Open"} /> : null}
    </div>
  );
}
