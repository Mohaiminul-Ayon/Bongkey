"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Glasses } from "lucide-react";
import { AdFilm } from "@/components/AdFilm";
import { Lookbook } from "@/components/Lookbook";
import { ProductCard } from "@/components/ProductCard";
import { EyewearHero } from "@/components/hero/EyewearHero";
import { ScrollVelocity } from "@/components/ScrollVelocity";
import { ShapeShelf } from "@/components/ShapeShelf";
import { assetUrl, fetchFeaturedProducts, fetchFrameShapes, fetchProducts, type FrameShape } from "@/lib/api";
import { type Product } from "@/lib/products";

type Shelf = "featured" | "eyeglasses" | "sunglasses";

const shelves: { key: Shelf; label: string; href: string; link: string }[] = [
  { key: "featured", label: "Featured", href: "/products", link: "Shop all frames" },
  { key: "eyeglasses", label: "Eyeglasses", href: "/products?type=eyeglasses", link: "All eyeglasses" },
  { key: "sunglasses", label: "Sunglasses", href: "/products?type=sunglasses", link: "All sunglasses" },
];

const steps = [
  { title: "Pick your frame", text: "Clear photos, sizes and prices before anything goes in your bag." },
  { title: "We call to confirm", text: "We phone you to check the frame, lenses and address before it ships." },
  { title: "Pay your way", text: "Frames: cash on delivery, with the delivery charge by bKash first. Lens orders: by bKash before we make them." },
];

// The two big photo tiles under the collection; the catalog's gender filter keeps unisex frames in both.
const audiences = [
  { href: "/products?gender=men", src: "/images/lookbook/golden-hour.jpg", alt: "Man in round tortoiseshell sunglasses", kicker: "For him", title: "Men", link: "Shop men's frames" },
  { href: "/products?gender=women", src: "/images/home/for-her.jpg", alt: "Woman in gold geometric sunglasses", kicker: "For her", title: "Women", link: "Shop women's frames" },
];

/** TextLink is the quiet underlined call to action used across the home page. */
function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link className="text-link" href={href}>{children} <span aria-hidden="true">→</span></Link>;
}

/** Home is an editorial storefront in the owner's order: the animated eyewear hero, one shelf with Featured /
 * Eyeglasses / Sunglasses, the men and women photo tiles, moving brand lines, shop by shape, the brand film, then the
 * sunglasses lookbook, a photo story and the ordering steps. */
export default function Home() {
  const [featured, setFeatured] = useState<Product[]>([]);
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [shelf, setShelf] = useState<Shelf>("featured");
  const [shapes, setShapes] = useState<FrameShape[]>([]);

  useEffect(() => {
    fetchFeaturedProducts().then(setFeatured).catch(() => setFeatured([]));
    fetchProducts().then(setCatalog).catch(() => setCatalog([]));
    fetchFrameShapes().then(setShapes).catch(() => setShapes([]));
  }, []);

  // Every non-sunglass frame is an eyeglass, the same split the catalog page uses.
  const shown = (shelf === "featured" ? (featured.length ? featured : catalog)
    : catalog.filter((product) => (product.shape === "sunglass") === (shelf === "sunglasses"))).slice(0, 8);
  const active = shelves.find((item) => item.key === shelf) ?? shelves[0];
  const story = catalog.find((product) => product.brandTier === "Premium" && product.imageUrl) ?? catalog.find((product) => product.imageUrl);
  const storyImage = assetUrl(story?.imageUrl);

  return (
    <>
      <EyewearHero />
      <ul className="perk-strip" aria-label="Why shop with Bongkey">
        <li>Cash on delivery</li><li>Delivery across Bangladesh</li><li>Invoice with every order</li>
      </ul>

      <section className="home-section" aria-labelledby="shelf-title">
        <div className="shelf-head">
          <div>
            <p className="kicker">The collection</p>
            <h2 id="shelf-title" className="display">Find your <em>frame</em></h2>
          </div>
          <div className="shelf-tabs" role="group" aria-label="Show frames">
            {shelves.map((item) => (
              <button key={item.key} type="button" aria-pressed={shelf === item.key} onClick={() => setShelf(item.key)}>{item.label}</button>
            ))}
          </div>
        </div>
        {/* The key restarts the fade when the visitor switches tabs. */}
        <div key={shelf} className="product-grid shelf-grid" aria-live="polite">
          {shown.map((product) => <ProductCard key={product.slug} product={product} />)}
        </div>
        {shown.length === 0 ? <p className="empty-note">Frames will appear here soon.</p> : null}
        <div className="shelf-foot"><TextLink href={active.href}>{active.link}</TextLink></div>
      </section>

      <section className="audience" aria-label="Shop by who it is for">
        {audiences.map((item) => (
          <Link key={item.href} className="audience-tile" href={item.href}>
            <img alt={item.alt} src={item.src} loading="lazy" decoding="async" />
            <span className="audience-copy">
              <span className="kicker">{item.kicker}</span>
              <span className="audience-title display">{item.title}</span>
              <span className="text-link">{item.link} <span aria-hidden="true">→</span></span>
            </span>
          </Link>
        ))}
      </section>

      {/* Kinetic brand lines: they drift on their own, speed up and lean with the scroll, and can be dragged. */}
      <div className="velocity-band">
        <ScrollVelocity
          texts={["See life clearly", "Frames for every face"]}
          velocity={50}
          skewWithVelocity={10}
          scaleWithVelocity={0.12}
          outlineAlternate
          draggable
          fadeEdges
          gap={28}
          separator={<Glasses aria-hidden="true" className="velocity-mark" />}
        />
      </div>

      <ShapeShelf shapes={shapes} />

      <AdFilm />

      <Lookbook />

      <section className="home-story" aria-labelledby="story-title">
        <div className="home-story-media">
          {storyImage ? <img alt={story?.name ?? ""} src={storyImage} loading="lazy" decoding="async" /> : null}
        </div>
        <div className="home-story-copy">
          <p className="kicker">The Bongkey approach</p>
          <h2 id="story-title" className="display">Good glasses make the everyday feel <em>different.</em></h2>
          <p>From your first look to the final fit, choosing a frame should feel clear and unhurried. Every order is checked by a person before it leaves us.</p>
          <TextLink href={story ? `/products/${story.slug}` : "/products"}>{story ? `Discover ${story.name}` : "Discover frames"}</TextLink>
        </div>
      </section>

      <section className="home-section" aria-labelledby="steps-title">
        <p className="kicker">How ordering works</p>
        <h2 id="steps-title" className="display">Simple from <em>start to finish</em></h2>
        <ol className="home-steps">
          {steps.map((step) => <li key={step.title}><h3>{step.title}</h3><p>{step.text}</p></li>)}
        </ol>
      </section>
    </>
  );
}
