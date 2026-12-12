import { useEffect, useRef, useState } from "react";
import { api } from "./client";
import type { LiveSnapshot } from "../types/api";

export function useLiveStatus() {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retryRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;

    // Initial REST hydrate for immediate render
    api
      .getStatus()
      .then((data) => {
        if (active) setSnapshot(data);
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
        setWsConnected(true);
        setError(null);
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(event.data) as LiveSnapshot;
          setSnapshot(parsed);
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setWsConnected(false);
        retryRef.current = window.setTimeout(connect, 2500);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      active = false;
      if (retryRef.current !== null) {
        window.clearTimeout(retryRef.current);
      }
      ws?.close();
    };
  }, []);

  return { snapshot, setSnapshot, wsConnected, error };
}
