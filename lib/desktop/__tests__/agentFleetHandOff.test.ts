/** @vitest-environment jsdom */
import {createElement} from "react";
import {afterEach, expect, it, vi} from "vitest";
import {cleanup, fireEvent, render, screen} from "@testing-library/react";
vi.mock("../../../desktop/src/views/AgentChatView", () => ({
  AgentChatView: (props: {visible?: boolean; requestedDraft?: {text: string}}) =>
    createElement("div", {"data-testid": "chat", hidden: !props.visible}, props.requestedDraft?.text ?? "empty chat"),
}));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({desktopClient: {config: {}, getContextRevision: () => 1}}));
import {AgentFleet} from "../../../desktop/src/views/AgentFleet";
afterEach(cleanup);

it("shows the chat, not the Agents list, when work is handed to the Agent", () => {
  const props = {identity: {} as never, active: true} as never;
  const view = render(createElement(AgentFleet, props));
  fireEvent.click(screen.getByRole("button", {name: /Agents/}));
  expect(screen.getByRole("heading", {name: "Agents"})).toBeTruthy();
  const draft = {text: "Plan finished: watch the deploy", context: {}, revision: 1, identityKey: "x", send: true};
  view.rerender(createElement(AgentFleet, {...(props as object), requestedDraft: draft} as never));
  expect(screen.queryByRole("heading", {name: "Agents"})).toBeNull();
  expect(screen.getByText("Plan finished: watch the deploy")).toBeTruthy();
});
