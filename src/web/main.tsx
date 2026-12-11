import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initPointer } from "./state/pointer";
import "@ui-sdk/core/web.css";
import "@fontsource/atkinson-hyperlegible-next/400.css";
import "@fontsource/atkinson-hyperlegible-next/600.css";
import "@fontsource/atkinson-hyperlegible-next/700.css";
import "@fontsource-variable/atkinson-hyperlegible-mono/wght.css";
import "./styles/app.css";

// Before the first render, so a touch screen never paints the fine density first.
initPointer();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
