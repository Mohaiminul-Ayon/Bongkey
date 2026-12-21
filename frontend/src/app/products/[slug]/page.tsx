"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronLeft } from "lucide-react";
import { Button } from "@/components/Button";
import { LensPanel } from "@/components/LensPanel";
import { ProductCard } from "@/components/ProductCard";
import { ProductGallery } from "@/components/ProductGallery";
import { TryOnModal } from "@/components/TryOnModal";
import { assetUrl, fetchFrameShapes, fetchLensPackages, fetchProduct, fetchProducts, type FrameShape } from "@/lib/api";
import { useCart } from "@/lib/cart";
import { discountPercent, formatPrice, matchesType, type Product } from "@/lib/products";
import { useShop } from "@/lib/shop";

/** ProductDetailsPage renders only products returned by the live catalog. */
export default function ProductDetailsPage() {
  const policy = useShop()?.policy;
  const params = useParams<{ slug: string }>();
  // The shop assistant opens the lens panel with ?lens=open, prefilling powers it heard (re/le in hundredths).
  const search = useSearchParams();
  const lensPowers = { right: search.get("re") ?? undefined, left: search.get("le") ?? undefined };
  const router = useRouter();
  const [product, setProduct] = useState<Product | null>(null);
  const [related, setRelated] = useState<Product[]>([]);
  const [shapes, setShapes] = useState<FrameShape[]>([]);
  // lensFrom is the cheapest lens that fits this frame, for the button; null until known.
  const [lensFrom, setLensFrom] = useState<number | null>(null);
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
    setLensFrom(null);
    fetchProduct(params.slug)
      .then((item) => { if (active) setProduct(item); })
      .catch(() => { if (active) setError("This product is unavailable right now."); });
    fetchProducts()
      .then((items) => { if (active) setRelated(items.filter((item) => item.slug !== params.slug)); })
      .catch(() => { if (active) setRelated([]); });
    fetchLensPackages(params.slug)
      .then((list) => { if (active && list.length) setLensFrom(Math.min(...list.map((item) => item.price))); })
      // The button works without the price.
      .catch(() => undefined);
    fetchFrameShapes().then((list) => { if (active) setShapes(list); }).catch(() => undefined);
    return () => { active = false; };
  }, [params.slug]);

  /** closeLenses hides the panel and drops the assistant's lens link, so the same link can open it again later. */
  function closeLenses() {
    setShowLenses(false);
    if (search.get("lens")) router.replace(`/products/${params.slug}`, { scroll: false });
  }

  if (error) return <section className="product-page"><p className="empty-note" role="alert">{error}</p></section>;
  if (!product || product.slug !== params.slug) return <section className="product-page"><p className="empty-note" role="status">Loading product...</p></section>;

  const variant = product.variants?.find((item) => item.id === selectedVariantId) ?? ((product.stockQuantity ?? 0) > 0 ? product : product.variants?.find((item) => (item.stockQuantity ?? 0) > 0) ?? product);

  const options = product.variants?.length ? product.variants : [product];
  const colours = [...new Set(options.map((item) => item.color))];
  const sizes = options.filter((item) => item.color === variant.color);
  const inStock = (item: Product) => (item.stockQuantity ?? 0) > 0;
  const off = discountPercent(variant.price, variant.oldPrice);
  const shape = shapes.find((item) => item.key === product.shapes?.[0]);
  const type = matchesType(product, "sunglasses") ? "sunglasses" : "eyeglasses";
  // The same kind of frame first, and the same shape before others.
  const likeness = (item: Product) => Number(matchesType(item, type)) * 2 + Number(item.shapes?.some((key) => product.shapes?.includes(key)) ?? false);
  const similar = [...related].sort((a, b) => likeness(b) - likeness(a)).slice(0, 4);

  /** pickColour shows a colour in the size on screen when it is in stock, else that colour's first size in stock. */
  function pickColour(colour: string) {
    const list = options.filter((item) => item.color === colour);
    const next = list.find((item) => item.size === variant.size && inStock(item)) ?? list.find(inStock);
    if (next?.id) setSelectedVariantId(next.id);
  }

  const measures = [["Lens", product.lensWidth], ["Nose", product.bridgeWidth], ["Arm", product.templeLength]].filter(([, value]) => value);
  const specs = [
    ["Material", product.material], ["Colour", variant.color], ["Frame size", variant.size], ["Shape", shape?.name],
    ["For", product.gender === "Unisex" ? "Men and women" : product.gender], ["Lens width", product.lensWidth], ["Nose bridge", product.bridgeWidth], ["Arm length", product.templeLength],
  ].filter(([, value]) => value);

  return (
    // data-option names the colour/size on screen, so the shop assistant adds the one the customer is looking at.
    <section className="product-page" data-option={variant.slug}>
      {showTryOn ? <TryOnModal product={variant} onClose={() => setShowTryOn(false)} /> : null}
      {/* Rendered outside the sticky info column, which is its own layer and would sit under the site header. */}
      {showLenses ? <LensPanel slug={product.slug} productName={product.name} framePrice={variant.price} initialPowers={lensPowers}
        key={search.toString()} onAdd={(lens) => { addItem(variant, lens); openBag(); }} onClose={closeLenses} /> : null}
      <div className="product-layout">
        <div className="product-gallery"><ProductGallery key={variant.id} product={variant} shapes={product.shapes} /></div>

        <div className="product-info">
          <Link className="product-crumb" href={shape ? `/products?shape=${shape.key}` : `/products?type=${type}`}><ChevronLeft aria-hidden="true" size={18} />{shape ? `${shape.name} frames` : `All ${type}`}</Link>
          <h1 className="display">{product.name}</h1>
          <div className="product-price">
            <span><strong>{formatPrice(variant.price)}</strong>{variant.oldPrice && off ? <del>{formatPrice(variant.oldPrice)}</del> : null}</span>
            {off ? <span className="sale-badge">-{off}%</span> : null}
          </div>

          <div>
            <p className="product-choice"><span>Colour: <strong>{variant.color}</strong></span>{colours.length > 1 ? <span>{colours.length} colours</span> : null}</p>
            {colours.length > 1 ? (
              <div className="colour-photos" role="group" aria-label="Choose a colour">
                {colours.map((colour) => {
                  const list = options.filter((item) => item.color === colour);
                  const photo = assetUrl(list.find((item) => item.imageUrl)?.imageUrl);
                  const available = list.some(inStock);
                  return (
                    <button key={colour} type="button" aria-pressed={colour === variant.color} aria-label={available ? colour : `${colour}, out of stock`} title={available ? colour : `${colour}, out of stock`} disabled={!available} onClick={() => pickColour(colour)}>
                      {photo ? <img alt="" src={photo} /> : <span>{colour}</span>}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
          {sizes.length > 1 ? (
            <div>
              <p className="product-choice"><span>Size: <strong>{variant.size}</strong></span></p>
              <div className="size-pills" role="group" aria-label="Choose a size">
                {sizes.map((item) => (
                  <button key={item.id} type="button" aria-pressed={item.id === variant.id} disabled={!inStock(item)} onClick={() => setSelectedVariantId(item.id ?? null)}>
                    {item.size}{item.price !== variant.price ? ` · ${formatPrice(item.price)}` : ""}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {measures.length ? <dl className="product-sizes">{measures.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : null}

          <div className="product-actions">
            {/* Frame only is the default: Buy now and Add to bag take the bare frame; lenses are chosen in the panel. */}
            {!inStock(variant) ? <Button className="wide" disabled>Out of stock</Button> : <>
              <Button variant="now" onClick={() => { buyNow(variant); router.push("/cart"); }}>Buy now</Button>
              <Button variant="secondary" onClick={() => { addItem(variant); openBag(); }}>Add to bag</Button>
              <Button className="wide" onClick={() => setShowLenses(true)}>Add lenses{lensFrom !== null ? `, from ${formatPrice(variant.price + lensFrom)}` : ""}</Button>
            </>}
            {/* Try on appears only once the owner adds a try-on mockup for this frame. */}
            {variant.tryOnImageUrl ? <Button className="wide" variant="secondary" onClick={() => setShowTryOn(true)}>Try on</Button> : null}
          </div>
          <ul className="ticks">
            <li><Check aria-hidden="true" /><span>Frame only: cash on delivery.</span></li>
            <li><Check aria-hidden="true" /><span>{policy?.exchange_days ? `${policy.exchange_days} days to exchange a frame without lenses. ` : null}<Link href="/return-policy">Return &amp; exchange policy</Link></span></li>
            <li><Check aria-hidden="true" /><span>If we make the wrong power, we remake the lenses free.</span></li>
          </ul>
        </div>

        <div className="product-words">
          {product.description ? <><h2 className="display">Description</h2><p>{product.description}</p></> : null}
          <h3>Frame details</h3>
          <dl className="spec-list">
            {specs.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
        </div>
      </div>

      {similar.length > 0 ? <div className="related-section">
        <h2 className="display section-title">You may also <em>like</em></h2>
        <div className="product-grid">
          {similar.map((item) => <ProductCard key={item.slug} product={item} />)}
        </div>
      </div> : null}
    </section>
  );
}
