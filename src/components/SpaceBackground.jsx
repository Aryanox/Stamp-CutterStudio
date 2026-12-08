import { useEffect, useState } from "react";
import Galaxy from "./Galaxy.jsx";
import "./space-background.css";

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mediaQuery.matches);
    const onChange = (event) => setReduced(event.matches);
    mediaQuery.addEventListener("change", onChange);
    return () => mediaQuery.removeEventListener("change", onChange);
  }, []);

  return reduced;
}

export default function SpaceBackground({ animated = true, lightMode = false }) {
  const reducedMotion = usePrefersReducedMotion();
  const motionEnabled = animated && !reducedMotion;

  return (
    <div className={`space-bg${lightMode ? " space-bg--light" : ""}`} aria-hidden="true">
      <Galaxy
        className="space-bg__galaxy"
        density={1}
        glowIntensity={0.3}
        flareIntensity={1}
        starSpeed={0.5}
        layers={4}
        mouseRepulsion={motionEnabled}
        clickWarp={motionEnabled}
        disableAnimation={!motionEnabled}
        intro={motionEnabled}
        lightMode={lightMode}
        starColors={
          lightMode
            ? ["#181b18", "#454b46", "#626862"]
            : ["#ffffff", "#f2f5ff", "#dfe6f5", "#f6f2ea"]
        }
      />
      <div className="space-bg__dots" />
    </div>
  );
}

export { SpaceBackground };
