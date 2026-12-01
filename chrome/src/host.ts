/**
 * What the Chrome extension provides to content.ts: storage that outlives a page, and the
 * viewer, a sandboxed extension page with an opaque origin that builds the review page.
 * The userscript build replaces this module with host-userscript.ts.
 */

declare const chrome: {
  runtime: { getURL(path: string): string };
  storage: {
    local: {
      get(key: string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(key: string): Promise<void>;
    };
  };
};

export interface Store {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

export const store: Store = {
  get: async (key) => (await chrome.storage.local.get(key))[key],
  set: (key, value) => chrome.storage.local.set({ [key]: value }),
  remove: (key) => chrome.storage.local.remove(key),
};

/** A message from the viewer: ready, needs files, built, an error; then the review page's own messages. */
export type ViewerMessage = Record<string, unknown> & { type?: string };

/**
 * Start the viewer in `frame`. The extension's viewer answers with window messages from the
 * frame, which content.ts receives; `deliver` is for hosts that answer in process.
 * Returns how to send the viewer a message.
 */
export function startViewer(frame: HTMLIFrameElement, _deliver: (m: ViewerMessage) => void): (m: object) => void {
  frame.src = chrome.runtime.getURL("viewer.html");
  return (m) => frame.contentWindow?.postMessage(m, "*");
}
