"use client";

import { Mail, MessageCircle, Phone, Truck } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandLogo } from "@/components/BrandLogo";
import { whatsAppLink, whatsAppNumber } from "@/lib/whatsapp";

const columns = [
  { title: "Shop", links: [["All eyewear", "/products"], ["Eyeglasses", "/products?type=eyeglasses"], ["Sunglasses", "/products?type=sunglasses"], ["Men", "/products?gender=men"], ["Women", "/products?gender=women"]] },
  { title: "Shop by shape", links: [["Round", "/products?shape=round"], ["Cat-eye", "/products?shape=cat_eye"], ["Square", "/products?shape=square"], ["Rectangle", "/products?shape=rectangle"], ["Aviator", "/products?shape=aviator"]] },
  { title: "Help", links: [["Track your order", "/track"], ["Returns & exchanges", "/return-policy"], ["Make a return request", "/return-request"], ["Your bag", "/cart"], ["Wishlist", "/wishlist"]] },
];

// Contact details and social pages come from settings; an empty one is not shown, so no link ever leads nowhere.
const phone = process.env.NEXT_PUBLIC_SHOP_PHONE ?? "";
const email = process.env.NEXT_PUBLIC_SHOP_EMAIL ?? "";
const socials = [
  { name: "Facebook", url: process.env.NEXT_PUBLIC_FACEBOOK_URL, icon: <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" /> },
  { name: "Instagram", url: process.env.NEXT_PUBLIC_INSTAGRAM_URL, icon: <><rect x="2" y="2" width="20" height="20" rx="5" /><circle cx="12" cy="12" r="4" /><path d="M17.5 6.5h.01" /></> },
  { name: "YouTube", url: process.env.NEXT_PUBLIC_YOUTUBE_URL, icon: <><rect x="2" y="5" width="20" height="14" rx="4" /><path d="m10 9 5 3-5 3z" /></> },
  { name: "TikTok", url: process.env.NEXT_PUBLIC_TIKTOK_URL, icon: <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5" /> },
].filter((social) => social.url);

/** Footer lists the shop's pages, contact details and payment choices. It shows on shop pages only and never links to
 * the admin or to a customer's account. */
export function Footer() {
  if (usePathname().startsWith("/admin")) return null;
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <Link aria-label="Bongkey home" href="/"><BrandLogo /></Link>
          <p className="footer-description">Eyeglasses and sunglasses with prescription lenses, delivered across Bangladesh.</p>
          {socials.length > 0 ? (
            <ul className="footer-social" aria-label="Follow us">
              {socials.map((social) => (
                <li key={social.name}><a aria-label={social.name} href={social.url} target="_blank" rel="noopener noreferrer">
                  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{social.icon}</svg>
                </a></li>
              ))}
            </ul>
          ) : null}
        </div>
        {columns.map((column) => (
          <nav key={column.title} aria-label={column.title}>
            <h2>{column.title}</h2>
            <ul className="footer-links">
              {column.links.map(([label, href]) => <li key={href}><Link href={href}>{label}</Link></li>)}
            </ul>
          </nav>
        ))}
        <div className="footer-contact">
          <h2>Need help?</h2>
          <ul className="footer-links">
            {phone ? <li><a href={`tel:${phone}`}><Phone aria-hidden="true" size={16} />{phone}</a></li> : null}
            {whatsAppNumber ? <li><a href={whatsAppLink("Hi Bongkey, I need some help.")} target="_blank" rel="noopener noreferrer"><MessageCircle aria-hidden="true" size={16} />WhatsApp</a></li> : null}
            {email ? <li><a href={`mailto:${email}`}><Mail aria-hidden="true" size={16} />{email}</a></li> : null}
          </ul>
          <Link className="footer-track" href="/track"><Truck aria-hidden="true" size={18} />Track your order</Link>
        </div>
      </div>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} Bongkey. All rights reserved.</span>
        <span className="footer-pay">We accept <strong>Cash on delivery</strong> <strong>bKash</strong></span>
      </div>
    </footer>
  );
}
