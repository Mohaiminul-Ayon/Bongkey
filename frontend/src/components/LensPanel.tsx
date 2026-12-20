"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronRight, Eye, KeyRound, MessageSquareText, Monitor, PhoneCall, Upload, X } from "lucide-react";
import { checkLensQuote, fetchLensPackages, requestCallback, type LensPackage } from "@/lib/api";
import { PageBridge, type LensControl } from "@/lib/assistant/pageBridge";
import { useCustomer } from "@/lib/customer";
import { formatPower, lensFromPackage, lensPrice, lensPriceKnown, maxLensRequest, normalizeLensCode, sphOptions, type CartLens } from "@/lib/lens";
import { acceptedPrescriptionTypes, keepPrescription, prescriptionProblem } from "@/lib/prescriptionFiles";
import { formatPrice } from "@/lib/products";
import { whatsAppLink, whatsAppNumber } from "@/lib/whatsapp";

type Step = "type" | "package" | "power" | "custom" | "code" | "review";
type Power = "no_power" | "with_power";
type TypeKind = Power | "custom" | "code";

const titles: Record<Step, string> = {
  type: "Choose lens type",
  package: "Choose your lens",
  power: "Your eye power",
  custom: "Talk to us about your lens",
  code: "Enter your lens code",
  review: "Review your glasses",
};

// The step bar shows three stages; picking the lens, the eye power and a custom request all belong to "Your lens".
const stages = ["Lens type", "Your lens", "Review"];
const stageOf: Record<Step, number> = { type: 0, package: 1, power: 1, custom: 1, code: 1, review: 2 };

const cardClass = "group flex w-full items-center gap-4 rounded-[2px] border border-[var(--border)] bg-[var(--surface)] p-4 text-left transition-colors hover:border-[var(--foreground)]";
const iconButtonClass = "grid size-11 shrink-0 place-items-center rounded-full transition-colors hover:bg-[var(--surface-raised)]";

type LensPanelProps = {
  /** slug of the frame shown, used to load the lens types that fit it */
  slug: string;
  /** productName names the frame in WhatsApp messages */
  productName: string;
  /** framePrice is the selected frame option's price, for the total */
  framePrice: number;
  /** onAdd puts the frame in the bag with this lens; frame only is the product page's own button */
  onAdd: (lens: CartLens) => void;
  /** onClose hides the panel without adding anything */
  onClose: () => void;
  /** initialPowers are powers the shop assistant heard, as hundredths text; they fill the power step for the customer to check. */
  initialPowers?: { right?: string; left?: string };
};

/** LensPanel walks the shopper through lens type, lens package, eye power with the prescription file and a review,
 * one step at a time, over the product page. A custom lens starts as a call-back request; after the call, staff send a
 * lens code whose agreed lens and price go in the bag. */
