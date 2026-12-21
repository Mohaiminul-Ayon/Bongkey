import { useShop } from "@/lib/shop";

/** useWhatsApp returns a function that opens a chat with the shop with the given first message already typed, or null
 * while the owner has set no WhatsApp number. */
export function useWhatsApp() {
  const digits = (useShop()?.contact.whatsapp ?? "").replace(/\D/g, "");
  if (!digits) return null;
  // wa.me needs the international form, so a local number (01XXXXXXXXX) is converted.
  const number = digits.startsWith("0") ? `88${digits}` : digits;
  return (text: string) => `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

/** whatsAppLinkTo opens a chat with a customer's local number (01XXXXXXXXX), for staff replying to a request. */
export function whatsAppLinkTo(localNumber: string, text: string) {
  return `https://wa.me/88${localNumber.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
}
