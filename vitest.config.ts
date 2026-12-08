/**
 * Vitest configuration.
 *
 * Essentials:
 *   • Alias "@/" to the repo root so tests pick up the same module
 *     paths Next.js uses.
 *   • Alias "server-only" to a noop. The package throws at build-time
 *     when imported into client code; in test land we treat it as a
 *     marker, not a runtime guard.
 *   • Alias the @tauri-apps/* packages the desktop app depends on to
 *     throwing stubs. They only exist in desktop/node_modules, never in
 *     the web root's, but a handful of root-level tests import pure
 *     logic (platform detection, session validation) that lives in the
 *     same desktop/src module as a top-level Tauri import. The aliases
 *     let those modules resolve so the pure logic under test actually
 *     runs under real CI, without ever needing the real native bridge.
 */

import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    // Desktop component tests share the root renderer; use one React instance.
    dedupe: ["react", "react-dom"],
    alias: [
      { find: "server-only", replacement: path.resolve(__dirname, "./test/serverOnlyStub.ts") },
      { find: "@tauri-apps/api/core", replacement: path.resolve(__dirname, "./test/tauriApiCoreStub.ts") },
      { find: "@tauri-apps/plugin-shell", replacement: path.resolve(__dirname, "./test/tauriPluginShellStub.ts") },
      { find: "@tauri-apps/plugin-store", replacement: path.resolve(__dirname, "./test/tauriPluginStoreStub.ts") },
      // lucide-react 1 reads React context. Desktop tests render with the root
      // react-dom, so load the root lucide-react (which imports root React);
      // desktop/node_modules/lucide-react would bind to a second React copy.
      { find: /^lucide-react$/, replacement: path.resolve(__dirname, "./node_modules/lucide-react") },
      // Same reason for framer-motion: desktop motion components must bind to the root React in tests.
      { find: /^framer-motion$/, replacement: path.resolve(__dirname, "./node_modules/framer-motion") },
      { find: /^@\/(.*)$/, replacement: path.resolve(__dirname, "./$1") },
    ],
  },
  test: {
    environment: "node",
    // Test files for app/api/** routes are sometimes colocated under the
    // route's own __tests__ directory rather than lib/__tests__ — both
    // patterns are real, both must run. A narrower "lib/**" pattern here
    // once silently excluded every app/** test file from CI entirely.
    include: [
      "lib/**/__tests__/**/*.test.ts",
      "app/**/__tests__/**/*.test.ts",
      "components/**/__tests__/**/*.test.ts",
      // Component tests written in TSX (e.g. lib/desktop/__tests__/planStatement.test.tsx) were never picked up before.
      "lib/**/__tests__/**/*.test.tsx",
      "app/**/__tests__/**/*.test.tsx",
      "components/**/__tests__/**/*.test.tsx",
    ],
    // The generated docs index files are not committed; write them from the docs source before any test imports them.
    globalSetup: ["./scripts/ensure-docs-index.mjs"],
    globals: false,
  },
});
