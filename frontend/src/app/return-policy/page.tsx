import type { Metadata } from "next";
import Link from "next/link";
import { PolicySections } from "@/components/PolicySections";

export const metadata: Metadata = { title: "Return & exchange policy · Bongkey" };

/** ReturnPolicyPage is the plain-language return, exchange and refund policy linked from the footer, account,
 * checkout and payment pages. The owner writes it in Admin, Settings. */
export default function ReturnPolicyPage() {
  return (
    <section className="store-flow store-flow--narrow grid gap-8">
      <div className="grid gap-3">
        <h1>Return &amp; exchange policy</h1>
        <p className="text-[var(--muted)]">Short and simple: what you can exchange or return, for how long, and who pays the courier.</p>
      </div>
      <PolicySections />
      <div className="border-t border-[var(--border)] pt-6">
        <Link href="/return-request" className="site-button button-primary">Request a return or exchange</Link>
      </div>
    </section>
  );
}
