import React from "react";
import { createRoot } from "react-dom/client";
import { AgentChatView } from "../../src/views/AgentChatView";
import { AgentFleet } from "../../src/views/AgentFleet";
import "../../src/styles.css";
import "../../src/views/AgentPlanContextView.css";
const view = new URLSearchParams(location.search).get("h") ?? "900";
const app = new URLSearchParams(location.search).has("app");
const Chat = new URLSearchParams(location.search).has("fleet") ? AgentFleet : AgentChatView;
createRoot(document.getElementById("root")!).render(
  <div style={{ height: `${view}px`, display: "flex", flexDirection: "column" }}>
    <div className="studio-agent-plan-layout studio-agent-plan-layout-selected" style={{ flex: 1, minHeight: 0, display: "flex" }}>
      <div className="studio-agent-plan-chat"><Chat active identity={{ organizationId: "preview" } as never} {...(app ? { appControl: { view: "deployment-requests", openView: () => {} } } : {})} /></div>
      {app && <div style={{ width: 340, borderLeft: "1px solid rgb(255 255 255 / 0.1)", padding: 20, display: "flex", flexDirection: "column", gap: 10 }}>
        <p className="text-xs text-zinc-400">Deployments (preview screen)</p>
        <button data-help-id="deploy.new" className="btn-secondary">New deploy</button>
        <input data-help-id="deploy.title" aria-label="Title" className="h-8 rounded-md border border-white/10 bg-transparent px-2 text-xs text-zinc-100" />
        <select data-help-id="deploy.env" aria-label="Environment" className="h-8 rounded-md border border-white/10 bg-transparent px-2 text-xs text-zinc-100"><option>Development</option><option>Staging</option></select>
        <button data-help-id="deploy.approve" className="btn-secondary">Approve</button>
      </div>}
    </div>
  </div>);
