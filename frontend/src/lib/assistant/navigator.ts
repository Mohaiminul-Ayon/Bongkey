/** OpenPageRequest is what the assistant asks for when it calls the open_page tool. */
export type OpenPageRequest = {
  page: string;
  slug?: string;
  type?: string;
  gender?: string;
  shape?: string;
  min_price?: number;
  max_price?: number;
  sort?: string;
  /** lens opens the product page's lens panel; right_eye/left_eye prefill the powers the customer said. */
  lens?: boolean;
  right_eye?: number;
  left_eye?: number;
  confirmed?: boolean;
};

export type PagePathResult = { ok: true; path: string } | { ok: false; message: string };

const fixedPages: Record<string, string> = {
  home: "/",
  bag: "/cart",
  wishlist: "/wishlist",
  // Same page names as the server's open_page tool declaration.
  track_order: "/track",
  return_policy: "/return-policy",
  return_request: "/return-request",
  // Sign in, create an account, or (signed in) the profile with past orders.
  account: "/account",
  checkout: "/checkout",
};

const types = ["eyeglasses", "sunglasses"];
const genders = ["men", "women"];
// Same keys as the backend's catalog.FrameShapes.
const shapes = ["round", "oval", "rectangle", "square", "cat_eye", "aviator", "geometric", "wayfarer"];
const sorts = ["price_asc", "price_desc"];
const slugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** isWholeTaka accepts only positive whole numbers of taka. */
function isWholeTaka(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

/** shopPath builds the shop URL from filters, refusing any value the shop page does not know. */
function shopPath(request: OpenPageRequest): PagePathResult {
  const { type, gender, shape, min_price: min, max_price: max, sort } = request;
  if (type !== undefined && !types.includes(type)) return { ok: false, message: "Unknown frame type." };
  if (gender !== undefined && !genders.includes(gender)) return { ok: false, message: "Unknown gender." };
  if (shape !== undefined && !shapes.includes(shape)) return { ok: false, message: "Unknown frame shape." };
  if (sort !== undefined && !sorts.includes(sort)) return { ok: false, message: "Unknown sort order." };
  if (min !== undefined && !isWholeTaka(min)) return { ok: false, message: "Lowest price must be a positive whole taka." };
  if (max !== undefined && !isWholeTaka(max)) return { ok: false, message: "Highest price must be a positive whole taka." };
  if (min !== undefined && max !== undefined && min > max) return { ok: false, message: "Lowest price is above the highest price." };

  const params = new URLSearchParams();
  if (type) params.set("type", type);
  if (gender) params.set("gender", gender);
  if (shape) params.set("shape", shape);
  if (min) params.set("min", String(min));
  if (max) params.set("max", String(max));
  if (sort) params.set("sort", sort);
  const query = params.toString();
  return { ok: true, path: query ? `/products?${query}` : "/products" };
}

// The lens panel's power range: -20.00 to +12.00 in 0.25 steps.
const MIN_POWER = -20;
const MAX_POWER = 12;

/** isPower accepts an eye power the lens panel can show. */
function isPower(value: number) {
  return Number.isFinite(value) && value >= MIN_POWER && value <= MAX_POWER && Number.isInteger(value * 4);
}

/** productPath builds a product link, with the lens panel and its powers when asked. Powers travel as hundredths. */
function productPath(request: OpenPageRequest): PagePathResult {
  if (!request.slug || !slugPattern.test(request.slug)) return { ok: false, message: "That product name is not valid." };
  const path = `/products/${request.slug}`;
  if (!request.lens) return { ok: true, path };
  const params = new URLSearchParams({ lens: "open" });
  for (const [key, value] of [["re", request.right_eye], ["le", request.left_eye]] as const) {
    if (value === undefined) continue;
    if (!isPower(value)) return { ok: false, message: "That eye power is not possible. Powers go from -20.00 to +12.00 in 0.25 steps." };
    params.set(key, String(Math.round(value * 100)));
  }
  return { ok: true, path: `${path}?${params}` };
}

/** pagePath turns an open_page request into a path inside this shop, or says why it cannot. */
export function pagePath(request: OpenPageRequest): PagePathResult {
  if (request.page === "shop") return shopPath(request);
  if (request.page === "product") return productPath(request);
  const path = Object.hasOwn(fixedPages, request.page) ? fixedPages[request.page] : undefined;
  return path ? { ok: true, path } : { ok: false, message: "Unknown page." };
}
