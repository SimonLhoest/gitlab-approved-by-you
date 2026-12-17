// Test harness: runs the extension's content script and popup in jsdom, against a mocked GitLab
// API and mocked extension storage.
import { JSDOM, VirtualConsole } from "jsdom";

const extensionDir = new URL("../extension/", import.meta.url);
const read = (name) => Deno.readTextFile(new URL(name, extensionDir));
const settingsSource = await read("settings.js");
const contentSource = await read("content.js");
const popupSource = await read("popup.js");
const popupHtml = await read("popup.html");

export const ORIGIN = "https://gitlab.example";
export const PROJECT = "/acme/platform/api";
export const ME = { id: 1, username: "alex", name: "Alex Morgan", avatar_url: "/uploads/alex.png" };
export const SAM = { id: 2, username: "sam", name: "Sam Rivera", avatar_url: "/uploads/sam.png" };
export const JORDAN = { id: 3, username: "jordan", name: "Jordan Lee", avatar_url: "" };
export const TAYLOR = { id: 4, username: "taylor", name: "Taylor Kim", avatar_url: "" };
export const NOTIFICATIONS_KEY = `notifications:${ORIGIN}`;
export const watchKey = (iid) => `watch:${ORIGIN}${PROJECT}!${iid}`;
export const reviewedKey = (iid) => `reviewed:${ORIGIN}${PROJECT}!${iid}`;
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function checks() {
  const failures = [];
  return {
    assert(condition, message) {
      if (condition) {
        console.log(`  ok  ${message}`);
      } else {
        failures.push(message);
        console.log(`  FAIL  ${message}`);
      }
    },
    finish() {
      console.log(failures.length ? `\nFAILED (${failures.length})` : "\nPASSED");
      Deno.exit(failures.length ? 1 : 0);
    }
  };
}

let noteSeq = 1000;
export function note(author, body, { resolvable = true, resolved = false, resolvedBy = null, system = false, at } = {}) {
  noteSeq += 1;
  return {
    id: noteSeq,
    author,
    body,
    resolvable,
    resolved,
    resolved_by: resolvedBy,
    resolved_at: resolved ? "2026-12-17T09:30:00Z" : null,
    system,
    created_at: at ?? `2026-12-17T09:${String(noteSeq % 60).padStart(2, "0")}:00Z`
  };
}

// Extension storage with separate "local" and "sync" areas, like Chrome.
export function createStorage({ local = {}, sync = {} } = {}) {
  const listeners = [];
  const area = (name, data) => ({
    data,
    get: async (key) => {
      if (key === null || key === undefined) return structuredClone(data);
      return key in data ? { [key]: structuredClone(data[key]) } : {};
    },
    set: async (items) => {
      const changes = {};
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: data[key], newValue: structuredClone(value) };
        data[key] = structuredClone(value);
      }
      listeners.forEach((listener) => listener(changes, name));
    },
    remove: async (key) => {
      const oldValue = data[key];
      delete data[key];
      listeners.forEach((listener) => listener({ [key]: { oldValue } }, name));
    }
  });
  return {
    local: area("local", local),
    sync: area("sync", sync),
    onChanged: { addListener: (listener) => listeners.push(listener) }
  };
}

export function gitlabPage(body, page = "projects:merge_requests:index") {
  return `<!doctype html><html><head><meta property="og:site_name" content="GitLab"><meta name="csrf-token" content="x"></head><body data-page="${page}">${body}</body></html>`;
}

export const TOP_BAR = `<header class="super-topbar"><div class="gl-flex gl-justify-end gl-gap-3"><div class="gl-flex gl-items-center gl-justify-between gl-gap-0">
  <a aria-label="To-Do list" href="/dashboard/todos" class="dashboard-shortcuts-button gl-relative gl-flex gl-items-center gl-justify-center shortcuts-todos js-todos-count gl-basis-1/3 gl-button btn btn-default btn-default-tertiary !gl-px-3" data-testid="todos-shortcut-button"><svg class="gl-icon s16 gl-shrink-0"><use href="/assets/icons-abc.svg#todo-done"></use></svg><span class="gl-text-sm gl-font-semibold">7</span></a>
</div></div></header>`;

// Runs settings.js and content.js on a page, with `api(url)` answering GitLab API requests.
// `chrome: false` mimics Safari, which has no synced storage area. `notifications` sets the
// site's desktop notification permission, and `answer` what asking for it returns.
export function createPage({
  url, html, api, storage = createStorage(), visible = true, chrome = true, notifications, answer = "granted"
}) {
  const jsdomErrors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.sendTo(console, { omitJSDOMErrors: true });
  virtualConsole.on("jsdomError", (error) => jsdomErrors.push(error.message));
  const dom = new JSDOM(html, { url, runScripts: "outside-only", pretendToBeVisual: visible, virtualConsole });
  const { window } = dom;
  window.CSS ??= {};
  window.CSS.escape ??= (value) => String(value).replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`);
  // Start the 5-minute check and show grouped desktop notifications almost immediately.
  const fast = { 5000: 20, 1500: 30 };
  const realSetTimeout = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, fast[ms] ?? ms, ...args);
  let now = Date.parse("2026-12-17T10:00:00Z");
  window.Date.now = () => now;

  const desktop = [];
  if (notifications) {
    window.Notification = class extends window.EventTarget {
      static permission = notifications;
      static requestPermission() {
        window.Notification.permission = answer;
        return Promise.resolve(answer);
      }
      constructor(title, options = {}) {
        super();
        Object.assign(this, { title, ...options, closed: false });
        desktop.push(this);
      }
      close() {
        this.closed = true;
      }
    };
  }

  const requests = [];
  window.fetch = async (input, options) => {
    const target = new URL(input, ORIGIN);
    requests.push(`${target.pathname}${target.search}`);
    if (options?.credentials !== "same-origin") throw new Error(`missing same-origin credentials for ${target.pathname}`);
    await sleep(1);
    const body = api(target);
    if (body === undefined) return { ok: false, status: 404, json: async () => ({}), headers: { get: () => null } };
    return { ok: true, status: 200, json: async () => structuredClone(body), headers: { get: () => null } };
  };

  const storageApi = chrome ? storage : { local: storage.local, onChanged: storage.onChanged };
  window[chrome ? "chrome" : "browser"] = { storage: storageApi };

  return {
    window,
    document: window.document,
    storage,
    store: storage.local.data,
    requests,
    desktop,
    navigations: () => jsdomErrors.filter((message) => message.includes("navigation")).length,
    advance: (ms) => { now += ms; },
    run: () => {
      window.eval(settingsSource);
      window.eval(contentSource);
    }
  };
}

// Opens popup.html with settings.js and popup.js.
export async function openPopup({ storage = createStorage(), version = "1.2.3" } = {}) {
  const dom = new JSDOM(popupHtml.replace(/<script[^>]*><\/script>/g, ""), {
    runScripts: "outside-only",
    url: "chrome-extension://test/popup.html"
  });
  const { window } = dom;
  window.chrome = { storage, runtime: { getManifest: () => ({ version }) } };
  window.eval(settingsSource);
  window.eval(popupSource);
  await sleep(20);
  return { window, document: window.document, storage };
}
