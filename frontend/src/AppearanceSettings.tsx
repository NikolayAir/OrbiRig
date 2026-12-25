import { useId, useLayoutEffect, useState } from "react";

import { OutlineIcon } from "./OutlineIcon";

// index.html reads these preferences before the app renders.
const THEME_KEY = "orbirig-color-theme";
const TEXT_SIZE_KEY = "orbirig-text-size";
const MEDIUM_LABEL = "Medium";

type Theme = "system" | "day" | "night";
const THEMES = {
  system: { label: "System", icon: "system-theme", next: "day" },
  day: { label: "Day", icon: "day-theme", next: "night" },
  night: { label: "Night", icon: "moon", next: "system" },
} as const;

type TextSize = "small" | "medium" | "large";

function initialTheme(): Theme {
  const preference = document.documentElement.dataset.themePreference;
  return preference === "day" || preference === "night" ? preference : "system";
}

function initialTextSize(): TextSize {
  const size = document.documentElement.dataset.textSize;
  return size === "small" || size === "large" ? size : "medium";
}

function savePreference(key: string, value: Theme | TextSize) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The current page can still apply the choice.
  }
}

export function AppearanceSettings() {
  const themeHintId = useId();
  const [theme, setTheme] = useState(initialTheme);
  const [textSize, setTextSize] = useState(initialTextSize);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const system = window.matchMedia?.("(prefers-color-scheme: dark)");
    const apply = () => {
      root.dataset.theme = theme === "system" ? (system?.matches ? "night" : "day") : theme;
    };

    root.dataset.themePreference = theme;
    apply();
    if (theme === "system") {
      system?.addEventListener?.("change", apply);
      return () => system?.removeEventListener?.("change", apply);
    }
  }, [theme]);

  useLayoutEffect(() => {
    document.documentElement.dataset.textSize = textSize;
  }, [textSize]);

  function chooseTheme(next: Theme) {
    setTheme(next);
    savePreference(THEME_KEY, next);
  }

  function chooseTextSize(next: TextSize) {
    setTextSize(next);
    savePreference(TEXT_SIZE_KEY, next);
  }

  const { label, icon, next } = THEMES[theme];
  const themeLabel = `Color theme: ${label}`;
  const themeHint = `Switch to ${THEMES[next].label}.`;

  return (
    <div className="appearance-settings">
      <button type="button" className="theme-cycle"
        aria-label={themeLabel} aria-describedby={themeHintId} title={`${themeLabel}. ${themeHint}`}
        onClick={() => chooseTheme(next)}>
        <OutlineIcon name={icon} />
        <span id={themeHintId} className="visually-hidden">{themeHint}</span>
      </button>
      <label className="appearance-control" data-width-label={MEDIUM_LABEL}>
        <span className="visually-hidden">Text size</span>
        <svg className="appearance-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"
          strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 14l3.5-8L9 14M3.4 11h4.2M17.5 9v5m0-2.5a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0" />
        </svg>
        <select value={textSize} onChange={event => chooseTextSize(event.currentTarget.value as TextSize)}>
          <option value="small">Small</option>
          <option value="medium">{MEDIUM_LABEL}</option>
          <option value="large">Large</option>
        </select>
      </label>
    </div>
  );
}
