import { useCallback, useEffect, useState } from "react";

export type ThemePreference = "system" | "light" | "dark";

const KEY = "hkbus.theme";

function read(): ThemePreference {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {
    /* storage blocked */
  }
  return "system";
}

/**
 * Three-state theme: "system" clears the override so the OS wins — including
 * live OS switches while the app is open (the CSS media query handles it with no
 * JS listener at all).
 */
export function useTheme() {
  const [pref, setPref] = useState<ThemePreference>(read);

  useEffect(() => {
    const root = document.documentElement;
    if (pref === "system") delete root.dataset.theme;
    else root.dataset.theme = pref;
    try {
      localStorage.setItem(KEY, pref);
    } catch {
      /* ignore */
    }
  }, [pref]);

  const cycle = useCallback(() => {
    setPref((p) => (p === "system" ? "light" : p === "light" ? "dark" : "system"));
  }, []);

  return { pref, setPref, cycle };
}
