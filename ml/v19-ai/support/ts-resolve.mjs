/**
 * Lets plain `node` import the product's TypeScript sources directly: resolves an
 * extensionless relative import (`./policy`) to its `.ts` file. Node 22.18+ strips
 * the types itself. Used by the support_reply generator and eval only.
 *
 *   node --import ./ml/v19-ai/support/ts-resolve.mjs ml/v19-ai/support/generate.mjs
 */
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (err) {
    if (err?.code === "ERR_MODULE_NOT_FOUND" && /^\\.{1,2}\\//.test(specifier) && !/\\.[cm]?[jt]s$/.test(specifier)) {
      return next(specifier + ".ts", context);
    }
    throw err;
  }
}`),
);
