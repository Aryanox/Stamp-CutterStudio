import { StrictMode, useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import { Agentation } from "agentation";
import App from "./App.jsx";
import Footer from "./components/Footer.jsx";
import ShortcutsDialog from "./components/ShortcutsDialog.jsx";
import "./styles.css";

function StampCutterStudio() {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);

  return (
    <>
      <App onOpenShortcuts={openShortcuts} shortcutsOpen={shortcutsOpen} />
      <Footer onOpenShortcuts={openShortcuts} />
      <ShortcutsDialog open={shortcutsOpen} onClose={closeShortcuts} />
      {import.meta.env.DEV && <Agentation />}
    </>
  );
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <StampCutterStudio />
  </StrictMode>,
);
