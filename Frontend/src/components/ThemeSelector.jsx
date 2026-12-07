import { useEffect, useState } from "react";
import { Sun, Moon } from "lucide-react";

const storageKey = "dealancer-theme";
const root = document.documentElement;
const validTheme = (theme) => theme === "dark" ? "dark" : "light";

function applyTheme(preference) {
  root.dataset.theme = preference;
  root.dataset.themePreference = preference;
}

export default function ThemeSelector() {
  const [preference, setPreference] = useState(() => validTheme(root.dataset.themePreference));

  useEffect(() => {
    function readStorage(event) {
      if (event.storageArea !== localStorage || (event.key !== storageKey && event.key !== null)) return;
      const theme = validTheme(event.newValue);
      applyTheme(theme);
      setPreference(theme);
    }

    window.addEventListener("storage", readStorage);
    return () => window.removeEventListener("storage", readStorage);
  }, []);

  const next = preference === "light" ? "dark" : "light";
  const Icon = next === "dark" ? Moon : Sun;
  const label = `Switch to ${next} theme`;

  function changeTheme() {
    applyTheme(next);
    setPreference(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // The current visit still uses the selected theme.
    }
  }

  return (
    <button type="button" className="theme-cycle" aria-label={label} title={label} onClick={changeTheme}>
      <Icon size={19} aria-hidden="true" />
    </button>
  );
}
