import { type Product } from "@/lib/products";

export type Category = {
  id: number;
  name: string;
  slug: string;
  description: string;
};

export type ApiProduct = {
  id: number;
  parent_product_id: number;
  sku: string;
  variants?: ApiProduct[];
  option_count?: number;
  category_id: number;
  category_name: string;
  name: string;
  slug: string;
  description: string;
  price: number;
  old_price: number;
  brand_tier: string;
  frame_type: string;
  gender: string;
  material: string;
  color: string;
  size: string;
  lens_width: string;
  bridge_width: string;
  temple_length: string;
  stock_quantity: number;
  image_url: string;
  try_on_image_url: string;
  gallery_urls?: string[];
  shapes?: string[];
  low_stock_threshold?: number;
  is_featured: boolean;
  is_active: boolean;
};

export type OrderPayload = {
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  shipping_address: string;
  city: string;
  delivery_note: string;
  expected_delivery_fee: number;
  /** payment_method is sent only for frame-only carts; lens orders always pay an advance. */
  payment_method?: "cash_on_delivery" | "bkash";
  /** coupon_code is sent only with an applied coupon, together with the discount the customer saw. */
  coupon_code?: string;
  expected_discount?: number;
  items: OrderItemPayload[];
  /** website is the hidden honeypot field (empty for people); fill_ms is how long the form was open. */
  website?: string;
  fill_ms?: number;
};

/** OrderItemPayload is one bag line; lens fields are sent only for lens lines, and powers are hundredths (-150 = -1.50). */
export type OrderItemPayload = {
  product_id: number;
  quantity: number;
  lens_option: string;
  lens_kind?: "package" | "custom";
  lens_package_id?: number;
  lens_power?: "no_power" | "with_power";
  sph_right?: number;
  sph_left?: number;
  /** lens_quote_code is the staff lens quote for a custom line; the server takes its lens and price. */
  lens_quote_code?: string;
};

export type DeliverySettings = { delivery_fee: number; outside_dhaka_fee: number; districts: string[] };

export type AdminOrderDetail = {
  id: number;
  order_number: string;
  invoice_number: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  shipping_address: string;
  city: string;
  delivery_note: string;
  subtotal: number;
  /** discount is the saved coupon or staff discount; coupon_code is "" unless a coupon gave it. */
  discount: number;
  coupon_code: string;
  /** source is where the order came from; discount_reason is why staff gave a special price ("" for a coupon). */
  source: string;
  discount_reason: string;
  delivery_fee: number;
  total: number;
  order_status: string;
  payment_method: string;
  payment_status: string;
  /** advance_mode is the rule saved on the order; advance_required is due by bKash before confirmation */
  advance_mode: AdvanceMode;
  advance_required: number;
  amount_paid: number;
  created_at: string;
  tracking: OrderTracking;
  /** email_confirmed is the staff tick that the email was read back on the call; the invoice email waits for it. */
  email_confirmed: boolean;
  /** risk_flags are checkout red flags for staff, such as "short_address". */
  risk_flags?: string[];
  /** staff_note is the team's private note; customers never see it. */
  staff_note: string;
  /** refund_due is owed after a not-in-stock cancel; refund_reference is empty until staff sent the money. */
  refund_due: number;
  refund_reference: string;
  items: AdminOrderItem[];
};

/** AdminTodo counts the work waiting in each staff queue, for the dashboard and menu badges. */
export type AdminTodo = {
  orders_to_confirm: number;
  /** stale_orders are new orders unconfirmed for two days or with three calls in a row unanswered. */
  stale_orders: number;
  deliveries_failed: number;
  /** out_of_stock counts orders waiting for a missing frame or for their refund. */
  out_of_stock: number;
  late_parcels: number;
  /** courier_cash is the money couriers collected and have not paid to the shop yet. */
  courier_cash: number;
  payments_to_check: number;
  callbacks_open: number;
  returns_new: number;
  returns_overdue: number;
};

/** fetchAdminTodo reads the waiting-work counts across orders, bKash payments, call-backs and returns. */
export async function fetchAdminTodo() {
  return adminRequest<AdminTodo>("/api/admin/todo", { cache: "no-store" });
}

/** AdminTotals is the money picture of the orders placed in one period (Bangladesh dates), without cancelled, returned and lost ones. */
export type AdminTotals = {
  orders: number;
  sales: number;
  average: number;
  discount: number;
  delivery: number;
  received: number;
  collected_on_delivery: number;
  to_collect: number;
  refunded: number;
};

/** fetchAdminTotals reads today's, the last 7 days' and this month's totals. */
export async function fetchAdminTotals() {
  return adminRequest<{ today: AdminTotals; last_7_days: AdminTotals; this_month: AdminTotals }>("/api/admin/totals", { cache: "no-store" });
}

/** BestSellers is the top frames (colour options merged) and lens packages of one period; money is the frame or
 * lens part of the lines, before order coupons. */
export type BestSellers = {
  frames: { name: string; pairs: number; sales: number; colours: number; top_colour: string; top_colour_pairs: number }[];
  lenses: { name: string; pairs: number; sales: number }[];
  custom_lenses: { name: string; pairs: number; sales: number };
  frame_only_pairs: number;
};

/** fetchBestSellers reads the last 30 days' and this month's best sellers. */
export async function fetchBestSellers() {
  return adminRequest<{ last_30_days: BestSellers; this_month: BestSellers }>("/api/admin/best-sellers", { cache: "no-store" });
}

/** FrameShape is one shape tile with its Eyeglasses-tab picture (image_url) and Sunglasses-tab picture
 * (sunglass_image_url), set independently; "" means the site's drawing. */
export type FrameShape = { key: string; name: string; image_url: string; sunglass_image_url: string };

/** ShapeKind is the home page tab a shape picture belongs to. */
export type ShapeKind = "eyeglasses" | "sunglasses";

/** fetchFrameShapes reads the eight shapes in display order with their pictures. The browser may reuse an answer for a
 * minute; admin pages pass "reload" to see a saved picture at once. */
export async function fetchFrameShapes(cache?: RequestCache) {
  return request<FrameShape[]>("/api/frame-shapes", { cache });
}

/** shapePicture is the shape's own picture for a tab, or the site's drawing in /public/shapes. The two tabs are
 * independent: a missing sunglasses picture never borrows the eyeglasses one. */
