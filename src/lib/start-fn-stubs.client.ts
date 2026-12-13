/**
 * Client-only replacement for @tanstack/start-fn-stubs.
 *
 * The mobile build is a plain Vite SPA with no TanStack Start compiler, so the
 * package's runtime fallback would pick `.server()` implementations and call
 * into AsyncLocalStorage. Server functions run locally in this bundle, so the
 * isomorphic helpers must always resolve to their client branch.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

type StubFn = (...args: any[]) => any;

export function createIsomorphicFn(): any {
  let clientImpl: StubFn | undefined;

  const fn = (...args: any[]) => (clientImpl ? clientImpl(...args) : undefined);

  const chain = Object.assign(fn, {
    client: (impl: StubFn) => {
      clientImpl = impl;
      return chain;
    },
    server: (_impl: StubFn) => chain,
  });

  return chain;
}

export const createClientOnlyFn = <T extends StubFn>(fn: T): T => fn;

export const createServerOnlyFn =
  <T extends StubFn>(_fn: T): StubFn =>
  () =>
    undefined;
