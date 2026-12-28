export type DashboardView = {
  layout: "standard" | "compact" | "wall";
  chart: boolean;
  quick: boolean;
  metrics: boolean;
  savings: boolean;
  accent: boolean;
};

const key = "lataamo_dashboard_view";
export const defaults: DashboardView = {
  layout: "standard", chart: true, quick: true, metrics: true, savings: true, accent: true,
};

export function readView(): DashboardView {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
    const view = { ...defaults };
    if (saved.layout === "compact" || saved.layout === "wall") view.layout = saved.layout;
    for (const name of ["chart", "quick", "metrics", "savings", "accent"] as const) {
      if (typeof saved[name] === "boolean") view[name] = saved[name];
    }
    return view;
  } catch {
    return defaults;
  }
}

export function storeView(view: DashboardView) {
  try {
    localStorage.setItem(key, JSON.stringify(view));
    return true;
  } catch {
    return false;
  }
}
