import { useEffect, useRef, useState } from "react";
import { alertMessage } from "../i18n/alerts";
import type { ActiveAlert, LiveSnapshot } from "../types/api";

export function syncNotifications(
  active: Map<string, Notification>,
  alerts: ActiveAlert[],
  show: (alert: ActiveAlert) => Notification,
) {
  const faults = alerts.filter(a => a.severity === "error");
  const key = (a: ActiveAlert) => a.code + "/" + a.since;
  const keys = new Set(faults.map(key));
  for (const [id, notification] of active) {
    if (!keys.has(id)) {
      notification.close();
      active.delete(id);
    }
  }
  for (const fault of faults) {
    if (!active.has(key(fault))) active.set(key(fault), show(fault));
  }
}

export function useFaultNotifications(
  snapshot: LiveSnapshot | null, live: boolean, stale: boolean, fi: boolean, open: () => void,
) {
  const supported = window.isSecureContext && typeof Notification !== "undefined" &&
    typeof Notification.requestPermission === "function";
  const storageKey = "lataamo_faults_" + window.location.pathname;
  const active = useRef(new Map<string, Notification>());
  const [enabled, setEnabled] = useState(() => {
    try {
      return supported && Notification.permission === "granted" && localStorage.getItem(storageKey) === "on";
    } catch { return false; }
  });
  const [blocked, setBlocked] = useState(supported && Notification.permission === "denied");

  async function toggle() {
    let next = false;
    if (!enabled) {
      try {
        next = (await Notification.requestPermission()) === "granted";
        setBlocked(Notification.permission === "denied");
      } catch { setBlocked(true); }
    }
    setEnabled(next);
    try { localStorage.setItem(storageKey, next ? "on" : "off"); } catch { /* Tab only */ }
  }

  useEffect(() => {
    const notifications = active.current;
    return () => {
      for (const item of notifications.values()) item.close();
      notifications.clear();
    };
  }, []);

  useEffect(() => {
    if (enabled && stale && live) return;
    const alerts = enabled && live && snapshot && !snapshot.shadow_mode ? snapshot.alerts : [];
    try {
      syncNotifications(active.current, alerts, ({ code }) => {
        const [title, body] = alertMessage(code, fi, snapshot?.telemetry);
        const item = new Notification("Lataamo · " + title, { body, tag: storageKey + code });
        item.onclick = () => { window.focus(); open(); item.close(); };
        return item;
      });
    } catch {
      setEnabled(false);
      setBlocked(true);
    }
  }, [enabled, live, stale, snapshot, fi, open, storageKey]);

  return { enabled, blocked, supported, toggle };
}
