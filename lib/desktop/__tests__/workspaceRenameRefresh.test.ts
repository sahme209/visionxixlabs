/** SG01: a successful rename notifies the shared identity state at once; a failed one does not. */
import { afterEach, expect, it, vi } from "vitest";
import { desktopClient } from "../../../desktop/src/lib/desktopClient";

afterEach(() => { vi.restoreAllMocks(); });

it("notifies rename subscribers with the server's name only after a successful rename", async () => {
  const put = vi.spyOn(desktopClient as unknown as { put: (...a: unknown[]) => Promise<unknown> }, "put");
  const seen: string[] = [];
  const unsubscribe = desktopClient.subscribeWorkspaceRename((name) => seen.push(name));
  put.mockResolvedValueOnce({ ok: false, error: "Not allowed" });
  await desktopClient.renameWorkspace("Quarry Pay");
  expect(seen).toEqual([]);
  put.mockResolvedValueOnce({ ok: true, data: { name: "Quarry Pay" } });
  await desktopClient.renameWorkspace("  Quarry Pay ");
  expect(seen).toEqual(["Quarry Pay"]);
  unsubscribe();
  put.mockResolvedValueOnce({ ok: true, data: { name: "Other" } });
  await desktopClient.renameWorkspace("Other");
  expect(seen).toEqual(["Quarry Pay"]);
});
