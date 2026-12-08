import Galaxy from "./Galaxy.jsx";
import "./space-background.css";

export default function SpaceBackground({ lightMode = false }) {
  return (
    <div className={`space-bg${lightMode ? " space-bg--light" : ""}`} aria-hidden="true">
      <Galaxy
        className="space-bg__galaxy"
        density={1}
        glowIntensity={0.3}
        flareIntensity={1}
        starSpeed={0.5}
        layers={4}
        mouseInteraction={false}
        mouseRepulsion={false}
        clickWarp={false}
        disableAnimation
        intro={false}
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
