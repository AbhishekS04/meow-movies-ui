// Captures the original Error out-of-band so server.ts can recover the stack
// when h3 has already swallowed the throw into a generic 500 Response.
import { AsyncLocalStorage } from "node:async_hooks";

type CaptureSlot = { error?: unknown; at: number };
const requestErrorStorage = new AsyncLocalStorage<CaptureSlot>();

let lastCapturedError: { error: unknown; at: number } | undefined;
let hooksRegistered = false;
const TTL_MS = 5_000;

function record(error: unknown) {
  const slot = requestErrorStorage.getStore();
  if (slot) {
    slot.error = error;
    slot.at = Date.now();
    return;
  }
  lastCapturedError = { error, at: Date.now() };
}

export function runWithErrorCapture<T>(fn: () => T): T {
  return requestErrorStorage.run({ at: Date.now() }, fn);
}

function registerProcessHooks() {
  if (hooksRegistered) return;
  hooksRegistered = true;

  if (typeof globalThis.addEventListener === "function") {
    globalThis.addEventListener("error", (event) => record((event as ErrorEvent).error ?? event));
    globalThis.addEventListener("unhandledrejection", (event) =>
      record((event as PromiseRejectionEvent).reason),
    );
  }

  if (typeof process !== "undefined" && typeof process.on === "function") {
    process.on("unhandledRejection", (reason) => {
      record(reason);
      console.error(
        JSON.stringify({
          level: "error",
          event: "unhandledRejection",
          message: reason instanceof Error ? reason.message : String(reason),
          ts: new Date().toISOString(),
        }),
      );
    });
    process.on("uncaughtExceptionMonitor", (err) => {
      record(err);
      console.error(
        JSON.stringify({
          level: "error",
          event: "uncaughtException",
          message: err.message,
          ts: new Date().toISOString(),
        }),
      );
    });
  }
}

registerProcessHooks();

export function consumeLastCapturedError(): unknown {
  const slot = requestErrorStorage.getStore();
  if (slot && slot.error !== undefined) {
    const err = slot.error;
    slot.error = undefined;
    return err;
  }
  if (!lastCapturedError) return undefined;
  if (Date.now() - lastCapturedError.at > TTL_MS) {
    lastCapturedError = undefined;
    return undefined;
  }
  const { error } = lastCapturedError;
  lastCapturedError = undefined;
  return error;
}
