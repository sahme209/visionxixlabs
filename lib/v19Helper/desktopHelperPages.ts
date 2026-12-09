/** Desktop pages the V19 AI helper may offer to open (one list for the panel and the server route). */
import { CUSTOMER_NAVIGATION } from "../../desktop/src/lib/customerNavigation";
import type { HelperPage } from "./helperKernel";

/** What each desktop page is for, as a phrase that follows "you can" (the helper's "what can I do here" answer and the model's page hint). */
const PURPOSE: Record<string, string> = {
  "deployment-requests": "Plan releases, deploy, approve what's waiting and follow every run with its evidence",
  tickets: "Review deployment incidents and raise or approve change tickets",
  changes: "Review production changes, including ones nobody approved through V19",
  agent: "Work with the V19 Agent on code, local files and research",
  "axiom-bot": "Save and run reusable instructions for your workspace",
  "repository-workspace": "See your GitHub repositories and their pull requests",
  "airflow-automation": "Watch and run your batch jobs and workflows",
  "plugins-skills": "Connect apps and add reusable skills for the Agent",
  docs: "Read the V19 guides without leaving the app",
  settings: "Manage your workspace: people and roles, environments, integrations and models",
};

export const DESKTOP_HELPER_PAGES: HelperPage[] = [
  { id: "home", label: "Home", hint: "Start here and plan a release" },
  ...CUSTOMER_NAVIGATION.flatMap(group => group.items.map(item => {
    const hint = PURPOSE[item.id] ?? ("title" in item ? item.title : undefined);
    return { id: item.id, label: item.label, ...(hint ? { hint } : {}) };
  })),
];
