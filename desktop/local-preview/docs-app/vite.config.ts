import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
// Docs capture harness: the real desktop <App/> with a sample-data client (Northwind Bank).
export default defineConfig({
  root: here("../../"), plugins: [react(), { name: "fake", enforce: "pre", resolveId(id, importer) {
    if (importer?.endsWith("docs-app/fakeClient.ts")) return null;
    if (!id.startsWith("/") && (/lib\/desktopClient(\.ts)?$/.test(id) || (/^\.\/desktopClient(\.ts)?$/.test(id) && /src\/lib\//.test(importer ?? "")))) return here("./fakeClient.ts");
    if (id.startsWith("@tauri-apps/")) return here("./tauri.ts");
    return null; } }],
  resolve: { dedupe: ["zod", "react", "react-dom"] },
  server: { port: 5392, strictPort: true, fs: { allow: [here("../../../")] } },
});