export function shapePicture(shape: FrameShape, kind: ShapeKind = "eyeglasses") {
  const own = kind === "sunglasses" ? shape.sunglass_image_url : shape.image_url;
  return own ? assetUrl(own) : `/shapes/${shape.key}.svg`;
}

/** setFrameShapeImage saves one of a shape's pictures (an uploaded product image path); "" goes back to the drawing. */
export async function setFrameShapeImage(key: string, kind: ShapeKind, imageUrl: string) {
  return adminRequest(`/api/admin/frame-shapes/${key}`, { method: "PUT", body: JSON.stringify({ kind, image_url: imageUrl }) });
}

/** Banner is one slide or wide banner. The tall pair is an upright version for phones; focus is the spot (0-100) that
 * stays in view; "" dates mean no limit. */
export type Banner = {
  id: number;
  place: "home" | "mid" | "all" | "eyeglasses" | "sunglasses" | "men" | "women";
  image_url: string;
  video_url: string;
  tall_image_url: string;
  tall_video_url: string;
  focus_x: number;
  focus_y: number;
  title: string;
  text: string;
  button: string;
  link: string;
  starts_on: string;
  ends_on: string;
  active: boolean;
};

/** ShopBanners is the notice line above the menu and the banners in display order. */
export type ShopBanners = { notice: string; banners: Banner[] };

/** fetchBanners reads what customers see today. */
export async function fetchBanners() {
  return request<ShopBanners>("/api/banners");
}

/** ShopItem is one repeated piece of a home section: a frame tab, a photo tile, a moving line or a promise. */
export type ShopItem = { title: string; text?: string; image_url?: string; type?: "" | "eyeglasses" | "sunglasses"; gender?: "" | "men" | "women"; shape?: string; materials?: string; max_price?: number };

/** ShopSection is one part of the home page, in display order; accent is the highlighted end of the title. */
export type ShopSection = { key: "frames" | "people" | "lines" | "spin" | "shapes" | "banner" | "sun" | "promises"; show: boolean; title?: string; accent?: string; text?: string; button?: string; image_url?: string; items?: ShopItem[] };

/** ShopSettings is what the owner writes in the admin panel and every shop page may show. */
export type ShopSettings = {
  contact: { phone: string; whatsapp: string; email: string; address: string; about: string; facebook: string; instagram: string; youtube: string; tiktok: string };
  home: ShopSection[];
  policy: { exchange_days: number; problem_days: number; sections: { title: string; points: string[] }[] };
};

/** AdminSettings adds the parts only the owner sees. */
export type AdminSettings = ShopSettings & { assistant: { on: boolean; daily_limit: number }; autofill: { on: boolean; daily_limit: number }; alerts: { email: string; new_orders: boolean } };

/** fetchShop reads the settings the shop pages show. */
export async function fetchShop() {
  return request<ShopSettings>("/api/shop", { cache: "no-store" });
}

/** fetchSettings reads every setting for the owner's forms. */
export async function fetchSettings() {
  return adminRequest<AdminSettings>("/api/admin/settings", { cache: "no-store" });
}

/** saveSettings stores one part and returns the settings as they now are. */
export async function saveSettings<Part extends keyof AdminSettings>(part: Part, value: AdminSettings[Part]) {
  return adminRequest<AdminSettings>(`/api/admin/settings/${part}`, { method: "PUT", body: JSON.stringify(value) });
}

/** fetchAdminBanners reads every banner, hidden and future ones included. */
export async function fetchAdminBanners() {
  return adminRequest<ShopBanners>("/api/admin/banners", { cache: "no-store" });
}

/** saveBanner creates a banner (id 0) or saves an existing one. */
export async function saveBanner(banner: Banner) {
  return adminRequest<Banner>(banner.id ? `/api/admin/banners/${banner.id}` : "/api/admin/banners", { method: banner.id ? "PUT" : "POST", body: JSON.stringify(banner) });
}

/** deleteBanner removes a banner from the shop for good. */
export async function deleteBanner(id: number) {
  return adminRequest(`/api/admin/banners/${id}`, { method: "DELETE" });
}

/** saveBannerOrder saves the order, first to last. */
export async function saveBannerOrder(ids: number[]) {
  return adminRequest("/api/admin/banners/order", { method: "PUT", body: JSON.stringify({ ids }) });
}

/** saveNotice saves the line above the shop's menu; "" hides it. */
export async function saveNotice(notice: string) {
  return adminRequest("/api/admin/notice", { method: "PUT", body: JSON.stringify({ notice }) });
}

/** saveOrderNote replaces the team's private note on an order; an empty note clears it. */
export async function saveOrderNote(id: number, note: string) {
  return adminRequest(`/api/admin/orders/${id}/note`, { method: "PUT", body: JSON.stringify({ note }) });
}

/** OrderTracking is when each status step happened (null for steps not reached or older orders) and the courier details. */
export type OrderTracking = {
  placed_at: string;
  confirmed_at: string | null;
  preparing_at: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  courier: string;
  tracking_code: string;
  tracking_url: string;
  /** the return limits this order was sold with, in days after delivery */
  exchange_days: number;
  problem_days: number;
};

/** TrackedOrder is what the public tracking page may show: no full name, phone, address or email. */
export type TrackedOrder = {
  id: number;
  order_number: string;
  order_status: string;
  tracking: OrderTracking;
  items: { name: string; option: string; quantity: number; total_price: number }[];
  subtotal: number;
  discount: number;
  coupon_code: string;
  delivery_fee: number;
  total: number;
  advance_required: number;
  amount_paid: number;
  payment_method: string;
  lens_price_pending: boolean;
  customer: string;
  city: string;
};

/** trackOrder looks an order up by number and checkout phone; both travel in the body, not the URL. */
export async function trackOrder(orderNumber: string, phone: string) {
  return request<TrackedOrder>("/api/track", { method: "POST", body: JSON.stringify({ order_number: orderNumber, phone }), cache: "no-store" });
}

/** sendOrderNumbers asks the shop to email the order numbers placed with an email; the answer is the same whether or not any exist. */
export async function sendOrderNumbers(email: string) {
  return request<{ message: string }>("/api/track/order-numbers", { method: "POST", body: JSON.stringify({ email }), cache: "no-store" });
}

