import React from "react";
import { createRoot } from "react-dom/client";
import "./tickets";
import App from "../../src/App";
import "../../src/styles.css";
import "../../src/styles/craft.css";
import "../../src/styles/settings-window.css";
createRoot(document.getElementById("root")!).render(<App />);
