# Docs capture harness

The real desktop `<App/>` with a sample-data client, for documentation screenshots and clips.
Nothing reaches a service or the machine: `fakeClient.ts` answers from `sampleData.ts`
(Northwind Bank and its sample people), and `tauri.ts` stands in for the native layer.

```bash
cd desktop && npx vite --config local-preview/docs-app/vite.config.ts
# open http://localhost:5392/local-preview/docs-app/
```

Methods without sample data return `preview_unavailable`, so a screen shows its real
unavailable state. Add data to `sampleData.ts` (shapes are the types in `src/lib/desktopClient.ts`).
`window.__calls` lists every client method a screen asked for.
