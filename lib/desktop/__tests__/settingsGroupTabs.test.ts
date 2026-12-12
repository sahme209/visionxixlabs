/** @vitest-environment jsdom */
import {createElement} from "react";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,within} from "@testing-library/react";
const m=vi.hoisted(()=>({read:vi.fn(),write:vi.fn()}));
vi.mock("@tauri-apps/plugin-shell",()=>({open:vi.fn()}));
vi.mock("@tauri-apps/api/core",()=>({invoke:vi.fn()}));
vi.mock("../../../desktop/src/lib/preferences",()=>({readDesktopPreferences:m.read,writeDesktopPreferences:m.write}));
vi.mock("../../../desktop/src/lib/notifications",()=>({markNotificationPrefDirty:vi.fn(),notifyResult:vi.fn(),openExternal:vi.fn()}));
import {SettingsView,SETTINGS_GROUP_STORAGE_KEY,SETTINGS_SECTION_STORAGE_KEY} from "../../../desktop/src/views/SettingsView";
const prefs={theme:"dark",notifications_enabled:false,reduce_motion:false,high_contrast:false,interface_density:"comfortable",submit_with_command_enter:false,new_message_behavior:"queue"};
const identity={organizationId:"fixture",capabilities:[]} as never;
const show=(props:Record<string,unknown>={})=>render(createElement(SettingsView,{identity,...props}));
const groups=()=>within(screen.getByRole("tablist",{name:"Settings groups"}));
const selected=(name:string)=>screen.getByRole("tab",{name}).getAttribute("aria-selected");
beforeEach(()=>{localStorage.clear();vi.resetAllMocks();m.read.mockResolvedValue(prefs);m.write.mockResolvedValue(undefined);});
afterEach(cleanup);

it("renders four group tabs with Account selected and its sections as sub-tabs",()=>{
  show();
  expect(groups().getAllByRole("tab").map(tab=>tab.textContent)).toEqual(["Account","Team & security","AI","Delivery"]);
  expect(selected("Account")).toBe("true");
  const sub=within(screen.getByRole("tablist",{name:"Account sections"}));
  expect(sub.getAllByRole("tab").map(tab=>tab.textContent)).toEqual(["General","Profile","Appearance","Usage & billing"]);
  expect(selected("General")).toBe("true");
  expect(screen.queryByRole("tab",{name:"Models"})).toBeNull();
});

it("selecting a group shows its sub-tabs and opens its first section",()=>{
  show();
  fireEvent.click(groups().getByRole("tab",{name:"AI"}));
  expect(selected("AI")).toBe("true");
  const sub=within(screen.getByRole("tablist",{name:"AI sections"}));
  expect(sub.getAllByRole("tab").map(tab=>tab.textContent)).toEqual(["Agents","Models","AI calls"]);
  expect(selected("Agents")).toBe("true");
  expect(screen.getByRole("heading",{name:"Agents"})).toBeTruthy();
  expect(screen.queryByRole("tablist",{name:"Account sections"})).toBeNull();
  fireEvent.click(groups().getByRole("tab",{name:"Delivery"}));
  expect(within(screen.getByRole("tablist",{name:"Delivery sections"})).getByRole("tab",{name:"Integrations"})).toBeTruthy();
  // Arrow keys move between groups (shared PageTabs behaviour).
  fireEvent.keyDown(groups().getByRole("tab",{name:"Delivery"}),{key:"ArrowRight"});
  expect(selected("Account")).toBe("true");
  expect(m.write).not.toHaveBeenCalled();
});

it("search finds a section from a group that is not selected and opening it selects that group",()=>{
  show();
  expect(selected("Account")).toBe("true");
  fireEvent.change(screen.getByRole("searchbox",{name:"Search settings"}),{target:{value:"interrupt"}});
  const ai=within(screen.getByRole("group",{name:"AI"}));
  expect(screen.queryByRole("group",{name:"Account"})).toBeNull();
  fireEvent.click(ai.getByRole("button",{name:"Agents"}));
  expect(selected("AI")).toBe("true");
  expect(selected("Agents")).toBe("true");
  expect(screen.getByRole("heading",{name:"Agents"})).toBeTruthy();
  expect((screen.getByRole("searchbox",{name:"Search settings"}) as HTMLInputElement).value).toBe("");
  expect(localStorage.getItem(SETTINGS_GROUP_STORAGE_KEY)).toBe("ai");
  expect(localStorage.getItem(SETTINGS_SECTION_STORAGE_KEY)).toBe("agents");
});

it("search lists matches from every group at once",()=>{
  show();
  fireEvent.change(screen.getByRole("searchbox",{name:"Search settings"}),{target:{value:"keys"}});
  expect(within(screen.getByRole("group",{name:"Team & security"})).getByRole("button",{name:"API keys"})).toBeTruthy();
  expect(within(screen.getByRole("group",{name:"AI"})).getByRole("button",{name:"Agents"})).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox",{name:"Search settings"}),{target:{value:"zzz-nothing"}});
  expect(screen.getByRole("status").textContent).toBe("No matching settings.");
});

it("restores the remembered group and sub-section from this device",()=>{
  localStorage.setItem(SETTINGS_GROUP_STORAGE_KEY,"ai");
  show();
  expect(selected("AI")).toBe("true");
  expect(selected("Agents")).toBe("true");
  cleanup();
  localStorage.setItem(SETTINGS_GROUP_STORAGE_KEY,"account");
  localStorage.setItem(SETTINGS_SECTION_STORAGE_KEY,"appearance");
  show();
  expect(selected("Account")).toBe("true");
  expect(selected("Appearance")).toBe("true");
  cleanup();
  localStorage.setItem(SETTINGS_GROUP_STORAGE_KEY,"not-a-group");
  show();
  expect(selected("Account")).toBe("true");
});

it("a deep link to a section selects its group and sub-tab without overwriting the remembered choice",()=>{
  localStorage.setItem(SETTINGS_GROUP_STORAGE_KEY,"delivery");
  show({initialSection:"agents"});
  expect(selected("AI")).toBe("true");
  expect(selected("Agents")).toBe("true");
  expect(screen.getByRole("heading",{name:"Agents"})).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("region",{name:"Current settings section"}));
  expect(localStorage.getItem(SETTINGS_GROUP_STORAGE_KEY)).toBe("delivery");
});

it("returns to the last sub-section of a group when switching back",()=>{
  show();
  fireEvent.click(screen.getByRole("tab",{name:"Appearance"}));
  fireEvent.click(groups().getByRole("tab",{name:"AI"}));
  fireEvent.click(groups().getByRole("tab",{name:"Account"}));
  expect(selected("Appearance")).toBe("true");
});

it("closes the Settings window from its X and with Escape, but not while typing in the search box",()=>{
  const onClose=vi.fn();
  show({onClose});
  fireEvent.click(screen.getByRole("button",{name:"Back to workspace"}));
  expect(onClose).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(screen.getByRole("searchbox",{name:"Search settings"}),{key:"Escape"});
  expect(onClose).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(screen.getByRole("tab",{name:"General"}),{key:"Escape"});
  expect(onClose).toHaveBeenCalledTimes(2);
});

it("marks preferences stored on this computer",async()=>{
  show({initialSection:"appearance"});
  const theme=await screen.findByText("Theme",{selector:"p.settings-row-title"});
  expect(within(theme).getByText("This computer")).toBeTruthy();
});
