import { expect, it } from "vitest";
import { LAUNCH_AT, LAUNCH_NOTE_ENDS, launchNoteState } from "../LaunchNote";

it("says launching before 12:01 AM Pacific on 9 December, live for a week, then goes away", () => {
  expect(new Date(LAUNCH_AT).toISOString()).toBe("2026-12-09T08:01:00.000Z");
  expect(launchNoteState(LAUNCH_AT - 1)).toBe("before");
  expect(launchNoteState(LAUNCH_AT)).toBe("live");
  expect(launchNoteState(LAUNCH_NOTE_ENDS - 1)).toBe("live");
  expect(launchNoteState(LAUNCH_NOTE_ENDS)).toBe("over");
});
