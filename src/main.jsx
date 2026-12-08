import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Agentation } from "agentation";
import App from "./App.jsx";
import Footer from "./components/Footer.jsx";
import "./styles.css";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
    <Footer />
    {import.meta.env.DEV && <Agentation />}
  </StrictMode>,
);
