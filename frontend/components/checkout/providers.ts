// browser glue for the payment providers. the server decides whether money moved;
// these only open the provider's own widget and hand its answer back.

interface RazorpaySuccess {
  readonly razorpay_order_id: string;
  readonly razorpay_payment_id: string;
  readonly razorpay_signature: string;
}

interface RazorpayOptions {
  readonly key: string;
  readonly order_id: string;
  readonly amount: number;
  readonly currency: string;
  readonly timeout: number;
  readonly name: string;
  readonly description?: string;
  readonly theme?: { readonly color: string };
  readonly handler: (response: RazorpaySuccess) => void;
  readonly modal: { readonly ondismiss: () => void };
}

interface RazorpayInstance {
  open(): void;
  on(
    event: "payment.failed",
    callback: (response: { error: { description?: string; code?: string } }) => void,
  ): void;
}

export interface StripeElement {
  mount(element: HTMLElement): void;
  destroy(): void;
}

export interface StripeElements {
  create(type: "payment"): StripeElement;
  submit(): Promise<{ error?: { message?: string } }>;
}

export interface StripeInstance {
  elements(options: {
    clientSecret: string;
    appearance?: { theme?: string; variables?: Record<string, string> };
  }): StripeElements;
  confirmPayment(options: {
    elements: StripeElements;
    redirect: "if_required";
    confirmParams: { return_url: string };
  }): Promise<{ error?: { message?: string }; paymentIntent?: { id: string; status: string } }>;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayInstance;
    Stripe?: (publishableKey: string) => StripeInstance;
  }
}

const loading = new Map<string, Promise<void>>();

// adds a <script> once and resolves when it has loaded
export const loadScript = (src: string): Promise<void> => {
  let promise = loading.get(src);
  if (!promise) {
    promise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        loading.delete(src);
        reject(new Error("Could not load the payment window. Check your connection."));
      };
      document.head.appendChild(script);
    });
    loading.set(src, promise);
  }
  return promise;
};

export type RazorpayOutcome =
  | { readonly kind: "paid"; readonly response: RazorpaySuccess }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "dismissed" };

// opens Razorpay Checkout and resolves with what the customer did
export const openRazorpay = async (options: {
  key: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  timeoutSeconds: number;
}): Promise<RazorpayOutcome> => {
  await loadScript("https://checkout.razorpay.com/v1/checkout.js");
  const Razorpay = window.Razorpay;
  if (!Razorpay) throw new Error("Razorpay did not load");
  return new Promise<RazorpayOutcome>((resolve) => {
    let failure: string | null = null;
    const instance = new Razorpay({
      key: options.key,
      order_id: options.orderId,
      amount: options.amountPaise,
      currency: options.currency,
      timeout: options.timeoutSeconds,
      name: "PayFlow",
      description: "Your bazaar order",
      theme: { color: "#2c4bff" },
      handler: (response) => resolve({ kind: "paid", response }),
      modal: {
        // a failed try keeps the modal open; closing it reports the last failure
        ondismiss: () =>
          resolve(failure ? { kind: "failed", message: failure } : { kind: "dismissed" }),
      },
    });
    instance.on("payment.failed", (response) => {
      failure = response.error.description ?? "The payment was declined";
    });
    instance.open();
  });
};

export const loadStripe = async (publishableKey: string): Promise<StripeInstance> => {
  await loadScript("https://js.stripe.com/v3");
  if (!window.Stripe) throw new Error("Stripe did not load");
  return window.Stripe(publishableKey);
};
