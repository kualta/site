import { useEffect, useState } from "react";
import { MoonIcon, SunIcon } from "@/components/icons";

function readTheme(): "dark" | "light" {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    const update = () => setTheme(readTheme());
    update();
    document.addEventListener("astro:after-swap", update);
    return () => document.removeEventListener("astro:after-swap", update);
  }, []);

  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    try {
      localStorage.setItem("theme", next);
    } catch {}
  };

  return (
    <div className="w-8 h-8 flex items-center justify-center rounded-xl active:text-secondary-text">
      <button type="button" onClick={toggle} aria-label="Toggle theme">
        {theme === "dark" ? (
          <SunIcon size={22} aria-hidden="true" />
        ) : (
          <MoonIcon size={22} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
