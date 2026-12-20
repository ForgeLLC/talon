import english from "./english.json";
const labels: Readonly<Record<string, string>> = english;
let language: "en" | "tr" = "tr";

export function setLanguage(choice: "en" | "tr" | "system") {
  language =
    choice === "system"
      ? navigator.language.toLowerCase().startsWith("tr")
        ? "tr"
        : "en"
      : choice;
  if (document.documentElement.lang !== language)
    document.documentElement.lang = language;
}

export function ui(value: string): string {
  if (language !== "en") return value;
  const key = value.trim().replace(/\s+/gu, " ");
  if (!Object.hasOwn(labels, key)) return value;
  return value.replace(value.trim(), () => labels[key]);
}
