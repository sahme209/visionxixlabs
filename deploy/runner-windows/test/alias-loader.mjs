// Lets plain Node (with type stripping) load V19's pure TypeScript kernels for the Windows runner test:
// "@/x" is the repository root, and a relative import without an extension is the .ts file.
import { register } from "node:module";

register("data:text/javascript," + encodeURIComponent(`
  import { existsSync } from "node:fs";
  import { fileURLToPath, pathToFileURL } from "node:url";
  const root = ${JSON.stringify(new URL("../../../", import.meta.url).href)};
  export async function resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) return next(new URL(specifier.slice(2) + ".ts", root).href, context);
    if (/^\\.\\.?\\//.test(specifier) && !/\\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.endsWith(".ts")) {
      const candidate = new URL(specifier + ".ts", context.parentURL);
      if (existsSync(fileURLToPath(candidate))) return next(candidate.href, context);
    }
    return next(specifier, context);
  }
`), import.meta.url);
