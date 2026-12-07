// Writes the two generated docs files from the docs pages as they are now:
//   lib/docs/guide-heading-index.json  (docs sidebar search, desktop docs search, Ask V19)
//   lib/support/docsCorpus.json        (Ask V19 and desktop docs search)
// They are not committed (see .gitignore): two pull requests that both edit docs would otherwise
// conflict in them on every merge. install, type check, test and build each run this first, so the
// files always match the docs source of the commit being built. A file is only rewritten when its
// content changed. scripts/check-vercel-build.mjs still refuses a build whose files don't match.
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function writeIfChanged(relative, content) {
  const file = join(root, relative);
  if (existsSync(file) && readFileSync(file, "utf8") === content) return false;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return true;
}

export async function ensureDocsIndex() {
  const require = createRequire(import.meta.url);
  const index = require("./generate-docs-heading-index.cjs").build();
  const { buildDocsCorpus } = await import("./support/build-docs-corpus.mjs");
  const corpus = buildDocsCorpus(index.guides);
  // Same bytes as the two generators write on their own.
  const wroteIndex = writeIfChanged("lib/docs/guide-heading-index.json", JSON.stringify(index, null, 2) + "\n");
  const wroteCorpus = writeIfChanged("lib/support/docsCorpus.json", JSON.stringify(corpus, null, 1) + "\n");
  return { guides: index.guides.length, sections: corpus.sections.length, changed: wroteIndex || wroteCorpus };
}

// Vitest global setup and the postinstall hook call this; it must return nothing.
export default async function setup() { await ensureDocsIndex(); }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await ensureDocsIndex();
  console.log(`docs index ${result.changed ? "written" : "up to date"}: ${result.guides} guides, ${result.sections} sections`);
}
