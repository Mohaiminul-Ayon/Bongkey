"use client";

import { useEffect, useRef, useState } from "react";
import { BannerCopy, BannerMedia, useSmallScreen, useTone } from "@/components/BannerParts";
import type { Banner } from "@/lib/api";
import { useBanners } from "@/lib/banners";

/** WideBanner shows the owner's banners for one place, each across the full page width; nothing when there are none. */
export function WideBanner({ place }: { place: Banner["place"] }) {
  const small = useSmallScreen();
  const banners = useBanners()?.banners.filter((banner) => banner.place === place) ?? [];
  return <>{banners.map((banner) => <OneBanner key={banner.id} banner={banner} small={small} page={place !== "mid"} />)}</>;
}

/** OneBanner is one full-width banner; page makes it lower, so the frames under it stay in view. */
function OneBanner({ banner, small, page }: { banner: Banner; small: boolean; page: boolean }) {
  const { style } = useTone(banner, small);
  const box = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  // The video plays only while it is on screen.
  useEffect(() => {
    if (!box.current) return;
    const observer = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  return (
    <section ref={box} className={`wide-banner${page ? " wide-banner--page" : ""}`} style={style} aria-label={banner.title || "Banner"} data-unmask={page ? undefined : ""}>
      <BannerMedia banner={banner} small={small} playing={seen} />
      <BannerCopy banner={banner} />
    </section>
  );
}
