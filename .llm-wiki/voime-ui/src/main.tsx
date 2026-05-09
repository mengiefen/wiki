import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import App from "./App";
import SettingsShell from "./SettingsShell";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

const label = getCurrentWebviewWindow().label;
const isSettings = label === "settings";

// Mark body so CSS can apply opaque background for the settings window
if (isSettings) {
  document.body.classList.add("settings-window");
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isSettings ? <SettingsShell /> : <App />}
  </React.StrictMode>,
);
