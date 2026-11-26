const SESSION_KEY = "stamp-cutter-studio:session:v1";
const PRESETS_KEY = "stamp-cutter-studio:presets:v1";
export const THEME_KEY = "stamp-cutter-studio:theme:v1";

function read(key) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadSession() {
  return read(SESSION_KEY);
}

export function saveSession(session) {
  return write(SESSION_KEY, session);
}

export function loadTheme() {
  const stored = read(THEME_KEY);
  return stored === "paper" || stored === "dark" ? stored : "dark";
}

export function saveTheme(theme) {
  return write(THEME_KEY, theme);
}

export function loadPresets() {
  const stored = read(PRESETS_KEY);
  return Array.isArray(stored) ? stored : [];
}

export function savePresets(presets) {
  return write(PRESETS_KEY, presets);
}
