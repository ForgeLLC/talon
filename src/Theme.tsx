import { ui } from "./locale";
import { Sun, Moon, SunMoon } from "lucide-react";
import type { Preferences } from "./preferences";
export const themes = { system: "Sistem", dark: "Koyu", light: "Açık" };
export function ThemeButton({
  theme,
  cycle,
}: {
  theme: Preferences["theme"];
  cycle: () => void;
}) {
  const Icon = theme === "light" ? Sun : theme === "dark" ? Moon : SunMoon;
  return (
    <button
      title={ui("Tema") + " · " + ui(themes[theme])}
      aria-label={ui("Tema değiştir") + " · " + ui(themes[theme])}
      onClick={cycle}
    >
      <Icon />
    </button>
  );
}
