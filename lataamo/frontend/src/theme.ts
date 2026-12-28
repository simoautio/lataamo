import type { ThemeMode } from "./types/api";

// Home Assistant updates this meta tag when the user changes their profile theme.
// A cross-origin or sandboxed frame can still follow the browser's media query.
function hostScheme() {
  try {
    if (window.parent !== window) {
      return window.parent.document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    }
  } catch {
    // The parent document is not accessible.
  }
  return null;
}

export function watchTheme(mode: ThemeMode, apply: (dark: boolean) => void) {
  if (mode !== "system") {
    apply(mode === "dark");
    return () => {};
  }

  const host = hostScheme();
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const update = () => {
    const scheme = host?.content.trim();
    apply(scheme === "dark" || (scheme !== "light" && media.matches));
  };
  const observer = host && new MutationObserver(update);
  if (host) observer?.observe(host, { attributeFilter: ["content"] });
  media.addEventListener("change", update);
  update();
  return () => {
    observer?.disconnect();
    media.removeEventListener("change", update);
  };
}

export function applyTheme(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0b0e13" : "#f3f5f8");
}

export function readTheme(key = "lataamo_browser_theme"): ThemeMode | null {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "system" || saved === "light" || saved === "dark") return saved;
  } catch {
    // Some embedded browsers block storage.
  }
  return null;
}

export function storeTheme(mode: ThemeMode | null) {
  try {
    if (mode) localStorage.setItem("lataamo_browser_theme", mode);
    else localStorage.removeItem("lataamo_browser_theme");
    localStorage.removeItem("lataamo_theme");
  } catch {
    // The selection still works until the page is reloaded.
  }
}

// Read only the host's public CSS colors. Never copy arbitrary declarations.
export function watchAccent(apply: (color: string) => void) {
  let root: HTMLElement;
  try {
    const host = window.parent;
    if (host === window) return;
    root = host.document.documentElement;
  } catch {
    return;
  }
  const update = () => {
    const styles = window.parent.getComputedStyle(root);
    const color = ["--accent-color", "--primary-color"]
      .map(name => styles.getPropertyValue(name).trim())
      .find(value => value && CSS.supports("color", value));
    apply(color ?? "");
  };
  const observer = new MutationObserver(update);
  observer.observe(root, { attributeFilter: ["style", "class"] });
  update();
  return () => observer.disconnect();
}
