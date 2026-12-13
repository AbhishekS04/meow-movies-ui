/**
 * Mobile/static replacement for @tanstack/react-start.
 *
 * The mobile bundle has no TanStack Start server, so server functions execute
 * their handlers in the browser. Everything else is re-exported unchanged.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

export * from "@tanstack/react-start-original";

type ServerFnOptions = {
  method?: "GET" | "POST";
  inputValidator?: any;
};

async function validate(validator: any, data: unknown): Promise<unknown> {
  if (!validator) return data;
  if (validator["~standard"]?.validate) {
    const result = await validator["~standard"].validate(data);
    if (result.issues) throw new Error(JSON.stringify(result.issues, undefined, 2));
    return result.value;
  }
  if (typeof validator.parse === "function") return validator.parse(data);
  if (typeof validator === "function") return validator(data);
  throw new Error("Invalid validator type!");
}

export function createServerFn(initial: ServerFnOptions = {}): any {
  const options: ServerFnOptions = { method: "GET", ...initial };

  const builder = {
    options,
    inputValidator: (inputValidator: any) => createServerFn({ ...options, inputValidator }),
    handler: (handler: (ctx: any) => any) => {
      const callable = async (call?: { data?: unknown }) => {
        const data = await validate(options.inputValidator, call?.data);
        return handler({ data, method: options.method, context: {}, serverFnMeta: {} });
      };

      return Object.assign(callable, {
        url: "",
        method: options.method,
        __executeServer: callable,
      });
    },
  };

  return builder;
}