/** setEmailConfirmed saves whether staff read the customer's email back on the confirmation call. */
export async function setEmailConfirmed(id: number, confirmed: boolean) {
  return adminRequest(`/api/admin/orders/${id}/email-confirmed`, { method: "PUT", body: JSON.stringify({ confirmed }) });
}

/** saveOrderTracking stores the courier details the owner types for an order. */
export async function saveOrderTracking(id: number, body: { courier: string; tracking_code: string; tracking_url: string }) {
  return adminRequest(`/api/admin/orders/${id}/tracking`, { method: "PUT", body: JSON.stringify(body) });
}

/** AdminOrderItem is one saved line; the prescription itself is fetched separately, only by the owner. */
export type AdminOrderItem = {
  id: number;
  product_name: string;
  sku: string;
  lens_option: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  lens_kind: "none" | "package" | "custom";
  lens_name: string;
  lens_power: "" | "no_power" | "with_power";
  sph_right: number | null;
  sph_left: number | null;
  lens_price: number;
  lens_price_final: boolean;
  prescription_status: "" | "pending" | "accepted" | "needs_new";
  has_prescription: boolean;
  prescription_note: string;
  lens_request: string;
  /** out_of_stock means staff did not find this frame on the shelf; the order waits. */
  out_of_stock: boolean;
};

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

// getAdminToken reads the tab-scoped admin bearer token.
export function getAdminToken() {
  if (typeof window === "undefined") return "";
  localStorage.removeItem("bongkey_admin_token");
  return sessionStorage.getItem("bongkey_admin_token") ?? "";
}

// setAdminToken keeps the admin session only for this browser tab.
export function setAdminToken(token: string) {
  localStorage.removeItem("bongkey_admin_token");
  sessionStorage.setItem("bongkey_admin_token", token);
}

// clearAdminToken signs out this browser tab by dropping its bearer token.
export function clearAdminToken() {
  sessionStorage.removeItem("bongkey_admin_token");
  localStorage.removeItem("bongkey_admin_token");
}

/** requestError builds a failed call's error; a server error carries its request ID so the owner can find it in the logs. */
function requestError(response: Response, data: { error?: string; coupon_changed?: boolean }, fallback: string) {
  const ref = response.status >= 500 ? response.headers.get("X-Request-ID") : null;
  // status lets callers treat a missing resource differently from an outage; couponChanged tells checkout to re-check the coupon.
  return Object.assign(new Error(`${data.error || fallback}${ref ? ` (ref ${ref})` : ""}`), { status: response.status, couponChanged: data.coupon_changed === true });
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Content-Type", "application/json");
  const response = await fetch(`${API_URL}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw requestError(response, data, "Request failed");
  return data as T;
}

export async function adminRequest<T>(path: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set("Authorization", `Bearer ${getAdminToken()}`);
  return request<T>(path, { ...options, headers });
}

export async function adminUpload<T = { url: string }>(path: string, file: File, field = "image") {
  const body = new FormData();
  body.set(field, file);
  const response = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${getAdminToken()}`,
    },
    body,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw requestError(response, data, "Upload failed");
  return data as T;
}

