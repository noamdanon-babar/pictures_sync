import React, { useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

type Theme = "system" | "light" | "dark";

// Defined in index.html, where it runs before the first paint
declare global {
  interface Window {
    applyTheme: () => void;
  }
}

const OPTIONS = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
] as const;

const savedTheme = (): Theme => {
  const saved = localStorage.getItem("theme");
  return saved === "light" || saved === "dark" ? saved : "system";
};

export default function ThemePicker() {
  const [theme, setTheme] = useState(savedTheme);

  const choose = (value: Theme) => {
    if (value === "system") localStorage.removeItem("theme");
    else localStorage.setItem("theme", value);
    window.applyTheme();
    setTheme(value);
  };

  return (
    <div role="radiogroup" aria-label="Appearance" className="flex p-1 gap-1 bg-stone-100 rounded-xl">
      {OPTIONS.map(({ value, label, Icon }) => (
        <button
          key={value}
          role="radio"
          aria-checked={theme === value}
          onClick={() => choose(value)}
          className={`flex-1 flex items-center justify-center gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
            theme === value ? "bg-surface text-stone-900 shadow-sm" : "text-stone-500 hover:text-stone-900"
          }`}
        >
          <Icon size={16} />
          {label}
        </button>
      ))}
    </div>
  );
}
