export type Theme = "light" | "dark";

/** Shows a theme without remembering it. */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}
