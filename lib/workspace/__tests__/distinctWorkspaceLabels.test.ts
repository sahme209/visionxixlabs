import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { distinctWorkspaceLabels } from "../workspaceNames";

it("tells two people's \"Personal workspace\" apart by the owner's name, keeping your own label", () => {
  const options = [{ id: "mine", label: "Personal workspace", role: "owner" }, { id: "samir", label: "Personal workspace", role: "admin" }, { id: "acme", label: "Acme", role: "member" }];
  expect(distinctWorkspaceLabels(options, new Map([["samir", "Samir Ahmed"]]), "mine").map((o) => o.label)).toEqual(["Personal workspace", "Personal workspace · Samir Ahmed", "Acme"]);
  expect(distinctWorkspaceLabels(options, new Map(), "mine")[1].label).toBe("Personal workspace · samir");
});
