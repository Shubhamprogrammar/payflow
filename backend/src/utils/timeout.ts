/**
 * Rejects if `promise` does not settle within `timeoutMs`. The timer is always
 * cleared so it never keeps the event loop alive.
 *
 * Note: this bounds how long the *caller* waits; it does not cancel the underlying
 * operation. Never use it to decide that a payment "failed" — a timed-out provider
 * call has an unknown outcome and must be reconciled (see docs/payment-lifecycle.md).
 */
export const withTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
};
