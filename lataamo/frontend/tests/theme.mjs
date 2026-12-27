import assert from "node:assert/strict";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { watchTheme } = await server.ssrLoadModule("/src/theme.ts");
  const media = Object.assign(new EventTarget(), { matches: false });
  const meta = { content: "dark" };
  let callback;
  globalThis.window = {
    matchMedia: () => media,
    parent: { document: { querySelector: () => meta } },
  };
  globalThis.MutationObserver = class {
    constructor(fn) { callback = fn; }
    observe(target) { assert.equal(target, meta); }
    disconnect() { callback = undefined; }
  };

  const changes = [];
  const apply = dark => changes.push(dark);
  const stop = watchTheme("system", apply);
  assert.deepEqual(changes, [true]);
  meta.content = "light";
  callback();
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  assert.equal(changes.at(-1), false);
  meta.content = "dark light";
  callback();
  assert.equal(changes.at(-1), true);
  stop();
  assert.equal(callback, undefined);

  changes.length = 0;
  const manual = watchTheme("light", apply);
  media.dispatchEvent(new Event("change"));
  assert.deepEqual(changes, [false]);
  manual();

  Object.defineProperty(window, "parent", { get() { throw new Error("Restricted frame"); } });
  const fallback = watchTheme("system", apply);
  media.matches = false;
  media.dispatchEvent(new Event("change"));
  assert.deepEqual(changes, [false, true, false]);
  fallback();
} finally {
  await server.close();
}
