import type { Metadata } from "next";
import { Cormorant_Garamond, Manrope } from "next/font/google";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { CartProvider } from "@/lib/cart";
import { BagPanel } from "@/components/BagPanel";
import { AssistantPill } from "@/components/assistant/AssistantPill";
import { AssistantProvider } from "@/components/assistant/AssistantProvider";
import { ScrollEffects } from "@/components/ScrollEffects";
import { CustomerProvider } from "@/lib/customer";
import { WishlistProvider } from "@/lib/wishlist";
import "./globals.css";

// Manrope (variable) for text and controls; Cormorant Garamond for headings. Both are SIL Open Font License: free for commercial use.
const manrope = Manrope({ subsets: ["latin"], variable: "--font-sans" });
const cormorant = Cormorant_Garamond({ subsets: ["latin"], weight: ["400", "500", "600"], style: ["normal", "italic"], variable: "--font-display" });

export const metadata: Metadata = {
  title: "Bongkey Eyewear",
  description: "Budget to premium eyewear in Bangladesh.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${manrope.variable} ${cormorant.variable}`} suppressHydrationWarning>
      <head>
        {/* Runs before paint: the visitor's saved choice wins; with none, follow the phone or computer setting. */}
        <script dangerouslySetInnerHTML={{ __html: "(function(){var t;try{t=localStorage.getItem('bongkey-theme')}catch(e){}if(t!=='dark'&&t!=='light'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=t})()" }} />
      </head>
      <body>
        <CartProvider>
          <WishlistProvider>
            <CustomerProvider>
              <AssistantProvider>
                <Header />
                <main className="min-h-screen">{children}</main>
                <Footer />
                <BagPanel />
                <AssistantPill />
                <ScrollEffects />
              </AssistantProvider>
            </CustomerProvider>
          </WishlistProvider>
        </CartProvider>
      </body>
    </html>
  );
}
