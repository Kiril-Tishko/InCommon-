import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/bricolage-grotesque/wght.css";
import "../styles.css";
import "./words.css";
import { WordsApp } from "./WordsApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <WordsApp />
  </StrictMode>,
);
