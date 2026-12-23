import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { startTheme } from "./ui/theme";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/week.css";
import "./styles/recipes.css";
import "./styles/shopping.css";

startTheme();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Opens the app without a connection. Never in development, where it would serve old code.
if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => {});
