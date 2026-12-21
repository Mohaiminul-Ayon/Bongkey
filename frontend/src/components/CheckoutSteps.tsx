import Link from "next/link";

// The Bag is the only step a shopper can go back to: a placed order never returns to checkout.
const steps = [{ label: "Bag", href: "/cart" }, { label: "Checkout" }, { label: "Payment" }];

type CheckoutStepsProps = { current: 1 | 2 | 3 };

/** CheckoutSteps shows where the shopper is in the bag → checkout → payment flow. */
export function CheckoutSteps({ current }: CheckoutStepsProps) {
  return (
    <ol aria-label="Checkout progress" className="checkout-steps">
      {steps.map(({ label, href }, index) => {
        const done = index + 1 < current;
        const name = <><i>{done ? "✓" : index + 1}</i>{label}</>;
        return (
          <li key={label} aria-current={index + 1 === current ? "step" : undefined} data-done={done || undefined}>
            {href && current === 2 ? <Link href={href}>{name}</Link> : name}
          </li>
        );
      })}
    </ol>
  );
}
