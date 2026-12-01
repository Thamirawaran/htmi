/**
 * The userscript host (Safari on iPad and iPhone through the Userscripts app, or any
 * userscript manager). There is no extension page here, so HTMi's core runs in the
 * userscript itself and writes the review page into a frame that runs no scripts. HTMi's
 * core already removes what an authored page could run (scripts, frames, on* attributes,
 * javascript: links); the page's boot handler is removed here; and two content security
 * policies apply in the frame, the review page's own (default-src 'none') and github.com's,
 * which a srcdoc frame inherits. Chromium-based browsers also get a sandbox without
 * allow-scripts. WebKit does not deliver events inside such a sandbox to listeners outside
 * it (observed 2026-12-02 with WebKit 27.2), so Safari's frame is not sandboxed.
 * HTMi's review code then runs from the userscript against that frame's document.
 * Comments kept between pages live in github.com's local storage in this browser.
 */
import { runClient } from "./generated/client-runner.js";
import { build, type BuildRequest } from "./viewer.js";
import type { Store, ViewerMessage } from "./host.js";

export type { Store, ViewerMessage };

export const store: Store = {
  get: async (key) => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? undefined : JSON.parse(raw);
    } catch {
      return undefined;
    }
  },
  set: async (key, value) => localStorage.setItem(key, JSON.stringify(value)),
  remove: async (key) => localStorage.removeItem(key),
};

export function startViewer(frame: HTMLIFrameElement, deliver: (m: ViewerMessage) => void): (m: object) => void {
  // Same origin, so this script can reach the document; no allow-scripts, so nothing in it runs.
  if (!isWebKit()) frame.setAttribute("sandbox", "allow-same-origin");
  frame.removeAttribute("loading");
  setTimeout(() => deliver({ type: "htmi:viewer-ready" }), 0);
  return (m) => {
    const request = m as { type?: string } & BuildRequest;
    if (request.type !== "htmi:build") return;
    try {
      const result = build(request);
      if (result.needs.length) {
        deliver({ type: "htmi:needs", paths: result.needs });
        return;
      }
      deliver({ type: "htmi:built", title: result.doc.title, targets: result.doc.targets.size });
      frame.addEventListener(
        "load",
        () => {
          const win = frame.contentWindow;
          const doc = frame.contentDocument;
          if (win && doc) runClient(frameWindow(win, deliver), doc);
        },
        { once: true },
      );
      frame.srcdoc = result.html.replace(/<img class="hm-boot"[^>]*>/, "");
    } catch (error) {
      deliver({ type: "htmi:error", message: (error as Error).message });
    }
  };
}

/**
 * The frame's window as the review code sees it. A frame that runs no scripts never calls
 * back into script on its own, so timers, animation frames and observers come from this
 * page; everything else (size, scroll, selection, constructors, postMessage) is the frame's.
 */
function frameWindow(win: Window, deliver: (m: ViewerMessage) => void): Window {
  // The review page talks to its host through window.parent. Here the host is this script, so
  // its messages are handed over directly (a postMessage from here would name this page, not
  // the frame, as the sender), and messages to the frame look as if they came from that parent.
  const parent = { postMessage: (m: ViewerMessage) => deliver(m) };
  const own: Record<string, unknown> = {
    parent,
    addEventListener: (type: string, listener: (e: unknown) => void, options?: unknown) =>
      win.addEventListener(
        type,
        type === "message"
          ? (e: Event) => {
              const m = e as MessageEvent;
              listener({ data: m.data, origin: m.origin, source: m.source === window ? parent : m.source });
            }
          : (listener as EventListener),
        options as AddEventListenerOptions,
      ),
    setTimeout: (f: () => void, ms?: number) => setTimeout(f, ms),
    clearTimeout: (id: number) => clearTimeout(id),
    setInterval: (f: () => void, ms?: number) => setInterval(f, ms),
    clearInterval: (id: number) => clearInterval(id),
    requestAnimationFrame: (f: FrameRequestCallback) => requestAnimationFrame(f),
    cancelAnimationFrame: (id: number) => cancelAnimationFrame(id),
    queueMicrotask: (f: () => void) => queueMicrotask(f),
    ResizeObserver,
    MutationObserver,
    IntersectionObserver,
  };
  return new Proxy(win, {
    get(target, key) {
      if (typeof key === "string" && key in own) return own[key];
      const value = Reflect.get(target, key);
      // Methods such as getComputedStyle and getSelection need the frame's window as `this`;
      // constructors (capitalized) are returned as they are.
      return typeof value === "function" && typeof key === "string" && !/^[A-Z]/.test(key) ? value.bind(target) : value;
    },
  });
}

/** Safari and every iOS browser; not Chromium-based browsers, whose user agents also name AppleWebKit. */
function isWebKit(): boolean {
  const ua = navigator.userAgent;
  return /AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg\/|OPR\//.test(ua);
}