export function LensPanel({ slug, productName, framePrice, onAdd, onClose, initialPowers }: LensPanelProps) {
  const [packages, setPackages] = useState<LensPackage[] | null>(null);
  const [steps, setSteps] = useState<Step[]>(["type"]);
  const [power, setPower] = useState<Power>("no_power");
  const [selected, setSelected] = useState<LensPackage | null>(null);
  // "" = not chosen yet, "unsure" = customer is not sure, otherwise hundredths as text.
  const [sphRight, setSphRight] = useState("");
  const [sphLeft, setSphLeft] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const { customer } = useCustomer();
  // The call-back form starts from a signed-in customer's profile; a guest types both.
  const [request, setRequest] = useState("");
  const [name, setName] = useState(customer?.name ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [callback, setCallback] = useState<"idle" | "sending" | "sent">("idle");
  const [callbackError, setCallbackError] = useState("");
  // code is what the shopper typed; quote is the lens the server confirmed for it on this frame.
  const [code, setCode] = useState("");
  const [quote, setQuote] = useState<CartLens | null>(null);
  const [codeState, setCodeState] = useState<"idle" | "checking">("idle");
  const [codeError, setCodeError] = useState("");
  // The profile loads after the panel opens; fill only what the shopper has not typed.
  useEffect(() => {
    if (!customer) return;
    setName((current) => current || customer.name);
    setPhone((current) => current || customer.phone);
  }, [customer]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const step = steps[steps.length - 1];
  const stage = stageOf[step];

  useEffect(() => {
    let active = true;
    fetchLensPackages(slug)
      .then((list) => { if (active) setPackages(list); })
      .catch(() => { if (active) setPackages([]); });
    return () => { active = false; };
  }, [slug]);

  // The panel owns one browser history entry, so the phone's Back button closes it instead of leaving the page.
  useEffect(() => {
    if (!window.history.state?.lensPanel) window.history.pushState({ ...window.history.state, lensPanel: true }, "");
    const onPop = () => onClose();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") window.history.back(); };
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);
    const opener = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      opener?.focus();
    };
    // onClose is the parent's state setter wrapper; re-running on its identity would push extra history entries.
  }, []);

  // Moving focus to each step's heading tells screen readers the step changed.
  useEffect(() => { headingRef.current?.focus(); }, [step]);

  const go = (next: Step) => setSteps((list) => [...list, next]);
  const back = () => setSteps((list) => list.slice(0, -1));
  const close = () => window.history.back();
  const parse = (value: string) => (value === "unsure" || value === "" ? null : Number(value));

  const noPowerList = packages?.filter((pkg) => !pkg.prescription_required) ?? [];
  const listFor = (kind: Power) => (kind === "no_power" ? noPowerList : packages ?? []);

  // pick selects one lens and moves on; power lenses need both eye powers first.
  function pick(pkg: LensPackage, kind: Power) {
    setQuote(null);
    setSelected(pkg);
    // Only listed powers are prefilled, so a bad link can never select a value the list does not offer.
    const known = (value?: string) => (value !== undefined && sphOptions.includes(Number(value)) ? value : "");
    setSphRight(kind === "with_power" ? known(initialPowers?.right) : "");
    setSphLeft(kind === "with_power" ? known(initialPowers?.left) : "");
    setFile(null);
    go(kind === "with_power" ? "power" : "review");
  }

  // Powers the assistant heard mean a prescription lens: skip the type question once the lenses have loaded.
  const startedWithPowers = useRef(false);
  useEffect(() => {
    if (startedWithPowers.current || !packages?.length || step !== "type") return;
    if (!sphOptions.includes(Number(initialPowers?.right)) && !sphOptions.includes(Number(initialPowers?.left))) return;
    startedWithPowers.current = true;
    chooseType("with_power");
    // chooseType is recreated every render; the ref makes this run once per panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packages, step, initialPowers]);

  // chooseType starts the call-back request or opens the lens list (skipped when only one lens fits).
  function chooseType(kind: TypeKind) {
    if (kind === "custom") return go("custom");
    if (kind === "code") return go("code");
    setPower(kind);
    const list = listFor(kind);
    if (list.length === 1) pick(list[0], kind);
    else go("package");
  }

  const choice: CartLens | null = quote ?? (selected ? lensFromPackage(selected, power, parse(sphRight), parse(sphLeft)) : null);
  const withPower = choice?.kind === "package" && power === "with_power";

  // checkCode asks the server what the code stands for on this frame, then shows it for review.
  async function checkCode(value = code) {
    setCodeState("checking");
    setCodeError("");
    try {
      const found = await checkLensQuote(normalizeLensCode(value), slug);
      setQuote({ kind: "custom", code: found.code, description: found.description, price: found.price });
      go("review");
    } catch (reason) {
      setCodeError(reason instanceof Error ? reason.message : "Could not check the code. Please try again.");
    } finally {
      setCodeState("idle");
    }
  }

  // chooseFile keeps one prescription for this lens after a size check; the server checks the content again.
  function chooseFile(next: File | undefined) {
    const problem = next ? prescriptionProblem(next) : "";
    setFileError(problem);
    if (!problem) setFile(next ?? null);
    if (!problem && next) bridge?.notify(`The customer attached a prescription file named "${next.name}" in the lens panel.`);
  }

  // addToBag remembers the prescription for checkout under the same line the cart creates, then adds the pair.
  function addToBag(lens: CartLens) {
    if (withPower) keepPrescription(slug, lens, file ?? undefined);
    onAdd(lens);
    close();
  }

  // sendCallback saves the request for staff; the shopper stays on the page and nothing goes in the bag.
  async function sendCallback() {
    setCallback("sending");
    setCallbackError("");
    try {
      await requestCallback({ name: name.trim(), phone: phone.trim(), product_slug: slug, message: request.trim() });
      setCallback("sent");
    } catch (reason) {
      setCallback("idle");
      setCallbackError(reason instanceof Error ? reason.message : "Could not send your request. Please try again.");
    }
  }
  const callbackReady = request.trim().length >= 5 && name.trim().length >= 2 && /^(?:\+?88)?01[3-9]\d{8}$/.test(phone.replace(/[\s-]/g, ""));

  // A lens type with no lenses for this frame is hidden; the tags state facts, not sales claims.
  const typeOptions = [
    { kind: "with_power" as const, icon: Eye, title: "With power", tag: "Prescription", hint: "Made to your eye prescription. Upload it here or at checkout.", count: packages?.length ?? 0 },
    { kind: "no_power" as const, icon: Monitor, title: "Without power", tag: "No prescription", hint: "Zero power lenses for screens, style or sun.", count: noPowerList.length },
    { kind: "custom" as const, icon: MessageSquareText, title: "Customized lens", tag: "We call you", hint: "High or complex power, progressive or special needs. Tell us and we call or chat with you.", count: 1 },
    { kind: "code" as const, icon: KeyRound, title: "I have a lens code", tag: "From our team", hint: "After your call or chat we send a code with your agreed lens and price. Enter it here.", count: 1 },
  ].filter((option) => option.count > 0);

  // 129 powers: the phone's own picker scrolls a list this long better than a custom menu.
  const powerSelect = (label: string, value: string, set: (value: string) => void) => (
    <label className="grid gap-1 text-sm font-semibold">{label}
      <select className="product-select" value={value} onChange={(event) => set(event.target.value)} required>
        <option value="">Choose</option>
        <option value="unsure">Not sure</option>
        {sphOptions.map((sph) => <option key={sph} value={sph}>{formatPower(sph)}</option>)}
      </select>
    </label>
  );

  const footer: Partial<Record<Step, { label: string; ready: boolean; action: () => void }>> = {
    power: { label: "Continue", ready: sphRight !== "" && sphLeft !== "", action: () => go("review") },
    code: { label: codeState === "checking" ? "Checking..." : "Check code", ready: normalizeLensCode(code).length === 10 && codeState === "idle", action: () => void checkCode() },
    ...(callback === "sent" ? {} : { custom: { label: callback === "sending" ? "Sending..." : "Request a call", ready: callbackReady && callback === "idle", action: () => void sendCallback() } }),
    review: { label: "Add to bag", ready: choice !== null, action: () => { if (choice) addToBag(choice); } },
  };
  const action = footer[step];

  // The shop assistant acts through the same functions as the buttons, so it can never skip a check the customer
  // would meet. Each action returns a problem to say, or null when it worked.
  const bridge = useContext(PageBridge);
  const uploadRef = useRef<HTMLLabelElement>(null);
  const control: LensControl = {
    read: () => ({
      step, title: titles[step],
      options: step === "type" ? typeOptions.map((option) => ({ id: option.kind, name: option.title, note: option.hint }))
        : step === "package" ? listFor(power).map((pkg) => ({ id: String(pkg.id), name: pkg.name, price: pkg.price, note: `Frame + lens ${formatPrice(framePrice + pkg.price)}` }))
        : [],
      lens: choice ? { name: choice.kind === "custom" ? choice.description : choice.name, price: choice.price } : undefined,
      right_eye: step === "power" || step === "review" ? (sphRight === "unsure" ? "Not sure" : sphRight ? formatPower(Number(sphRight)) : "not chosen") : undefined,
      left_eye: step === "power" || step === "review" ? (sphLeft === "unsure" ? "Not sure" : sphLeft ? formatPower(Number(sphLeft)) : "not chosen") : undefined,
      prescription_file: file?.name,
      problem: (step === "power" ? fileError : step === "code" ? codeError : step === "custom" ? callbackError : "") || undefined,
      next: action ? { label: action.label, ready: action.ready } : undefined,
    }),
    chooseType: (kind) => {
      if (step !== "type") return "The lens type was already chosen. Use back first.";
      if (!typeOptions.some((option) => option.kind === kind)) return "That lens type is not offered for this frame.";
      chooseType(kind);
      return null;
    },
    chooseLens: (id) => {
      if (step !== "package") return "The lens list is not on screen.";
      const pkg = listFor(power).find((item) => String(item.id) === id);
      if (!pkg) return "No lens with that id. Read the panel for the ids.";
      pick(pkg, power);
      return null;
    },
    setPowers: (right, left) => {
      if (step !== "power") return "The eye power step is not on screen.";
      const value = (power?: number | "unsure") => power === "unsure" ? "unsure" : power === undefined ? undefined : sphOptions.includes(Math.round(power * 100)) ? String(Math.round(power * 100)) : null;
      const [r, l] = [value(right), value(left)];
      if (r === null || l === null) return "That eye power is not possible. Powers go from -20.00 to +12.00 in 0.25 steps.";
      if (r !== undefined) setSphRight(r);
      if (l !== undefined) setSphLeft(l);
      return null;
    },
    enterCode: (value) => {
      if (step !== "code") return "The lens code step is not on screen. Choose the lens code type first.";
      if (normalizeLensCode(value).length !== 10) return "A lens code has 10 letters and numbers.";
      setCode(value);
      void checkCode(value);
      return null;
    },
    next: () => {
      if (!action) return "There is no next button on this step.";
      if (!action.ready) return step === "power" ? "Both eye powers are needed first (or Not sure)." : step === "custom" ? "The customer must type their request, name and mobile number themselves." : "This step is not complete yet.";
      action.action();
      return null;
    },
    back: () => {
      if (steps.length < 2) return "This is already the first step.";
      back();
      return null;
    },
    showUpload: () => {
      if (step !== "power") return "The upload box is on the eye power step.";
      uploadRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      uploadRef.current?.querySelector("input")?.focus();
      return null;
    },
  };
  // Refreshed every render so the assistant always acts on the current step; cleared when the panel closes.
  useEffect(() => { if (bridge) bridge.lens.current = control; });
  useEffect(() => () => { if (bridge) bridge.lens.current = null; }, [bridge]);

  return (
    <div className="fixed inset-0 z-50 bg-black/60" onClick={close}>
      <div role="dialog" aria-modal="true" aria-labelledby="lens-panel-title" onClick={(event) => event.stopPropagation()}
        className="lens-panel absolute inset-x-0 bottom-0 flex max-h-[92vh] flex-col rounded-t-lg bg-[var(--background)] sm:inset-y-0 sm:left-auto sm:max-h-none sm:w-[480px] sm:rounded-none">
        <header className="flex items-center gap-1 px-2 py-2">
          {steps.length > 1
            ? <button type="button" onClick={back} className={iconButtonClass} aria-label="Back to the previous step"><ArrowLeft aria-hidden="true" className="size-5" /></button>
            : <span aria-hidden="true" className="w-2" />}
          <h2 id="lens-panel-title" ref={headingRef} tabIndex={-1} className="display flex-1 text-[22px] leading-tight outline-none">{titles[step]}</h2>
          <button type="button" onClick={close} className={iconButtonClass} aria-label="Close lens choice"><X aria-hidden="true" className="size-5" /></button>
        </header>

        <ol aria-label="Steps" className="grid grid-cols-3 border-b border-[var(--border)]">
          {stages.map((label, index) => {
            const done = index < stage;
            const current = index === stage;
            return (
              <li key={label} aria-current={current ? "step" : undefined}
                className={`-mb-px flex items-center justify-center gap-2 border-b-2 px-1 py-3 text-[11px] font-medium uppercase tracking-[.1em] ${current ? "border-[var(--foreground)] text-[var(--foreground)]" : "border-transparent text-[var(--muted)]"}`}>
                <span className={`grid size-5 shrink-0 place-items-center rounded-full text-[11px] tracking-normal ${done || current ? "bg-[var(--foreground)] text-[var(--inverse)]" : "border border-[var(--border)]"}`}>
                  {done ? <Check aria-hidden="true" className="size-3" strokeWidth={3} /> : index + 1}
                </span>
                {label}{done ? <span className="sr-only"> (done)</span> : null}
              </li>
            );
          })}
        </ol>

        <div className="grid flex-1 content-start gap-3 overflow-y-auto p-4">
          {step === "type" && packages === null ? <p className="text-sm" role="status">Loading lens types...</p> : null}
          {step === "type" && packages !== null ? typeOptions.map(({ kind, icon: Icon, title, tag, hint }) => (
            <button key={kind} type="button" onClick={() => chooseType(kind)} className={cardClass}>
              <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--surface-raised)]"><Icon aria-hidden="true" className="size-5" strokeWidth={1.6} /></span>
              <span className="grid flex-1 gap-1">
                <span className="flex flex-wrap items-center gap-2"><strong className="text-base font-semibold">{title}</strong><span className="pill">{tag}</span></span>
                <span className="text-sm text-[var(--muted)]">{hint}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-[var(--muted)] transition-transform group-hover:translate-x-1" />
            </button>
          )) : null}

          {step === "package" ? listFor(power).map((pkg) => (
            <button key={pkg.id} type="button" onClick={() => pick(pkg, power)} className={`${cardClass} flex-col !items-stretch !gap-3`}>
              <span className="flex items-center justify-between gap-3">
                <strong className="text-base font-semibold">{pkg.name}</strong>
                <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-[var(--muted)] transition-transform group-hover:translate-x-1" />
              </span>
              {pkg.description ? (
                <span className="grid gap-1.5 text-sm text-[var(--muted)]">
                  {pkg.description.split("\n").map((line) => (
                    <span key={line} className="flex items-start gap-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--foreground)]" />{line}</span>
                  ))}
                </span>
              ) : null}
              <span className="flex items-end justify-between gap-3 border-t border-[var(--border)] pt-3">
                <span className="text-sm text-[var(--muted)]">Lens +{formatPrice(pkg.price)}</span>
                <span className="grid justify-items-end">
                  <span className="text-xs uppercase tracking-[.12em] text-[var(--muted)]">Frame + lens</span>
                  <strong className="text-lg font-semibold">{formatPrice(framePrice + pkg.price)}</strong>
                </span>
              </span>
            </button>
          )) : null}

          {step === "power" && selected ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                {powerSelect("Right eye power (SPH)", sphRight, setSphRight)}
                {powerSelect("Left eye power (SPH)", sphLeft, setSphLeft)}
              </div>
              <p className="text-sm text-[var(--muted)]">Pick &quot;Not sure&quot; if you don&apos;t know; we read it from your prescription. The fixed price covers powers up to ±{formatPower(selected.max_power).replace("+", "")}.</p>
              <label ref={uploadRef} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); chooseFile(event.dataTransfer.files?.[0]); }}
                className={`flex cursor-pointer items-center gap-3 rounded-[2px] border border-dashed p-4 text-sm transition-colors focus-within:border-[var(--foreground)] ${file ? "border-[var(--foreground)]" : "border-[var(--border)] hover:border-[var(--foreground)]"}`}>
                <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--surface-raised)]">
                  {file ? <Check aria-hidden="true" className="size-5" /> : <Upload aria-hidden="true" className="size-5" strokeWidth={1.6} />}
                </span>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <strong className="truncate font-semibold">{file ? file.name : "Upload your prescription"}</strong>
                  <span className="text-[var(--muted)]">{file ? "Tap to choose another file." : "Drop it here or tap to choose: PDF or a clear photo, up to 5 MB. You can also add it at checkout."}</span>
                </span>
                <input type="file" className="sr-only" accept={acceptedPrescriptionTypes} onChange={(event) => chooseFile(event.target.files?.[0])} />
              </label>
              {fileError ? <p role="alert" className="text-sm text-red-700">{fileError}</p> : null}
            </>
          ) : null}

          {step === "custom" && callback === "sent" ? (
            <div role="status" className="grid justify-items-center gap-3 rounded-[2px] border border-[var(--border)] p-6 text-center">
              <span className="grid size-12 place-items-center rounded-full bg-[var(--surface-raised)]"><PhoneCall aria-hidden="true" className="size-5" /></span>
              <strong className="text-base font-semibold">Thanks, {name.trim()}. We will call you soon.</strong>
              <span className="text-sm text-[var(--muted)]">Our team calls {phone.trim()} to talk through your lens and the price. Nothing is added to your bag and you pay nothing yet. When you agree, we send you a lens code to order with.</span>
            </div>
          ) : null}
          {step === "custom" && callback !== "sent" ? (
            <>
              <label className="grid gap-1 text-sm font-semibold">Describe your lens needs
                <textarea className="product-select min-h-28 font-normal" maxLength={maxLensRequest} value={request} onChange={(event) => setRequest(event.target.value)}
                  placeholder="e.g. -8.50 both eyes, thin and light lens, anti-glare. Or: progressive for reading and distance." />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-sm font-semibold">Your name
                  <input className="product-select font-normal" autoComplete="name" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
                </label>
                <label className="grid gap-1 text-sm font-semibold">Mobile number
                  <input className="product-select font-normal" type="tel" inputMode="tel" autoComplete="tel" placeholder="01XXXXXXXXX" value={phone} onChange={(event) => setPhone(event.target.value)} />
                </label>
              </div>
              <p className="text-sm text-[var(--muted)]">Our team calls you to understand your lens and tell you the price. When you agree, we send you a lens code to order with; nothing is ordered before that.</p>
              {callbackError ? <p role="alert" className="text-sm text-red-700">{callbackError}</p> : null}
            </>
          ) : null}

          {step === "code" ? (
            <>
              <label className="grid gap-1 text-sm font-semibold">Lens code
                <input className="product-select font-normal uppercase tracking-[.2em]" autoComplete="off" autoCapitalize="characters" maxLength={16} placeholder="LQ7K3P9XAB"
                  value={code} onChange={(event) => setCode(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && normalizeLensCode(code).length === 10) void checkCode(); }} />
              </label>
              <p className="text-sm text-[var(--muted)]">The code works once, with the mobile number you gave us, until the date we told you.</p>
              {codeError ? <p role="alert" className="text-sm text-red-700">{codeError}</p> : null}
            </>
          ) : null}

          {step === "review" && choice ? (
            <>
              <dl className="grid gap-3 rounded-[2px] border border-[var(--border)] p-4 text-sm">
                <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">Frame: {productName}</dt><dd>{formatPrice(framePrice)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">Lens: {choice.kind === "package" ? `${choice.name} · ${choice.power === "no_power" ? "no power" : "with power"}` : `Custom lens (${choice.code}): ${choice.description}`}</dt>
                  <dd>{formatPrice(lensPrice(choice))}</dd></div>
                {withPower ? <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">Prescription</dt><dd className="min-w-0 truncate">{file ? file.name : "Add at checkout"}</dd></div> : null}
                <div className="flex items-baseline justify-between gap-3 border-t border-[var(--border)] pt-3 font-semibold"><dt>Total</dt>
                  <dd className="text-xl">{formatPrice(framePrice + lensPrice(choice))}</dd></div>
              </dl>
              {choice.kind === "package" && !lensPriceKnown(choice) ? (
                <p role="status" className="info-note">{sphRight === "unsure" || sphLeft === "unsure" ? "We'll read the power from your prescription" : "Your power is above the fixed-price range, so the lens costs extra"}. We&apos;ll call you with the final price before you pay anything.</p>
              ) : null}
              <p className="info-note">Lens orders are paid in full by bKash before we make the lenses (no cash on delivery). Lenses are made for you and can&apos;t be returned; the frame can still be exchanged.</p>
            </>
          ) : null}

          {whatsAppNumber && step === "custom" ? (
            <a className="site-button button-secondary w-full" target="_blank" rel="noopener noreferrer"
              href={whatsAppLink(`Hi Bongkey, I'm looking at ${productName} and need a customized lens.${request.trim() ? ` My needs: ${request.trim()}` : ""}`)}>Prefer chat? Message us on WhatsApp</a>
          ) : null}
          {whatsAppNumber && step !== "review" && step !== "custom" ? (
            <p className="text-sm text-[var(--muted)]">Not sure which lens? <a className="font-semibold text-[var(--foreground)] underline underline-offset-4" target="_blank" rel="noopener noreferrer"
              href={whatsAppLink(`Hi Bongkey, I'm looking at ${productName}. Which lens should I choose?`)}>Ask us on WhatsApp</a></p>
          ) : null}
        </div>

        {action ? (
          <footer className="border-t border-[var(--border)] p-4">
            <button type="button" disabled={!action.ready} onClick={action.action} className="site-button button-primary w-full">{action.label}</button>
          </footer>
        ) : null}
      </div>
    </div>
  );
}
