import React from "react";
import { createRoot } from "react-dom/client";
import { AgentChatView } from "../../src/views/AgentChatView";
import "../../src/styles.css";
import "../../src/views/AgentPlanContextView.css";
const view = new URLSearchParams(location.search).get("h") ?? "900";
createRoot(document.getElementById("root")!).render(
  <div style={{ height: `${view}px`, display: "flex", flexDirection: "column" }}>
    <div className="studio-agent-plan-layout studio-agent-plan-layout-selected" style={{ flex: 1, minHeight: 0, display: "flex" }}>
      <div className="studio-agent-plan-chat"><AgentChatView active identity={{ organizationId: "preview" } as never} /></div>
    </div>
  </div>);
