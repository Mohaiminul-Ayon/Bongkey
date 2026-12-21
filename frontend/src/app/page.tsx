"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/Button";
import { HeroReel } from "@/components/HeroReel";
import { ProductCard } from "@/components/ProductCard";
import { ProductGridSkeleton } from "@/components/ProductGridSkeleton";
import { ScrollVelocity } from "@/components/ScrollVelocity";
import { ShapeShelf } from "@/components/ShapeShelf";
import { SpinBand } from "@/components/SpinBand";
import { SunStrip } from "@/components/SunStrip";
import { WideBanner } from "@/components/WideBanner";
import { assetUrl, fetchFrameShapes, fetchProducts, type FrameShape } from "@/lib/api";
import { matchesGender, matchesType, type Product } from "@/lib/products";

// Three rows of four frames on a computer.
const ROWS = 12;

const shelves: { label: string; keep: (product: Product) => boolean }[] = [
  { label: "Trending", keep: () => true },
  { label: "Campus", keep: (product) => matchesType(product, "eyeglasses") && product.price < 2000 },
  { label: "Night out", keep: (product) => /metal|titanium|steel/i.test(product.material) },
  { label: "Sunny days", keep: (product) => matchesType(product, "sunglasses") },
  { label: "Under ৳1,700", keep: (product) => product.price < 1700 },
];

const promises = [
  { title: "Cash on delivery", text: "For frames without lenses." },
  { title: "15-day exchange", text: "For frames without lenses." },
  { title: "Wrong power?", text: "If it is our mistake, we remake it free." },
  { title: "A person checks", text: "Every prescription, before we make the lenses." },
];

/** Audience is the two big photos for men and women, black and white until pointed at. On touch screens each turns to
 * colour while it is in the middle of the screen. */
function Audience({ catalog }: { catalog: Product[] }) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!root.current || !window.matchMedia("(hover: none)").matches) return;
    const observer = new IntersectionObserver((entries) => entries.forEach((entry) => entry.target.toggleAttribute("data-live", entry.isIntersecting)), { rootMargin: "-45% 0px" });
    root.current.querySelectorAll("a").forEach((link) => observer.observe(link));
    return () => observer.disconnect();
  }, []);
  // count says how many frames a photo leads to, once they have loaded.
  const count = (gender: string) => {
    const frames = catalog.filter((product) => matchesGender(product, gender)).length;
    return frames ? <span>{frames} {frames === 1 ? "frame" : "frames"}</span> : null;
  };
  return (
    <section ref={root} className="audience" aria-label="Shop for men or women">
      <Link href="/products?gender=men"><img src="/images/banners/look-sharp.jpg" alt="Man in round tortoiseshell sunglasses" loading="lazy" decoding="async" /><span><b className="display">Men</b>{count("men")}</span></Link>
      <Link href="/products?gender=women"><img src="/images/home/for-her.jpg" alt="Woman in gold geometric sunglasses" loading="lazy" decoding="async" /><span><b className="display">Women</b>{count("women")}</span></Link>
    </section>
  );
}

/** Home follows the owner's chosen Film design: full-page banners, three rows of frames, men and women, moving lines,
 * the girl who spins a frame, shop by shape, one more banner, the sunglasses walk and the shop's promises. */
export default function Home() {
  // null while the frames load.
  const [catalog, setCatalog] = useState<Product[] | null>(null);
  const [shapes, setShapes] = useState<FrameShape[]>([]);
  const [shelf, setShelf] = useState("Trending");

  useEffect(() => {
    // The owner's featured frames lead every shelf; the rest follow, newest first.
    fetchProducts().then((items) => setCatalog(items.sort((a, b) => Number(b.isFeatured ?? false) - Number(a.isFeatured ?? false)))).catch(() => setCatalog([]));
    fetchFrameShapes().then(setShapes).catch(() => setShapes([]));
  }, []);

  const frames = catalog ?? [];
  // A shelf without frames gets no tab.
  const tabs = shelves.filter((item) => frames.some(item.keep));
  const shown = frames.filter(shelves.find((item) => item.label === shelf)?.keep ?? (() => true)).slice(0, ROWS);
  const lineFrames = frames.filter((product) => product.imageUrl).slice(0, 2);

  return (
    <>
      <HeroReel />

      <section className="home-section home-section--first" aria-labelledby="shelf-title">
        <h2 id="shelf-title" className="display section-title">Find your <em>frame</em></h2>
        {tabs.length > 1 ? (
          <div className="tab-pills" role="group" aria-label="Show frames">
            {tabs.map((item) => <button key={item.label} type="button" aria-pressed={shelf === item.label} onClick={() => setShelf(item.label)}>{item.label}</button>)}
          </div>
        ) : null}
        {catalog === null ? <ProductGridSkeleton /> : (
          // The key starts the cards' entrance again when the visitor switches tabs.
          <div key={shelf} className="product-grid" aria-live="polite">
            {shown.map((product) => <ProductCard key={product.slug} product={product} />)}
          </div>
        )}
        {catalog && !frames.length ? <p className="empty-note">Frames will appear here soon.</p> : null}
        {frames.length ? <div className="section-foot"><Button variant="secondary" href="/products">See all {frames.length} frames</Button></div> : null}
      </section>

      <Audience catalog={frames} />

      {/* Kinetic brand lines: they drift on their own, speed up and lean with the scroll, and can be dragged. */}
      <div className="velocity-band">
        {["See life clearly", "Frames for every face"].map((line, index) => {
          const photo = lineFrames[index];
          return (
            <ScrollVelocity
              key={line} texts={[line]} reverse={index === 1} velocity={50} skewWithVelocity={10} scaleWithVelocity={0.12} draggable fadeEdges gap={28}
              separator={photo ? <img className="velocity-photo" src={assetUrl(photo.imageUrl)} alt="" draggable={false} /> : null}
            />
          );
        })}
      </div>

      <SpinBand products={frames} shapes={shapes} />

      <ShapeShelf shapes={shapes} />

      <WideBanner place="mid" />

      <SunStrip products={frames.filter((product) => matchesType(product, "sunglasses")).slice(0, 5)} />

      <ul className="promises" aria-label="Why shop with Bongkey">
        {promises.map((item) => <li key={item.title}><b>{item.title}</b><span>{item.text}</span></li>)}
      </ul>
    </>
  );
}