export async function loginAdmin(email: string, password: string) {
  return request<{ token: string; admin: { name: string; email: string } }>("/api/admin/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

/** changeAdminPassword replaces the signed-in person's own password and returns their new session. */
export async function changeAdminPassword(current: string, password: string) {
  return adminRequest<{ token: string }>("/api/admin/password", { method: "PUT", body: JSON.stringify({ current, password }) });
}

/** resetAdminPassword sets a new password after an email code and returns the new session. */
export async function resetAdminPassword(emailProof: string, password: string) {
  return request<{ token: string }>("/api/admin/reset-password", { method: "POST", body: JSON.stringify({ email_proof: emailProof, password }) });
}

/** Buyer is one phone number that ordered; spent and problems follow the order's final state. */
export type Buyer = { phone: string; name: string; city: string; orders: number; problems: number; spent: number; last_order: string };

/** fetchBuyers lists the latest customers, or those matching a name or phone. */
export async function fetchBuyers(search: string) {
  return adminRequest<Buyer[]>(`/api/admin/customers?${new URLSearchParams({ search })}`, { cache: "no-store" });
}

/** downloadOrders saves the orders matching the list's filter as a spreadsheet file. */
export async function downloadOrders(query: string) {
  await downloadFile(`/api/admin/orders/export.csv?${query}`, getAdminToken() ?? "", "bongkey-orders.csv", "Could not download the orders.");
}

/** StaffMember is one moderator; has_password is false until they use their first link. */
export type StaffMember = { id: number; name: string; email: string; has_password: boolean; invite_expires_at: string | null };

/** StaffInvite is a new link's secret; the server shows it only in this answer. */
export type StaffInvite = { id: number; token: string; expires_at: string };

/** fetchStaff lists the current moderators (owner only). */
export async function fetchStaff() {
  return adminRequest<StaffMember[]>("/api/admin/staff", { cache: "no-store" });
}

/** addStaff creates a moderator and returns the link they set their password with. */
export async function addStaff(name: string, email: string) {
  return adminRequest<StaffInvite>("/api/admin/staff", { method: "POST", body: JSON.stringify({ name, email }) });
}

/** newStaffLink replaces a moderator's link, for an expired one or a forgotten password. */
export async function newStaffLink(id: number) {
  return adminRequest<StaffInvite>(`/api/admin/staff/${id}/link`, { method: "POST" });
}

/** removeStaff ends a moderator's access at once. */
export async function removeStaff(id: number) {
  return adminRequest(`/api/admin/staff/${id}`, { method: "DELETE" });
}

/** acceptStaffInvite sets the moderator's own password from their link; it needs no sign-in. */
export async function acceptStaffInvite(token: string, password: string) {
  return request<{ email: string }>("/api/admin/accept-invite", { method: "POST", body: JSON.stringify({ token, password }) });
}

/** setStock saves one item's counted stock; expected is the number on screen, so a sale in between is never hidden. */
export async function setStock(productId: number, stock: number, expected: number) {
  return adminRequest(`/api/admin/products/${productId}/stock`, { method: "PUT", body: JSON.stringify({ stock_quantity: stock, expected_stock_quantity: expected }) });
}

/** StatusDetails is what some steps need: why a delivery failed, or the line IDs fit to sell after a return. */
export type StatusDetails = { reason?: string; sellable_items?: number[] };

/** updateAdminOrderStatus applies one backend-validated fulfillment transition. */
export async function updateAdminOrderStatus(id: number, status: string, details: StatusDetails = {}) {
  return adminRequest<{ order_status: string }>(`/api/admin/orders/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status, ...details }),
  });
}

/** OrderEvent is one line of an order's staff history: a call, a failed delivery, a changed address. */
export type OrderEvent = { kind: string; detail: string; created_at: string };

/** fetchOrderEvents reads one order's staff history, oldest first. */
export async function fetchOrderEvents(id: string) {
  return adminRequest<OrderEvent[]>(`/api/admin/orders/${encodeURIComponent(id)}/events`, { cache: "no-store" });
}

/** recordOrderCall saves the result of one call to the customer. */
export async function recordOrderCall(id: number, result: "no_answer" | "wrong_number" | "reached") {
  return adminRequest(`/api/admin/orders/${id}/calls`, { method: "POST", body: JSON.stringify({ result }) });
}

/** updateOrderAddress corrects the delivery phone, address and district while the parcel is not on the way. */
export async function updateOrderAddress(id: number, body: { phone: string; address: string; city: string }) {
  return adminRequest(`/api/admin/orders/${id}/address`, { method: "PUT", body: JSON.stringify(body) });
}

/** markNotInStock puts the order on hold and the frame's stock at zero. */
export async function markNotInStock(orderId: number, itemId: number) {
  return adminRequest(`/api/admin/orders/${orderId}/items/${itemId}/not-in-stock`, { method: "POST" });
}

/** markFrameFound takes the frame from stock for this order again and ends its hold. */
export async function markFrameFound(orderId: number, itemId: number) {
  return adminRequest(`/api/admin/orders/${orderId}/items/${itemId}/not-in-stock`, { method: "DELETE" });
}

/** saveOrderRefund records the reference of a refund already sent to the customer. */
export async function saveOrderRefund(orderId: number, reference: string) {
  return adminRequest(`/api/admin/orders/${orderId}/refund`, { method: "POST", body: JSON.stringify({ reference }) });
}

/** CourierCash is the delivered orders whose cash the courier still holds, and the latest courier payouts. */
export type CourierCash = {
  owed: { id: number; order_number: string; courier: string; cash: number; delivered_at: string | null }[];
  payouts: { id: number; expected: number; received: number; note: string; paid_on: string; orders: string[] }[];
};

/** fetchCourierCash reads the owed orders and recent payouts. */
export async function fetchCourierCash() {
  return adminRequest<CourierCash>("/api/admin/courier-cash", { cache: "no-store" });
}

/** recordCourierPayout saves money a courier paid for the chosen orders. */
export async function recordCourierPayout(body: { order_ids: number[]; received: number; note: string; paid_on: string }) {
  return adminRequest("/api/admin/courier-cash", { method: "POST", body: JSON.stringify(body) });
}

/** removeCourierPayout undoes a payout typed by mistake. */
export async function removeCourierPayout(id: number) {
  return adminRequest(`/api/admin/courier-cash/${id}`, { method: "DELETE" });
}

/** fetchAdminOrder returns private order details only through the owner endpoint. */
export async function fetchAdminOrder(id: string) {
  return adminRequest<AdminOrderDetail>(`/api/admin/orders/${encodeURIComponent(id)}`, { cache: "no-store" });
}

/** setPrescriptionStatus records the owner's check of one line's prescription. */
export async function setPrescriptionStatus(orderId: number, itemId: number, status: "accepted" | "needs_new", note = "") {
  return adminRequest(`/api/admin/orders/${orderId}/items/${itemId}/prescription-status`, { method: "PATCH", body: JSON.stringify({ status, note }) });
}

/** attachPrescription stores a prescription the customer sent outside the site; the line goes back to "Waiting check". */
export async function attachPrescription(orderId: number, itemId: number, file: File) {
  return adminUpload(`/api/admin/orders/${orderId}/items/${itemId}/prescription`, file, "file");
}

/** setLensPrice confirms one line's final lens price; name describes a custom lens. */
export async function setLensPrice(orderId: number, itemId: number, price: number, name = "") {
  return adminRequest(`/api/admin/orders/${orderId}/items/${itemId}/lens-price`, { method: "PATCH", body: JSON.stringify({ price, name }) });
}

/** markAdvanceReceived records the advance the moderator collected. */
export async function markAdvanceReceived(orderId: number) {
  return adminRequest(`/api/admin/orders/${orderId}/advance-received`, { method: "POST" });
}

/** openPrescription shows one private prescription in a new tab without putting the admin token in a URL. */
export async function openPrescription(orderId: number, itemId: number) {
  const viewer = window.open("", "_blank");
  const response = await fetch(`${API_URL}/api/admin/orders/${orderId}/items/${itemId}/prescription`, {
    headers: { Authorization: `Bearer ${getAdminToken()}` },
    cache: "no-store",
  });
  if (!response.ok) {
    viewer?.close();
    throw new Error("Could not open the prescription.");
  }
  const url = URL.createObjectURL(await response.blob());
  if (viewer) viewer.location.href = url;
  else window.location.href = url;
  // Release the file from browser memory once the new tab has had time to load it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** ReturnKind is what the customer needs: an exchange (15 days), or a defect, wrong lens power or wrong item (7 days). */
export type ReturnKind = "exchange" | "defect" | "wrong_item";

/** ReturnTicket is one return or exchange request as staff see it. */
export type ReturnTicket = {
  id: number; order_id: number; order_number: string; customer_name: string; customer_phone: string;
  order_total: number; delivery_fee: number; kind: ReturnKind; message: string; photo_count: number;
  status: "open" | "in_progress" | "closed"; outcome: "" | "exchanged" | "replaced" | "refunded" | "declined"; staff_note: string;
  refund_amount: number | null; refund_method: "" | "bkash" | "cash"; refund_reference: string; refunded_at: string | null;
  created_at: string; closed_at: string | null; refund_due: string | null; overdue: boolean;
};

/** sendForm posts a multipart form; the browser sets the boundary, so no Content-Type header here. */
async function sendForm<T>(path: string, body: FormData, headers: Record<string, string> = {}) {
  const response = await fetch(`${API_URL}${path}`, { method: "POST", headers, body, cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw requestError(response, data, "Request failed");
  return data as T;
}

/** requestReturn opens a return or exchange request from the private order page (kind, message, photos). */
export async function requestReturn(orderId: string, token: string, body: FormData) {
  return sendForm<{ id: number }>(`/api/orders/${encodeURIComponent(orderId)}/returns`, body, { Authorization: `Bearer ${token}` });
}

/** requestReturnFromTrack opens a request from the Track page; the form also carries order_number and phone. */
export async function requestReturnFromTrack(body: FormData) {
  return sendForm<{ id: number }>("/api/track/returns", body);
}

/** fetchReturns lists return requests for staff; status "" means all. */
export async function fetchReturns(status: "" | ReturnTicket["status"]) {
  return adminRequest<ReturnTicket[]>(`/api/admin/returns${status ? `?status=${status}` : ""}`);
}

/** updateReturn moves a request along or closes it as exchanged, replaced or declined. */
export async function updateReturn(id: number, change: { status: ReturnTicket["status"]; outcome: ReturnTicket["outcome"]; note: string }) {
  return adminRequest(`/api/admin/returns/${id}`, { method: "PATCH", body: JSON.stringify(change) });
}

/** recordReturnRefund records money actually sent back and closes the request as refunded. */
export async function recordReturnRefund(id: number, refund: { amount: number; method: "bkash" | "cash"; reference: string; paid_on: string; note: string }) {
  return adminRequest(`/api/admin/returns/${id}/refund`, { method: "POST", body: JSON.stringify(refund) });
}

/** openReturnPhoto shows one private request photo in a new tab without putting the admin token in a URL. */
export async function openReturnPhoto(id: number, index: number) {
  const viewer = window.open("", "_blank");
  const response = await fetch(`${API_URL}/api/admin/returns/${id}/photos/${index}`, { headers: { Authorization: `Bearer ${getAdminToken()}` }, cache: "no-store" });
  if (!response.ok) {
    viewer?.close();
    throw new Error("Could not open the photo.");
  }
  const url = URL.createObjectURL(await response.blob());
  if (viewer) viewer.location.href = url;
  else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** CatalogFilter mirrors the backend's optional price range and sort query values. */
export type CatalogFilter = { minPrice?: number; maxPrice?: number; sort?: "price_asc" | "price_desc" };

/** fetchProducts asks the backend to filter and sort, so the shop never re-implements those rules.
 * The browser may reuse an answer for a minute; checkout and admin pages pass "reload" to read the live prices. */
export async function fetchProducts(filter: CatalogFilter = {}, cache?: RequestCache) {
  const params = new URLSearchParams();
  if (filter.minPrice) params.set("min_price", String(filter.minPrice));
  if (filter.maxPrice) params.set("max_price", String(filter.maxPrice));
  if (filter.sort) params.set("sort", filter.sort);
  const query = params.toString();
  const data = await request<ApiProduct[]>(`/api/products${query ? `?${query}` : ""}`, { cache });
  return data.map(toProduct);
}

/** fetchProduct reads one frame with its options; cache works as in fetchProducts. */
export async function fetchProduct(slug: string, cache?: RequestCache) {
  return toProduct(await request<ApiProduct>(`/api/products/${slug}`, { cache }));
}

/** fetchAssistantStatus says whether customers can talk to the voice helper now. */
export async function fetchAssistantStatus() {
  return request<{ enabled: boolean }>("/api/assistant", { cache: "no-store" });
}

/** startAssistantSession asks our server for a single-use Gemini Live token; the API key never reaches the browser. */
export async function startAssistantSession() {
  return request<{ token: string; expires_at: string }>("/api/assistant/session", { method: "POST" });
}

/** searchAssistantFrames runs the assistant's frame search with the filters Gemini chose; the server validates them. */
export async function searchAssistantFrames(filters: Record<string, unknown>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (typeof value === "string" || typeof value === "number") params.set(key, String(value));
  }
  return request<unknown>(`/api/assistant/frames?${params}`);
}

export async function fetchCategories() {
  return request<Category[]>("/api/categories");
}

/** fetchDeliverySettings keeps the cart estimate aligned with the server setting. */
export type AdvanceMode = "none" | "delivery_fee" | "percent" | "fixed" | "full";

/** CallbackRequest is a shopper's request to be called about a custom lens, as the owner sees it. */
export type CallbackRequest = { id: number; name: string; phone: string; product_slug: string; message: string; status: "open" | "done"; created_at: string; handled_at: string | null };

/** requestCallback asks staff to call the shopper about a custom lens; no order is created. */
export async function requestCallback(input: { name: string; phone: string; product_slug: string; message: string }) {
  return request<{ id: number }>("/api/callback-requests", { method: "POST", body: JSON.stringify(input) });
}

/** fetchCallbackRequests lists call-back requests for the owner; status "" means all. */
export async function fetchCallbackRequests(status: "" | "open" | "done") {
  return adminRequest<CallbackRequest[]>(`/api/admin/callback-requests${status ? `?status=${status}` : ""}`);
}

/** markCallbackDone records that staff called the shopper. */
export async function markCallbackDone(id: number) {
  return adminRequest(`/api/admin/callback-requests/${id}/done`, { method: "POST" });
}

/** LensQuote is a customized lens and price staff agreed with one customer, saved as a one-time code.
 * product_id 0 means any frame; used_by is the order number that used it ("" while unused). */
export type LensQuote = {
  id: number;
  code: string;
  phone: string;
  product_id: number;
  product_name: string;
  description: string;
  price: number;
  expires_on: string;
  active: boolean;
  created_at: string;
  used_by: string;
};

/** checkLensQuote shows the lens and price behind a code for one frame; checkout checks it again with the phone. */
export async function checkLensQuote(code: string, productSlug: string) {
  return request<{ code: string; description: string; price: number }>("/api/lens-quotes/check", { method: "POST", body: JSON.stringify({ code, product_slug: productSlug }), cache: "no-store" });
}

export async function fetchLensQuotes() {
  return adminRequest<LensQuote[]>("/api/admin/lens-quotes", { cache: "no-store" });
}

/** createLensQuote saves a quote; the server generates its code. product_slug "" means any frame, expires_on "" means 7 days. */
export async function createLensQuote(input: { phone: string; product_slug: string; description: string; price: number; expires_on: string }) {
  return adminRequest<LensQuote>("/api/admin/lens-quotes", { method: "POST", body: JSON.stringify(input) });
}

/** switchOffLensQuote stops a code from being used; an order already placed with it is unchanged. */
export async function switchOffLensQuote(id: number) {
  await adminRequest<void>(`/api/admin/lens-quotes/${id}/off`, { method: "POST" });
}

/** fetchPaymentOptions tells checkout whether bKash can be offered. */
export async function fetchPaymentOptions() {
  return request<{ bkash: boolean }>("/api/payment-options", { cache: "no-store" });
}

export async function fetchDeliverySettings() {
  return request<DeliverySettings>("/api/delivery-settings", { cache: "no-store" });
}

/** updateDeliverySettings saves both district-derived charges from the protected admin panel. */
export async function updateDeliverySettings(deliveryFee: number, outsideDhakaFee: number) {
  return adminRequest<DeliverySettings>("/api/admin/delivery-settings", {
    method: "PUT",
    body: JSON.stringify({ delivery_fee: deliveryFee, outside_dhaka_fee: outsideDhakaFee }),
  });
}

/** Coupon is one admin-defined code. Dates are inclusive Bangladesh dates (YYYY-MM-DD); zero limits mean "no limit". */
export type Coupon = {
  id: number;
  code: string;
  kind: "percent" | "amount";
  value: number;
  max_discount: number;
  min_subtotal: number;
  starts_on: string;
  ends_on: string;
  usage_limit: number;
  per_phone_limit: number;
  active: boolean;
  /** used counts orders that are not cancelled. */
  used: number;
};

/** checkCoupon previews a code's discount on the bag subtotal; placing the order checks it again on the server. */
export async function checkCoupon(code: string, subtotal: number) {
  return request<{ code: string; discount: number }>("/api/coupons/check", { method: "POST", body: JSON.stringify({ code, subtotal }), cache: "no-store" });
}

export async function fetchCoupons() {
  return adminRequest<Coupon[]>("/api/admin/coupons", { cache: "no-store" });
}

/** saveCoupon creates (no id) or edits a coupon and returns it as saved. */
export async function saveCoupon(coupon: Omit<Coupon, "id" | "used">, id?: number) {
  return adminRequest<Coupon>(id ? `/api/admin/coupons/${id}` : "/api/admin/coupons", { method: id ? "PUT" : "POST", body: JSON.stringify(coupon) });
}

/** deleteCoupon removes a coupon no order has used; the server refuses a used one. */
export async function deleteCoupon(id: number) {
  await adminRequest<void>(`/api/admin/coupons/${id}`, { method: "DELETE" });
}

/** createOrder submits one retry-safe checkout attempt and receives its guest access token. */
/** StaffOrder is an order staff took by chat or phone. staff_discount is taka off the frames and needs a reason. */
export type StaffOrder = {
  source: "whatsapp" | "facebook" | "phone";
  customer_name: string;
  customer_phone: string;
  shipping_address: string;
  city: string;
  delivery_note: string;
  expected_delivery_fee: number;
  payment_method: "cash_on_delivery" | "bkash";
  coupon_code?: string;
  expected_discount?: number;
  staff_discount: number;
  discount_reason: string;
  items: { product_id: number; quantity: number }[];
};

/** createStaffOrder places a staff order; the same key never creates a second one. */
export async function createStaffOrder(order: StaffOrder, idempotencyKey: string) {
  return adminRequest<{ id: number; order_number: string; total: number; guest_access_token: string }>("/api/admin/orders", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(order),
  });
}

/** LensPackage is one fixed-price lens type; max_power is hundredths (600 = ±6.00); category_ids is only sent to the owner. */
export type LensPackage = {
  id: number;
  name: string;
  description: string;
  price: number;
  sort_order: number;
  active: boolean;
  max_power: number;
  prescription_required: boolean;
  category_ids?: number[];
};

/** fetchLensPackages lists the enabled lens types that fit one frame. */
export async function fetchLensPackages(slug: string) {
  return request<LensPackage[]>(`/api/products/${encodeURIComponent(slug)}/lens-packages`, { cache: "no-store" });
}

/** saveLensPackage creates (no id) or edits a lens type and returns the owner's full list. */
export async function saveLensPackage(pkg: Omit<LensPackage, "id">, id?: number) {
  return adminRequest<LensPackage[]>(id ? `/api/admin/lens-packages/${id}` : "/api/admin/lens-packages", {
    method: id ? "PUT" : "POST",
    body: JSON.stringify(pkg),
  });
}

type PlacedOrder = {
  id: number;
  order_number: string;
  invoice_number: string;
  customer_name: string;
  customer_phone: string;
  shipping_address: string;
  city: string;
  subtotal: number;
  delivery_fee: number;
  total: number;
  payment_method: string;
  order_status: string;
  guest_access_token: string;
};

/** createOrder sends JSON, or multipart when prescriptions are attached; files maps item index to its file. */
export async function createOrder(payload: OrderPayload, idempotencyKey: string, files: Map<number, File> = new Map()) {
  if (files.size === 0) return createJSONOrder(payload, idempotencyKey);
  const body = new FormData();
  body.set("order", JSON.stringify(payload));
  files.forEach((file, index) => body.set(`prescription_${index}`, file));
  // The browser sets the multipart boundary itself, so no Content-Type header here.
  const response = await fetch(`${API_URL}/api/orders`, { method: "POST", headers: orderHeaders(idempotencyKey), credentials: "include", body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw requestError(response, data, "Request failed");
  return data as PlacedOrder;
}

/** createJSONOrder places a frame-only order. */
async function createJSONOrder(payload: OrderPayload, idempotencyKey: string) {
  return request<{
    id: number;
    order_number: string;
    invoice_number: string;
    customer_name: string;
    customer_phone: string;
    shipping_address: string;
    city: string;
    subtotal: number;
    delivery_fee: number;
    total: number;
    payment_method: string;
    order_status: string;
    guest_access_token: string;
  }>("/api/orders", {
    method: "POST",
    headers: orderHeaders(idempotencyKey),
    credentials: "include",
    body: JSON.stringify(payload),
  });
}

/** orderHeaders adds the shop header the backend needs before it trusts the sign-in cookie, so a signed-in customer's order lands in "My orders"; guests are unaffected. */
function orderHeaders(idempotencyKey: string) {
  return { "Idempotency-Key": idempotencyKey, "X-Requested-With": "bongkey" };
}

/** requestEmailCode sends a short-lived code without exposing it to the browser. */
export async function requestEmailCode(email: string) {
  return request<{ message: string }>("/api/email-otp/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

/** verifyEmailCode exchanges a single-use code for a short-lived email proof. */
export async function verifyEmailCode(email: string, code: string) {
  return request<{ email_proof: string }>("/api/email-otp/verify", {
    method: "POST",
    body: JSON.stringify({ email, code }),
  });
}

/** fetchOrder uses the order-specific guest token without placing it in the URL. */
export async function fetchOrder(id: string, token: string) {
  return request<{
    id: number;
    order_number: string;
    invoice_number: string;
    customer_name: string;
    customer_phone: string;
    shipping_address: string;
    city: string;
    subtotal: number;
    discount: number;
    coupon_code: string;
    delivery_fee: number;
    total: number;
    order_status: string;
    lens_order: boolean;
    pay_in_advance: boolean;
    lens_price_pending: boolean;
    tracking: OrderTracking;
  }>(`/api/orders/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
}

/** PaymentMethod is how the shop receives money and what the customer is told to do. */
export type PaymentMethod = { code: string; enabled: boolean; account_number: string; instructions: string };

/** Payment is one submitted bKash transaction and the owner's review of it. */
export type Payment = {
  id: number;
  order_id: number;
  order_number: string;
  method: string;
  trx_id: string;
  sender_number: string;
  amount: number;
  status: "pending" | "approved" | "rejected";
  reject_reason: string;
  created_at: string;
  reviewed_at: string | null;
  /** other orders that carry the same transaction ID (admin only) */
  used_on_orders?: string[];
};

/** GuestPaymentView says whether the customer can pay now ("yes") or why not, with the number only while payable. */
export type GuestPaymentView = { payable: "yes" | "price_pending" | "not_due" | "off"; method?: PaymentMethod; payments: Payment[]; advance_required: number; amount_paid: number };

/** fetchOrderPayments reads the customer's payment box with the order's guest proof. */
export async function fetchOrderPayments(id: string, token: string) {
  return request<GuestPaymentView>(`/api/orders/${encodeURIComponent(id)}/payments`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
}

/** submitPayment sends the customer's bKash transaction for the owner to check. */
export async function submitPayment(id: string, token: string, body: { trx_id: string; sender_number: string; amount: number }) {
  return request<Payment>(`/api/orders/${encodeURIComponent(id)}/payments`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ method: "bkash", ...body }),
  });
}

/** fetchAdminPayments lists payments for the owner; status "" means all. */
export async function fetchAdminPayments(status: "" | "pending" | "approved" | "rejected" = "pending") {
  return adminRequest<Payment[]>(`/api/admin/payments?status=${status}`, { cache: "no-store" });
}

/** fetchAdminOrderPayments lists one order's payments with reuse warnings. */
export async function fetchAdminOrderPayments(orderId: number) {
  return adminRequest<Payment[]>(`/api/admin/orders/${orderId}/payments`, { cache: "no-store" });
}

/** approvePayment records the money as received after the owner found it in the bKash app. */
export async function approvePayment(id: number) {
  return adminRequest(`/api/admin/payments/${id}/approve`, { method: "POST" });
}

/** rejectPayment closes a payment the owner could not match; the customer sees the reason. */
export async function rejectPayment(id: number, reason: string) {
  return adminRequest(`/api/admin/payments/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) });
}

/** fetchPaymentMethod reads the bKash settings for the owner. */
export async function fetchPaymentMethod(code = "bkash") {
  return adminRequest<PaymentMethod>(`/api/admin/payment-methods/${code}`, { cache: "no-store" });
}

/** savePaymentMethod turns bKash on or off and sets the receiving number and instructions. */
export async function savePaymentMethod(method: PaymentMethod) {
  return adminRequest(`/api/admin/payment-methods/${method.code}`, { method: "PUT", body: JSON.stringify(method) });
}

/** downloadInvoice keeps guest and admin bearer proofs out of URLs. */
export async function downloadInvoice(id: string, token: string, admin = false) {
  const path = admin ? `/api/admin/orders/${encodeURIComponent(id)}` : `/api/orders/${encodeURIComponent(id)}`;
  await downloadFile(`${path}/invoice.pdf`, token, `bongkey-invoice-${id}.pdf`, "Could not download invoice.");
}

/** downloadOrderSlip saves the order slip (not an invoice) the customer gets right after checkout. */
export async function downloadOrderSlip(id: string, token: string) {
  await downloadFile(`/api/orders/${encodeURIComponent(id)}/slip.pdf`, token, `bongkey-order-${id}.pdf`, "Could not download the order slip.");
}

/** downloadFile fetches an authorized file and saves it without putting the token in a URL. */
async function downloadFile(path: string, token: string, filename: string, failure: string) {
  const response = await fetch(`${API_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!response.ok) throw new Error(failure);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Customer is the signed-in shopper (Google or email + password); the session itself lives in an HttpOnly cookie.
 * phone is "01XXXXXXXXX", or "" until the profile is finished. */
export type Customer = { email: string; name: string; phone: string };

/** CustomerOrder is one row of "My orders". */
export type CustomerOrder = { id: number; order_number: string; total: number; order_status: string; created_at: string };

/** customerRequest sends the session cookie and the header the backend's CustomerCSRF check requires. */
function customerRequest<T>(path: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set("X-Requested-With", "bongkey");
  return request<T>(path, { ...options, headers, credentials: "include", cache: "no-store" });
}

/** signInWithGoogle trades the Google ID token for a customer session cookie. */
export function signInWithGoogle(credential: string) {
  return customerRequest<Customer>("/api/customer/google", { method: "POST", body: JSON.stringify({ credential }) });
}

/** fetchCustomer returns the signed-in customer; a 401 means signed out. */
export function fetchCustomer() {
  return customerRequest<Customer>("/api/customer/me");
}

/** signInWithPassword starts a session from an email and password. */
export function signInWithPassword(email: string, password: string) {
  return customerRequest<Customer>("/api/customer/login", { method: "POST", body: JSON.stringify({ email, password }) });
}

/** setCustomerPassword creates an account or resets its password with the proof from the email-code step, then signs in. */
export function setCustomerPassword(emailProof: string, password: string) {
  return customerRequest<Customer>("/api/customer/password", { method: "POST", body: JSON.stringify({ email_proof: emailProof, password }) });
}

/** updateCustomerProfile saves the required name and mobile number. */
export function updateCustomerProfile(name: string, phone: string) {
  return customerRequest<Customer>("/api/customer/profile", { method: "PUT", body: JSON.stringify({ name, phone }) });
}

/** signOutCustomer ends the session on the server and clears the cookie. */
export function signOutCustomer() {
  return customerRequest<unknown>("/api/customer/logout", { method: "POST" });
}

/** fetchCustomerOrders lists orders linked to the signed-in customer. */
export function fetchCustomerOrders() {
  return customerRequest<CustomerOrder[]>("/api/customer/orders");
}

/** fetchLinkCandidates counts earlier guest orders that used the customer's Google email. */
export function fetchLinkCandidates() {
  return customerRequest<{ count: number }>("/api/customer/link-candidates");
}

/** linkEarlierOrders links guest orders whose email and phone both match; the phone travels in the body. */
export function linkEarlierOrders(phone: string) {
  return customerRequest<{ linked: number }>("/api/customer/link", { method: "POST", body: JSON.stringify({ phone }) });
}

/** ProductPresetBoxes are the product boxes that stay the same for many frames; never a price or stock. */
export type ProductPresetBoxes = {
  category_id: number; gender: string; brand_tier: string; frame_type: string; material: string; size: string;
  lens_width: string; bridge_width: string; temple_length: string; low_stock_threshold: number;
};

/** ProductPreset is one named set of boxes. A starter preset may leave some out. */
export type ProductPreset = { id: number; name: string; boxes: Partial<ProductPresetBoxes> };

/** fetchProductPresets lists the presets for the product form. */
export function fetchProductPresets() {
  return adminRequest<ProductPreset[]>("/api/admin/product-presets", { cache: "no-store" });
}

/** saveProductPreset adds a preset or replaces the one with this name, and returns the new list. Owner only. */
export function saveProductPreset(name: string, boxes: ProductPresetBoxes) {
  return adminRequest<ProductPreset[]>("/api/admin/product-presets", { method: "PUT", body: JSON.stringify({ name, boxes }) });
}

/** deleteProductPreset removes a preset and returns the new list. Owner only. */
export function deleteProductPreset(id: number) {
  return adminRequest<ProductPreset[]>(`/api/admin/product-presets/${id}`, { method: "DELETE" });
}

/** fetchAutofillStatus tells whether the server can fill product boxes from photos and notes. */
export function fetchAutofillStatus() {
  return adminRequest<{ enabled: boolean }>("/api/admin/product-autofill", { cache: "no-store" });
}

/** ProductSuggestion is the AI's answer in the form's own box names. said holds what only the note can give, such as the
 * price; told names the boxes the note itself decided. */
export type ProductSuggestion = {
  id: number;
  fields: Record<string, string | number | string[]>;
  said: Record<string, string | number>;
  told: string[];
  warning: string;
};

/** suggestProduct asks the AI about up to 4 uploaded photos of one frame, a note, or both. form holds the boxes as they
 * are now when the note only changes something. */
export function suggestProduct(ask: { photos: string[]; note: string; form?: Record<string, string> }) {
  return adminRequest<ProductSuggestion>("/api/admin/product-autofill", { method: "POST", body: JSON.stringify(ask) });
}

/** speechToText writes down one recording; english turns it into English. The server does not keep the recording. */
export function speechToText(recording: File, english: boolean) {
  return adminUpload<{ text: string }>(`/api/admin/product-voice${english ? "?english=1" : ""}`, recording, "audio");
}

/** LowStockItem is a frame or option at or below the owner's alert level. */
export type LowStockItem = { id: number; root_id: number; name: string; sku: string; color: string; size: string; stock_quantity: number; low_stock_threshold: number };

/** StockChange is one stock history row; order_number is set when an order caused it. */
export type StockChange = { change: number; stock_after: number; reason: string; order_number: string; created_at: string };

/** fetchLowStock lists items at or below their alert level, for the owner. */
export function fetchLowStock() {
  return adminRequest<LowStockItem[]>("/api/admin/stock/low", { cache: "no-store" });
}

/** fetchStockHistory lists one item's latest stock changes, for the owner. */
export function fetchStockHistory(productId: number) {
  return adminRequest<StockChange[]>(`/api/admin/products/${productId}/stock-history`, { cache: "no-store" });
}

function title(value: string) {
  return value
    .replaceAll("_", " ")
    .split(" ")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** toProduct converts server catalog rows, including sellable variants, for storefront views. */
export function toProduct(product: ApiProduct): Product {
  return {
    id: product.id,
    parentProductId: product.parent_product_id,
    sku: product.sku,
    variants: product.variants?.map(toProduct),
    categoryId: product.category_id,
    slug: product.slug,
    name: product.name,
    category: product.category_name || "Eyewear",
    gender: title(product.gender) as Product["gender"],
    frameType: title(product.frame_type),
    brandTier: title(product.brand_tier).replace("Mid Range", "Mid-range") as Product["brandTier"],
    price: product.price,
    oldPrice: product.old_price || undefined,
    size: product.size,
    stockQuantity: product.stock_quantity,
    stockStatus: product.stock_quantity > 0 ? "In stock" : "Out of stock",
    material: product.material,
    color: product.color,
    lensWidth: product.lens_width,
    bridgeWidth: product.bridge_width,
    templeLength: product.temple_length,
    finish: product.material,
    shape: product.frame_type,
    imageTone: "from-[#2a2418] to-[#080808]",
    description: product.description,
    imageUrl: product.image_url,
    tryOnImageUrl: product.try_on_image_url,
    galleryUrls: product.gallery_urls ?? [],
    shapes: product.shapes ?? [],
    lowStockThreshold: product.low_stock_threshold ?? 0,
    isFeatured: product.is_featured,
    isActive: product.is_active,
  };
}

/** assetUrl resolves backend-served upload paths and keeps older absolute image URLs and the site's own files working. */
export function assetUrl(url?: string) {
  if (!url) return "";
  if (url.startsWith("http") || url.startsWith("/images/")) return url;
  return `${API_URL}${url}`;
}

export { API_URL };
