/// <reference path="./t3.d.ts" />
// T3 Code's colors on the author's screens, which are built with T3 Code's own styles.
/** t3-forge's name for a color, and T3 Code's names for the same one. */
const NAMES: Readonly<Record<string, readonly string[]>> = {
  "--foreground": ["--foreground", "--contrast-foreground", "--sidebar-foreground"],
  "--muted-foreground": ["--muted-foreground", "--contrast-muted-foreground", "--sidebar-muted-foreground"],
  "--card-foreground": ["--card-foreground", "--contrast-card-foreground"], "--popover-foreground": ["--popover-foreground", "--contrast-popover-foreground"],
  "--secondary-foreground": ["--secondary-foreground", "--contrast-secondary-foreground"],
  "--border": ["--border", "--contrast-border", "--sidebar-border"], "--input": ["--input", "--contrast-input"], "--ring": ["--ring", "--contrast-ring"],
  "--accent-surface": ["--accent", "--contrast-accent", "--sidebar-row-hover", "--sidebar-row-active"], "--accent-surface-foreground": ["--accent-foreground", "--contrast-accent-foreground"],
  "--destructive-surface": ["--error-surface"], "--placeholder": ["--placeholder", "--contrast-placeholder"], "--secondary-label": ["--secondary-label", "--contrast-secondary-label"],
  "--icon-muted": ["--icon-muted", "--contrast-icon-muted"], "--scrollbar-thumb": ["--app-scrollbar-thumb"], "--scrollbar-thumb-hover": ["--app-scrollbar-thumb-hover"],
};
let appearance: "light" | "dark" = "light";
const listeners = new Set<() => void>();
export const subscribe = (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); };
export const read = () => appearance;

export const followTheme = () => new Promise<void>((ready) => {
  t3.onContext(({ theme }) => {
    const root = document.documentElement;
    for (const [name, value] of Object.entries(theme.variables)) for (const theirs of NAMES[name] ?? [name]) root.style.setProperty(theirs, value);
    if (theme.variables["--font-size"]) root.style.fontSize = theme.variables["--font-size"];
    root.classList.toggle("dark", theme.appearance === "dark");
    if (appearance !== theme.appearance) { appearance = theme.appearance; for (const listener of listeners) listener(); }
    ready();
  });
});
