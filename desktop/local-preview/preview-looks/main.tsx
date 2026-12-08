import { createRoot } from "react-dom/client";
import { DeployApprovalsPanel } from "../../src/components/deploy/DeployApprovalsPanel";
import "../../src/styles.css";
import "../../src/styles/craft.css";
createRoot(document.getElementById("root")!).render(
  <div style={{ padding: 24, maxWidth: 1100 }}>
    <DeployApprovalsPanel environments={[{ id: "stage", name: "Staging" }, { id: "prod", name: "Production" }] as never} />
  </div>);
