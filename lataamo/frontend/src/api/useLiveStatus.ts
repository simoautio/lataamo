import { useEffect, useRef, useState } from "react";
import { api } from "./client";
import type { LiveSnapshot } from "../types/api";

export function useLiveStatus() {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retryRef = useRef<number | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    let attempt = 0;
    let lastMessageAt = Date.now();
    const received = () => {
      lastMessageAt = Date.now();
      setReceivedAt(lastMessageAt);
    };
    // Re-render periodically so staleness shows, and drop sockets that went silent (e.g. after phone sleep).
    const clock = window.setInterval(() => {
      setNow(Date.now());
      if (ws?.readyState === WebSocket.OPEN && Date.now() - lastMessageAt > 90_000) ws.close();
    }, 5000);

    // Initial REST hydrate for immediate render
    api
      .getStatus()
      .then((data) => {
        if (!active) return;
        setSnapshot(data);
        received();
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      });

    const connect = () => {
      if (!active) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const basePath = window.location.pathname.endsWith("/")
        ? window.location.pathname
        : `${window.location.pathname}/`;
      const url = `${proto}//${window.location.host}${basePath}api/ws`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        if (!active) return;
        attempt = 0;
        lastMessageAt = Date.now();
        setWsConnected(true);
        setError(null);
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(event.data) as LiveSnapshot;
          setSnapshot(parsed);
          received();
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setWsConnected(false);
        // Back off up to 30 s so a down or unauthorized backend isn't hammered.
        retryRef.current = window.setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt++));
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      active = false;
      window.clearInterval(clock);
      if (retryRef.current !== null) {
        window.clearTimeout(retryRef.current);
      }
      ws?.close();
    };
  }, []);

  return { snapshot, setSnapshot, wsConnected, error, ageMs: receivedAt ? now - receivedAt : 0 };
}
