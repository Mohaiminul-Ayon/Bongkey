export type Product = {
  id?: number;
  parentProductId?: number;
  sku?: string;
  variants?: Product[];
  categoryId?: number;
  slug: string;
  name: string;
  category: string;
  gender: "Men" | "Women" | "Unisex";
  frameType: string;
  brandTier: "Budget" | "Mid-range" | "Premium";
  price: number;
  oldPrice?: number;
  size: string;
  stockQuantity?: number;
  stockStatus: string;
  material: string;
  color: string;
  lensWidth: string;
  bridgeWidth: string;
  templeLength: string;
  finish: string;
  shape: string;
  imageTone: string;
  description?: string;
  imageUrl?: string;
  tryOnImageUrl?: string;
  /** galleryUrls are extra photos shown after imageUrl on the product page, in order. */
  galleryUrls?: string[];
  /** shapes are the frame's shape keys (Round, Oval…); one frame can have several. */
  shapes?: string[];
  /** lowStockThreshold is the owner's alert level; 0 means no alert. */
  lowStockThreshold?: number;
  isFeatured?: boolean;
  isActive?: boolean;
};

export function formatPrice(price: number) {
  return `৳${price.toLocaleString("en-BD")}`;
}

/** discountPercent is the whole-number saving shown on a sale badge, or 0 when there is no real discount. */
export function discountPercent(price: number, oldPrice?: number) {
  if (!oldPrice || oldPrice <= price || price < 0) return 0;
  return Math.round(((oldPrice - price) / oldPrice) * 100);
}

/** matchesType splits the catalog by the API's frame_type; every non-sunglass frame is an eyeglass. "" keeps all. */
export function matchesType(product: Product, type: string) {
  if (type === "sunglasses") return product.shape === "sunglass";
  if (type === "eyeglasses") return product.shape !== "sunglass";
  return true;
}

/** matchesGender keeps the frames for "men" or "women"; unisex frames are in both, and any other value keeps all. */
export function matchesGender(product: Product, gender: string) {
  if (gender === "men") return product.gender !== "Women";
  if (gender === "women") return product.gender !== "Men";
  return true;
}
