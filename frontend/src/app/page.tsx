"use client";

import { Fragment, useEffect, useRef, useState } from "react";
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
import { assetUrl, fetchFrameShapes, fetchProducts, type FrameShape, type ShopItem, type ShopSection } from "@/lib/api";
import { matchesGender, matchesType, type Product } from "@/lib/products";
import { useShop, withDays } from "@/lib/shop";

// Three rows of four frames on a computer.
const ROWS = 12;

/** fits says whether a frame belongs under one of the owner's tabs. */
function fits(tab: ShopItem, product: Product) {
  return matchesType(product, tab.type ?? "") && matchesGender(product, tab.gender ?? "")
    && (!tab.shape || Boolean(product.shapes?.includes(tab.shape)))
    && (!tab.max_price || product.price <= tab.max_price)
    && (!tab.materials || tab.materials.split(",").some((word) => word.trim() && product.material.toLowerCase().includes(word.trim().toLowerCase())));
}

/** FrameShelf is the owner's tabs over three rows of frames. */
function FrameShelf({ section, catalog }: { section: ShopSection; catalog: Product[] | null }) {
  const [picked, setPicked] = useState(0);
  const frames = catalog ?? [];
  // A tab without frames is not shown.
  const tabs = (section.items ?? []).filter((tab) => frames.some((product) => fits(tab, product)));
  const tab = tabs[picked] ?? tabs[0];
  return (
    <section className="home-section home-section--first" aria-labelledby="shelf-title">
      <h2 id="shelf-title" className="display section-title">{section.title} <em>{section.accent}</em></h2>
      {tabs.length > 1 ? (
        <div className="tab-pills" role="group" aria-label="Show frames">
          {tabs.map((item, index) => <button key={index} type="button" aria-pressed={item === tab} onClick={() => setPicked(index)}>{item.title}</button>)}
        </div>
      ) : null}
      {catalog === null ? <ProductGridSkeleton /> : (
        // The key starts the cards' entrance again when the visitor switches tabs.
        <div key={picked} className="product-grid" aria-live="polite">
          {frames.filter((product) => !tab || fits(tab, product)).slice(0, ROWS).map((product) => <ProductCard key={product.slug} product={product} />)}
        </div>
      )}
      {catalog && !frames.length ? <p className="empty-note">Frames will appear here soon.</p> : null}
      {frames.length ? <div className="section-foot"><Button variant="secondary" href="/products">See all {frames.length} frames</Button></div> : null}
    </section>
  );
}

/** Audience is the two big photos for men and women, black and white until pointed at. On touch screens each turns to
 * colour while it is in the middle of the screen. */
function Audience({ section, catalog }: { section: ShopSection; catalog: Product[] }) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!root.current || !window.matchMedia("(hover: none)").matches) return;
    const observer = new IntersectionObserver((entries) => entries.forEach((entry) => entry.target.toggleAttribute("data-live", entry.isIntersecting)), { rootMargin: "-45% 0px" });
    root.current.querySelectorAll("a").forEach((link) => observer.observe(link));
    return () => observer.disconnect();
  }, []);
  return (
    <section ref={root} className="audience" aria-label="Shop for men or women">
      {section.items?.map((item, index) => {
        const count = catalog.filter((product) => fits(item, product)).length;
        return (
          // The photo that comes with the site is black and white itself, so colour washes over it instead.
          <Link key={index} data-mono={item.image_url === "/images/home/for-her.jpg" || undefined} href={`/products${item.gender ? `?gender=${item.gender}` : ""}`}>
            <img src={assetUrl(item.image_url)} alt="" loading="lazy" decoding="async" />
            <span><b className="display">{item.title}</b>{count ? <span>{count} {count === 1 ? "frame" : "frames"}</span> : null}</span>
          </Link>
        );
      })}
    </section>
  );
}

/** Home follows the owner's chosen Film design: full-page banners first, then the sections the owner arranges on the
 * admin's Home page screen. */
export default function Home() {
  const shop = useShop();
  // null while the frames load.
  const [catalog, setCatalog] = useState<Product[] | null>(null);
  const [shapes, setShapes] = useState<FrameShape[]>([]);

  useEffect(() => {
    // The owner's featured frames lead every shelf; the rest follow, newest first.
    fetchProducts().then((items) => setCatalog(items.sort((a, b) => Number(b.isFeatured ?? false) - Number(a.isFeatured ?? false)))).catch(() => setCatalog([]));
    fetchFrameShapes().then(setShapes).catch(() => setShapes([]));
  }, []);
  // The Shapes link opens /#shapes, which the browser cannot find before the sections have loaded.
  useEffect(() => {
    if (shop && shapes.length && window.location.hash === "#shapes") document.getElementById("shapes")?.scrollIntoView();
  }, [shop, shapes.length]);

  const frames = catalog ?? [];
  const lineFrames = frames.filter((product) => product.imageUrl);

  /** show draws one of the owner's sections. */
  function show(section: ShopSection) {
    switch (section.key) {
      case "frames":
        return <FrameShelf section={section} catalog={catalog} />;
      case "people":
        return <Audience section={section} catalog={frames} />;
      case "lines":
        // Kinetic brand lines: they drift on their own, speed up and lean with the scroll, and can be dragged.
        return (
          <div className="velocity-band">
            {section.items?.map((line, index) => {
              const photo = lineFrames[index];
              return (
                <ScrollVelocity
                  key={index} texts={[line.title]} reverse={index === 1} velocity={50} skewWithVelocity={10} scaleWithVelocity={0.12} draggable fadeEdges gap={28}
                  separator={photo ? <img className="velocity-photo" src={assetUrl(photo.imageUrl)} alt="" draggable={false} /> : null}
                />
              );
            })}
          </div>
        );
      case "spin":
        return <SpinBand section={section} products={frames} shapes={shapes} />;
      case "shapes":
        return <ShapeShelf section={section} shapes={shapes} />;
      case "banner":
        return <WideBanner place="mid" />;
      case "sun":
        return <SunStrip section={section} products={frames.filter((product) => matchesType(product, "sunglasses")).slice(0, 5)} />;
      case "promises":
        return (
          <ul className="promises" aria-label="Why shop with Bongkey">
            {section.items?.map((item, index) => <li key={index}><b>{withDays(item.title, shop!.policy)}</b><span>{withDays(item.text ?? "", shop!.policy)}</span></li>)}
          </ul>
        );
    }
  }

  return (
    <>
      <HeroReel />
      {shop?.home.filter((section) => section.show).map((section) => <Fragment key={section.key}>{show(section)}</Fragment>)}
    </>
  );
}
