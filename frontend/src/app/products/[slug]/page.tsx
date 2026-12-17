"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/Button";
import { LensPanel } from "@/components/LensPanel";
import { ProductCard } from "@/components/ProductCard";
import { ProductGallery } from "@/components/ProductGallery";
import { TryOnModal } from "@/components/TryOnModal";
import { fetchProduct, fetchProducts } from "@/lib/api";
import { useCart } from "@/lib/cart";
import { discountPercent, formatPrice, type Product } from "@/lib/products";

/** ProductDetailsPage renders only products returned by the live catalog. */
export default function ProductDetailsPage() {
  const params = useParams<{ slug: string }>();
  // The shop assistant opens the lens panel with ?lens=open, prefilling powers it heard (re/le in hundredths).
  const search = useSearchParams();
  const lensPowers = { right: search.get("re") ?? undefined, left: search.get("le") ?? undefined };
  const router = useRouter();
  const [product, setProduct] = useState<Product | null>(null);
  const [related, setRelated] = useState<Product[]>([]);
  const [error, setError] = useState("");
  const [showTryOn, setShowTryOn] = useState(false);
  const [selectedVariantId, setSelectedVariantId] = useState<number | null>(null);
  const [showLenses, setShowLenses] = useState(search.get("lens") === "open");
  // Every new ?lens=open link opens the panel, also when the customer is already on this frame's page.
  // Keyed on the text, not the object: Back to the same ?lens=open link (closing the panel) must not reopen it.
  const searchKey = search.toString();
  useEffect(() => { if (new URLSearchParams(searchKey).get("lens") === "open") setShowLenses(true); }, [searchKey]);
  const { addItem, buyNow, openBag } = useCart();

  useEffect(() => {
    let active = true;
    setProduct(null);
    setRelated([]);
    setError("");
    setSelectedVariantId(null);
    fetchProduct(params.slug)
      .then((item) => { if (active) setProduct(item); })
      .catch(() => { if (active) setError("This product is unavailable right now."); });
    fetchProducts()
      .then((items) => { if (active) setRelated(items.filter((item) => item.slug !== params.slug).slice(0, 4)); })
      .catch(() => { if (active) setRelated([]); });
    return () => { active = false; };
  }, [params.slug]);

  /** closeLenses hides the panel and drops the assistant's lens link, so the same link can open it again later. */
  function closeLenses() {
    setShowLenses(false);
    if (search.get("lens")) router.replace(`/products/${params.slug}`, { scroll: false });
  }

  if (error) return <p className="mx-auto max-w-7xl px-4 py-12" role="alert">{error}</p>;
  if (!product || product.slug !== params.slug) return <p className="mx-auto max-w-7xl px-4 py-12" role="status">Loading product...</p>;

  const variant = product.variants?.find((item) => item.id === selectedVariantId) ?? ((product.stockQuantity ?? 0) > 0 ? product : product.variants?.find((item) => (item.stockQuantity ?? 0) > 0) ?? product);

  const specs = [
    ["Material", product.material],
    ["Color", variant.color],
    ["Frame size", variant.size],
    ["Lens width", product.lensWidth],
    ["Bridge width", product.bridgeWidth],
    ["Temple length", product.templeLength],
  ];

  return (
    // data-option names the colour/size on screen, so the shop assistant adds the one the customer is looking at.
    <section className="product-page" data-option={variant.slug}>
      {showTryOn ? <TryOnModal product={variant} onClose={() => setShowTryOn(false)} /> : null}
      {/* Rendered outside the sticky info column, which is its own layer and would sit under the site header. */}
      {showLenses ? <LensPanel slug={product.slug} productName={product.name} framePrice={variant.price} initialPowers={lensPowers}
        key={search.toString()} onAdd={(lens) => { addItem(variant, lens); openBag(); }} onClose={closeLenses} /> : null}
      <div className="product-layout">
        <div className="product-gallery"><ProductGallery key={variant.id} product={variant} /></div>

        <div className="product-info">
          <p className="kicker">{product.category}</p>
          <h1 className="display">{product.name}</h1>
          <p className="product-tags">{product.gender} · {product.frameType} · {product.brandTier}</p>
          <div className={`product-price${discountPercent(variant.price, variant.oldPrice) ? " on-sale" : ""}`}>
            <strong>{formatPrice(variant.price)}</strong>
            {discountPercent(variant.price, variant.oldPrice) ? <><del>{formatPrice(variant.oldPrice ?? 0)}</del><span className="sale-badge">-{discountPercent(variant.price, variant.oldPrice)}%</span></> : null}
            <span className="pill">Frame only: cash on delivery</span>
          </div>

          {(product.variants?.length ?? 0) > 1 ? <div className="product-block grid gap-2"><label htmlFor="variant-select" className="text-[15px] font-semibold">Color and size</label>
            <select id="variant-select" className="product-select" value={variant.id} onChange={(event) => setSelectedVariantId(Number(event.target.value))}>
              {product.variants?.map((option) => <option key={option.id} value={option.id} disabled={(option.stockQuantity ?? 0) < 1}>{option.color} · {option.size} · {formatPrice(option.price)}{(option.stockQuantity ?? 0) < 1 ? " (out of stock)" : ""}</option>)}
            </select>
            <span className="text-xs text-neutral-600">SKU: {variant.sku} · {variant.stockStatus}</span>
          </div> : null}

          <div className="product-actions">
            {/* Frame only is the default: Buy now and Add to bag take the bare frame; lenses are chosen in the panel. */}
            {(variant.stockQuantity ?? 0) < 1 ? <Button disabled>Out of stock</Button> : <>
              <Button onClick={() => { buyNow(variant); router.push("/checkout"); }}>Buy now</Button>
              <Button variant="secondary" onClick={() => { addItem(variant); openBag(); }}>Add to bag</Button>
              <Button variant="secondary" onClick={() => setShowLenses(true)}>{product.shape === "sunglass" ? "With power lenses" : "With lenses"}</Button>
            </>}
            {/* Try on appears only once the owner adds a try-on mockup for this frame. */}
            {variant.tryOnImageUrl ? <Button variant="secondary" onClick={() => setShowTryOn(true)}>Try on</Button> : null}
          </div>
          <p className="info-note">Exchange a frame without lenses within 15 days of delivery. See our <Link href="/return-policy" className="underline underline-offset-4">return &amp; exchange policy</Link>.</p>

          <div className="product-block">
            <h2>Frame details</h2>
            <dl className="spec-list">
              {specs.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
          </div>
        </div>
      </div>

      {related.length > 0 ? <div className="related-section">
        <p className="kicker">More to explore</p>
        <h2 className="display">You may also <em>like</em></h2>
        <div className="product-grid">
          {related.map((item) => <ProductCard key={item.slug} product={item} />)}
        </div>
      </div> : null}
    </section>
  );
}
