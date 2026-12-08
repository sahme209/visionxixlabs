/** Desktop pages the V19 AI helper may offer to open (one list for the panel and the server route). */
import { CUSTOMER_NAVIGATION } from "../../desktop/src/lib/customerNavigation";
import type { HelperPage } from "./helperKernel";

export const DESKTOP_HELPER_PAGES: HelperPage[] = [
  { id: "home", label: "Home", hint: "start here, plan a release" },
  ...CUSTOMER_NAVIGATION.flatMap(group => group.items.map(item => ({ id: item.id, label: item.label, ...("title" in item ? { hint: item.title } : {}) }))),
];
