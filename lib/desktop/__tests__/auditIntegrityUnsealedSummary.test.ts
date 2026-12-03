/** SI02: right after "Sealed N events", the seal's own window isn't reported as unsealed newer events. */
import { expect, it, vi } from "vitest";
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: {} }));
import { unsealedSummary } from "../../../desktop/src/components/AuditIntegrityPanel";

it("explains events from the last two minutes instead of calling them a gap", () => {
  expect(unsealedSummary({ allSealed: true, unsealedCount: 0 })).toBe("Every recorded event is sealed.");
  const justSealed = unsealedSummary({ allSealed: false, unsealedCount: 1, unsealedRecordCount: 2, recentUnsealedCount: 3 });
  expect(justSealed).toMatch(/^Everything up to two minutes ago is sealed\. 3 events from the last two minutes/);
  expect(justSealed).not.toMatch(/newer events aren't sealed/);
});

it("still reports older unsealed events, and works with servers that don't send the recent count", () => {
  expect(unsealedSummary({ allSealed: false, unsealedCount: 4, unsealedRecordCount: 1, recentUnsealedCount: 2 })).toBe("3 events aren't sealed yet; they're sealed automatically on the next run. 2 events from the last two minutes, including the activity of sealing and checking, are sealed on the next run.");
  expect(unsealedSummary({ allSealed: false, unsealedCount: 1 })).toBe("1 event isn't sealed yet; it's sealed automatically on the next run.");
});
