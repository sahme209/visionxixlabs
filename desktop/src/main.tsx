import React from "react";
import ReactDOM from "react-dom/client";
import { DesktopStartupGate } from "./DesktopStartupGate";
import "./styles.css";
import "./styles/craft.css";
import "./styles/settings-window.css";
import { installDesktopFetchBridge } from "./lib/desktopTransport";
import { installCrashReporter } from "./lib/crashReporter";
import { installHoverTips } from "../../lib/ui/hoverTips";

installDesktopFetchBridge();
// Listeners only; nothing is collected or sent unless crash reports are turned on in Settings.
installCrashReporter();
// One quick styled tooltip for every title and every cut-off label (lib/ui/hoverTips.ts).
installHoverTips();

// Paint a locked startup status immediately. The gate hydrates the explicitly
// selected credential before App verifies identity or loads operational data.
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <DesktopStartupGate />
  </React.StrictMode>,
);
