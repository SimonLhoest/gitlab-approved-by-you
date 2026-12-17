(() => {
  "use strict";

  const API_ROOT = "/api/v4";
  const LOG_PREFIX = "[GitLab Approved by You]";
  const CACHE_TTL_MS = 60 * 1000;
  const MAX_CONCURRENT_REQUESTS = 6;
  const MAX_DISCUSSION_PAGES = 20;
  const POLL_INTERVAL_MS = 5 * 60 * 1000;
  const MAX_NOTIFICATIONS = 50;
  const MAX_DESKTOP_NOTIFICATIONS = 3;
  const DESKTOP_BATCH_MS = 1500;
  const REVIEWED_KEY_PREFIX = "reviewed:";
  const WATCH_KEY_PREFIX = "watch:";
  const NOTIFICATIONS_KEY = `notifications:${location.origin}`;
  const POLL_KEY = `poll:${location.origin}`;
  const SVG_NS = "http://www.w3.org/2000/svg";
  // A rounded warning triangle with the exclamation mark cut out, on GitLab's 16px icon grid.
  const WARNING_ICON_PATH = "M7.36 2.5Q8 1.25 8.64 2.5L14.16 13.25Q14.8 14.5 13.4 14.5H2.6" +
    "Q1.2 14.5 1.84 13.25ZM8 5.5A.8.8 0 0 1 8.8 6.3V9.3A.8.8 0 0 1 7.2 9.3V6.3A.8.8 0 0 1 8 5.5Z" +
    "M8 11.2A.95.95 0 1 1 8 13.1A.95.95 0 1 1 8 11.2Z";
  // Used only if GitLab's own icon sprite can't be found.
  const BELL_ICON_PATH = "M8 1a1 1 0 0 1 1 1v.6a4.5 4.5 0 0 1 3.5 4.4v2.7l1.27 1.9A.9.9 0 0 1 13 13H3" +
    "a.9.9 0 0 1-.77-1.4L3.5 9.7V7A4.5 4.5 0 0 1 7 2.6V2a1 1 0 0 1 1-1ZM6.27 14h3.46a1.75 1.75 0 0 1-3.46 0Z";
  const ROW_SELECTOR = [
    "li.merge-request",
    'li[data-testid="issuable-container"]',
    'li[data-testid="issuable-item-wrapper"]'
  ].join(", ");
  const TODO_COUNTER_SELECTOR = '[data-testid="todos-shortcut-button"]';
  const OWN_ELEMENTS_SELECTOR = [
    "[data-copilot-kind]",
    ".copilot-bell",
    ".copilot-bell-panel",
    ".copilot-unread-dot",
    ".copilot-new-dot"
  ].join(", ");

  if (!isGitLabPage()) {
    return;
  }
  // If Safari ever loads two copies of the extension, only the first one works on the page.
  if (document.documentElement.dataset.gitlabApprovedByYou) {
    return;
  }
  document.documentElement.dataset.gitlabApprovedByYou = "active";

  const extensionApi = globalThis.browser ?? globalThis.chrome;
  const storageArea = extensionApi?.storage?.local;
  const shared = globalThis.gitlabApprovedByYou;
  const DEFAULT_SETTINGS = shared?.DEFAULT_SETTINGS ?? {};
  const SETTINGS_KEY = shared?.SETTINGS_KEY ?? "settings";
  // Chrome syncs settings between computers; Safari keeps them on this Mac.
  const settingsArea = extensionApi?.storage?.sync ?? storageArea;
  const settingsAreaName = extensionApi?.storage?.sync ? "sync" : "local";
  const responseCache = new Map();
  const requestQueue = [];
  const pendingRows = new Set();
  const pageMarks = new Map();
  const desktopNotifications = new Map();
  const relativeTime = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const listFormat = new Intl.ListFormat("en", { style: "long", type: "conjunction" });
  const pageDetails = parseMergeRequestPath(location.pathname);
  let activeRequests = 0;
  let flushScheduled = false;
  let pageMarksScheduled = false;
  let currentUserPromise;
  let reviewedStatesPromise;
  let notifications = [];
  let notificationsQueue = Promise.resolve();
  let desktopQueue = [];
  let desktopFlushScheduled = false;
  let watchedPage = null;
  let polling = false;
  let trackingStarted = false;
  let bell = null;
  let panel = null;
  let settings = { ...DEFAULT_SETTINGS };

  function isGitLabPage() {
    return Boolean(document.body?.dataset.page) && Boolean(document.querySelector(
      'meta[property="og:site_name"][content="GitLab"], meta[name="csrf-token"]'
    ));
  }

  // ---------------------------------------------------------------------------------------
  // Settings from the toolbar popup
  // ---------------------------------------------------------------------------------------

  function featureOn(id) {
    return settings[id] !== false;
  }

  function trackingOn() {
    return featureOn("notificationBell") || featureOn("updateDots");
  }

  // Desktop notifications go through the browser's permission for the GitLab site, which you
  // give from the bell panel.
  function desktopNotificationsOn() {
    return featureOn("notificationBell") && featureOn("desktopNotifications") &&
      typeof globalThis.Notification === "function" && Notification.permission === "granted";
  }

  async function loadSettings() {
    if (!settingsArea) {
      return;
    }
    try {
      settings = { ...DEFAULT_SETTINGS, ...(await settingsArea.get(SETTINGS_KEY))?.[SETTINGS_KEY] };
    } catch (error) {
      console.warn(`${LOG_PREFIX} Unable to load settings.`, error);
    }
    extensionApi.storage.onChanged?.addListener((changes, areaName) => {
      if (areaName === settingsAreaName && changes[SETTINGS_KEY]) {
        applySettings(changes[SETTINGS_KEY].newValue);
      }
    });
  }

  function applySettings(next) {
    settings = { ...DEFAULT_SETTINGS, ...next };
    // Redraw from scratch: switched-off features disappear and switched-on ones come back.
    const panelWasOpen = Boolean(panel);
    closePanel();
    bell?.remove();
    bell = null;
    document.querySelectorAll("[data-copilot-kind], .copilot-unread-dot, .copilot-new-dot")
      .forEach((node) => node.remove());
    document.querySelectorAll(ROW_SELECTOR).forEach(queueRow);
    ensureBell();
    if (panelWasOpen && bell) {
      openPanel();
    }
    applyPageMarks();
    startTracking().catch((error) => {
      console.warn(`${LOG_PREFIX} Unable to start update tracking.`, error);
    });
  }

  // ---------------------------------------------------------------------------------------
  // Merge request references and the GitLab API
  // ---------------------------------------------------------------------------------------

  function mergeRequestDetails(projectPath, iid) {
    const key = `${projectPath}!${iid}`;
    return {
      projectPath,
      project: encodeURIComponent(projectPath.replace(/^\//, "")),
      iid: String(iid),
      key,
      path: `${projectPath}/-/merge_requests/${iid}`,
      storageKey: `${REVIEWED_KEY_PREFIX}${location.origin}${key}`,
      watchKey: `${WATCH_KEY_PREFIX}${location.origin}${key}`
    };
  }

  function parseMergeRequestPath(pathname) {
    const match = pathname.match(/^(.*)\/-\/merge_requests\/(\d+)(?:\/|$)/);
    return match ? mergeRequestDetails(match[1], match[2]) : null;
  }

  function getMergeRequestDetails(link) {
    const url = new URL(link.href, location.origin);
    return url.origin === location.origin ? parseMergeRequestPath(url.pathname) : null;
  }

  function scheduleRequest(task) {
    return new Promise((resolve, reject) => {
      requestQueue.push({ task, resolve, reject });
      drainRequestQueue();
    });
  }

  function drainRequestQueue() {
    while (activeRequests < MAX_CONCURRENT_REQUESTS && requestQueue.length > 0) {
      const { task, resolve, reject } = requestQueue.shift();
      activeRequests += 1;
      task().then(resolve, reject).finally(() => {
        activeRequests -= 1;
        drainRequestQueue();
      });
    }
  }

  function apiRequest(path) {
    return scheduleRequest(async () => {
      const response = await fetch(`${API_ROOT}${path}`, {
        credentials: "same-origin",
        headers: { Accept: "application/json" }
      });
      if (!response.ok) {
        throw new Error(`GitLab API returned ${response.status} for ${path}`);
      }
      return { data: await response.json(), nextPage: response.headers.get("X-Next-Page") };
    });
  }

  function cached(key, load) {
    const entry = responseCache.get(key);
    if (entry && Date.now() - entry.createdAt < CACHE_TTL_MS) {
      return entry.promise;
    }

    const promise = load();
    responseCache.set(key, { createdAt: Date.now(), promise });
    promise.catch(() => {
      if (responseCache.get(key)?.promise === promise) {
        responseCache.delete(key);
      }
    });
    return promise;
  }

  function getCurrentUser() {
    currentUserPromise ??= apiRequest("/user")
      .then(({ data }) => data)
      .catch((error) => {
        console.warn(`${LOG_PREFIX} Unable to identify the current user.`, error);
        return null;
      });
    return currentUserPromise;
  }

  function getApproval(details) {
    return cached(`approvals:${details.key}`, async () => (
      await apiRequest(`/projects/${details.project}/merge_requests/${details.iid}/approvals`)
    ).data);
  }

  function getMergeRequest(details) {
    return cached(`merge-request:${details.key}`, async () => (
      await apiRequest(`/projects/${details.project}/merge_requests/${details.iid}`)
    ).data);
  }

  function getDiscussions(details) {
    return cached(`discussions:${details.key}`, async () => {
      const discussions = [];
      let page = "1";
      for (let fetched = 0; page && fetched < MAX_DISCUSSION_PAGES; fetched += 1) {
        const { data, nextPage } = await apiRequest(
          `/projects/${details.project}/merge_requests/${details.iid}/discussions?per_page=100&page=${page}`
        );
        discussions.push(...data);
        page = nextPage;
      }
      return discussions;
    });
  }

  // ---------------------------------------------------------------------------------------
  // Your threads: the resolvable discussions you started
  // ---------------------------------------------------------------------------------------

  function collectMyThreads(discussions, userId) {
    const threads = [];
    for (const discussion of discussions) {
      const allNotes = discussion.notes ?? [];
      const [firstNote] = allNotes;
      const resolvableNotes = allNotes.filter((note) => note.resolvable);
      if (
        !firstNote ||
        firstNote.system ||
        firstNote.author?.id !== userId ||
        resolvableNotes.length === 0
      ) {
        continue;
      }

      const resolvers = resolvableNotes.filter((note) => note.resolved_by);
      threads.push({
        id: discussion.id,
        notes: allNotes.filter((note) => !note.system),
        resolved: resolvableNotes.every((note) => note.resolved),
        resolvedBy: resolvers[0]?.resolved_by ?? null,
        resolvedAt: resolvers.map((note) => note.resolved_at).filter(Boolean).sort().at(-1) ?? null
      });
    }
    return threads;
  }

  function summarizeThreads(threads, userId) {
    let resolved = 0;
    let answered = 0;
    for (const thread of threads) {
      if (thread.resolved) {
        resolved += 1;
      } else if (thread.notes.at(-1)?.author?.id !== userId) {
        // Someone else had the last word on this open thread, so it is waiting for you.
        answered += 1;
      }
    }
    return { resolved, total: threads.length, answered };
  }

  // ---------------------------------------------------------------------------------------
  // Updates on your threads
  //
  // For each merge request where you started threads, the extension remembers the notes it
  // has seen in them and whether they were resolved. Notes from someone else that weren't
  // there before become "reply" notifications, and threads that someone else resolved become
  // "resolved" notifications. The first time a merge request is seen only sets that baseline.
  // With desktop notifications on, background GitLab tabs keep checking so that new
  // notifications also reach you while you work elsewhere.
  // ---------------------------------------------------------------------------------------

  async function recordThreadUpdates(details, threads, user, title) {
    if (!storageArea) {
      return;
    }

    const stored = (await storageArea.get(details.watchKey))?.[details.watchKey];
    if (threads.length === 0) {
      if (stored) {
        await storageArea.remove(details.watchKey);
      }
      return;
    }

    const knownTitle = title || stored?.title || "";
    const events = stored ? findUpdates(details, threads, stored, user, knownTitle) : [];
    await storageArea.set({
      [details.watchKey]: {
        projectPath: details.projectPath,
        iid: details.iid,
        title: knownTitle,
        threads: Object.fromEntries(threads.map((thread) => [
          thread.id,
          { notes: thread.notes.map((note) => note.id), resolved: thread.resolved }
        ]))
      }
    });
    if (events.length > 0) {
      await addNotifications(events);
    }
  }

  function findUpdates(details, threads, stored, user, title) {
    const events = [];
    for (const thread of threads) {
      // A thread missing from the baseline was started since, so all of its replies are new.
      const before = stored.threads?.[thread.id] ?? { notes: [], resolved: false };
      const known = new Set(before.notes);
      const [comment] = thread.notes;
      for (const note of thread.notes) {
        if (!known.has(note.id) && note.author?.id !== user.id) {
          events.push(createEvent("reply", details, title, thread, note, note.author, note.body, note.created_at));
        }
      }
      if (thread.resolved && !before.resolved && thread.resolvedBy && thread.resolvedBy.id !== user.id) {
        events.push(createEvent(
          "resolved", details, title, thread, comment, thread.resolvedBy, comment.body, thread.resolvedAt
        ));
      }
    }
    return events;
  }

  function createEvent(type, details, title, thread, note, author, body, at) {
    return {
      id: type === "reply" ? `reply:${note.id}` : `resolved:${thread.id}:${at ?? ""}`,
      type,
      mr: details.key,
      path: details.path,
      iid: details.iid,
      title,
      discussionId: thread.id,
      noteId: note.id,
      author: {
        name: author?.name || author?.username || "Someone",
        avatarUrl: author?.avatar_url ?? ""
      },
      excerpt: excerpt(body),
      at: at || new Date().toISOString(),
      read: false
    };
  }

  function excerpt(text, max = 140) {
    const plain = String(text ?? "").replace(/\s+/g, " ").trim();
    return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
  }

  function updateNotifications(change) {
    const run = notificationsQueue.then(async () => {
      const current = (await storageArea.get(NOTIFICATIONS_KEY))?.[NOTIFICATIONS_KEY] ?? [];
      const next = change(current);
      if (next !== current) {
        await storageArea.set({ [NOTIFICATIONS_KEY]: next });
        setNotifications(next);
      }
    });
    notificationsQueue = run.catch(() => {});
    return run;
  }

  function addNotifications(events) {
    let fresh = [];
    return updateNotifications((current) => {
      const known = new Set(current.map((notification) => notification.id));
      fresh = events.filter((event) => !known.has(event.id));
      if (fresh.length === 0) {
        return current;
      }
      return [...fresh, ...current]
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .slice(0, MAX_NOTIFICATIONS);
    }).then(() => queueDesktopNotifications(fresh));
  }

  function markRead(matches) {
    return updateNotifications((current) => (
      current.some((notification) => !notification.read && matches(notification))
        ? current.map((notification) => (
          !notification.read && matches(notification) ? { ...notification, read: true } : notification
        ))
        : current
    ));
  }

  async function loadNotifications() {
    extensionApi.storage.onChanged?.addListener((changes, areaName) => {
      if (areaName === "local" && changes[NOTIFICATIONS_KEY]) {
        setNotifications(changes[NOTIFICATIONS_KEY].newValue ?? []);
      }
    });
    setNotifications((await storageArea.get(NOTIFICATIONS_KEY))?.[NOTIFICATIONS_KEY] ?? []);
  }

  function setNotifications(next) {
    notifications = next;
    closeSeenDesktopNotifications();
    updateBell();
    if (panel) {
      renderPanel();
    }
    for (const row of document.querySelectorAll(ROW_SELECTOR)) {
      const details = readRow(row);
      if (details) {
        syncUnreadDot(row, details);
      }
    }
    if (watchedPage) {
      claimPageUpdates(watchedPage);
    }
  }

  function unreadFor(key) {
    return notifications.filter((notification) => !notification.read && notification.mr === key);
  }

  async function maybePoll() {
    if (polling || !storageArea || !trackingOn()) {
      return;
    }
    if (document.visibilityState !== "visible" && !desktopNotificationsOn()) {
      return;
    }
    polling = true;
    try {
      // Tabs share the schedule, so only one of them checks every few minutes.
      const lastPoll = (await storageArea.get(POLL_KEY))?.[POLL_KEY] ?? 0;
      if (Date.now() - lastPoll < POLL_INTERVAL_MS) {
        return;
      }
      await storageArea.set({ [POLL_KEY]: Date.now() });
      const user = await getCurrentUser();
      if (user) {
        await pollWatchedMergeRequests(user);
      }
    } catch (error) {
      console.warn(`${LOG_PREFIX} Unable to check for updates on your comments.`, error);
    } finally {
      polling = false;
    }
  }

  async function pollWatchedMergeRequests(user) {
    const prefix = `${WATCH_KEY_PREFIX}${location.origin}`;
    const watches = Object.entries((await storageArea.get(null)) ?? {})
      .filter(([key]) => key.startsWith(prefix))
      .map(([, watch]) => watch);
    const byProject = new Map();
    for (const watch of watches) {
      byProject.set(watch.projectPath, [...(byProject.get(watch.projectPath) ?? []), watch]);
    }

    const checks = [];
    for (const [projectPath, projectWatches] of byProject) {
      for (let start = 0; start < projectWatches.length; start += 50) {
        checks.push(checkProject(projectPath, projectWatches.slice(start, start + 50), user));
      }
    }
    await Promise.all(checks);
  }

  async function checkProject(projectPath, watches, user) {
    const project = encodeURIComponent(projectPath.replace(/^\//, ""));
    const iids = watches.map((watch) => `iids[]=${encodeURIComponent(watch.iid)}`).join("&");
    const { data } = await apiRequest(`/projects/${project}/merge_requests?state=all&per_page=100&${iids}`);
    const mergeRequests = new Map(data.map((mergeRequest) => [String(mergeRequest.iid), mergeRequest]));

    await Promise.all(watches.map(async (watch) => {
      const details = mergeRequestDetails(projectPath, watch.iid);
      const mergeRequest = mergeRequests.get(String(watch.iid));
      if (!mergeRequest) {
        await storageArea.remove(details.watchKey);
        return;
      }
      try {
        const threads = collectMyThreads(await getDiscussions(details), user.id);
        await recordThreadUpdates(details, threads, user, mergeRequest.title);
        // Merged and closed merge requests get one last check, then stop being watched.
        if (mergeRequest.state !== "opened") {
          await storageArea.remove(details.watchKey);
        }
      } catch (error) {
        console.warn(`${LOG_PREFIX} Unable to check ${details.key} for updates.`, error);
      }
    }));
  }

  // ---------------------------------------------------------------------------------------
  // "Reviewed" marks: set when you submit a review in GitLab
  // ---------------------------------------------------------------------------------------

  function getReviewedStates() {
    reviewedStatesPromise ??= loadReviewedStates().catch((error) => {
      console.warn(`${LOG_PREFIX} Unable to load reviewed merge requests.`, error);
      return null;
    });
    return reviewedStatesPromise;
  }

  async function loadReviewedStates() {
    if (!storageArea) {
      throw new Error("Extension storage is unavailable.");
    }

    const stored = await storageArea.get(null);
    const states = new Map(
      Object.entries(stored ?? {}).filter(([key]) => key.startsWith(REVIEWED_KEY_PREFIX))
    );
    extensionApi.storage.onChanged?.addListener((changes, areaName) => {
      if (areaName !== "local") {
        return;
      }
      for (const [key, { newValue }] of Object.entries(changes)) {
        if (!key.startsWith(REVIEWED_KEY_PREFIX)) {
          continue;
        }
        if (newValue) {
          states.set(key, newValue);
        } else {
          states.delete(key);
        }
        // A review submitted in another tab shows up in this list right away.
        for (const row of document.querySelectorAll(ROW_SELECTOR)) {
          if (readRow(row)?.storageKey === key) {
            queueRow(row);
          }
        }
      }
    });
    return states;
  }

  async function markReviewedBySubmittingReview(details) {
    try {
      await storageArea.set({
        [details.storageKey]: { reviewedAt: new Date().toISOString(), source: "review" }
      });
    } catch (error) {
      console.warn(`${LOG_PREFIX} Unable to save the reviewed state.`, error);
    }
  }

  // Submitting a review in GitLab's review drawer (button, Enter, or Cmd/Ctrl+Enter) marks the
  // merge request as reviewed.
  function watchReviewSubmissions(details) {
    const inReviewForm = (target) => target instanceof Element &&
      Boolean(target.closest('form[data-testid="submit-gl-form"]'));
    document.addEventListener("submit", (event) => {
      if (inReviewForm(event.target)) {
        markReviewedBySubmittingReview(details);
      }
    }, true);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && inReviewForm(event.target)) {
        markReviewedBySubmittingReview(details);
      }
    }, true);
  }

  // ---------------------------------------------------------------------------------------
  // Merge request list
  // ---------------------------------------------------------------------------------------

  function readRow(row) {
    const link = row.querySelector('a[data-testid="issuable-title-link"]') ??
      row.querySelector('a[href*="/-/merge_requests/"]');
    const details = link && getMergeRequestDetails(link);
    return details && row.querySelector("ul.controls") ? details : null;
  }

  function rowTitle(row) {
    return row.querySelector('a[data-testid="issuable-title-link"]')?.textContent.trim() ?? "";
  }

  function isStillShowing(row, details) {
    return row.isConnected && readRow(row)?.key === details.key;
  }

  function isAuthoredBy(row, user) {
    const author = row.querySelector('[data-testid="issuable-author"]');
    return author?.dataset.userId === String(user.id) ||
      (Boolean(author?.dataset.username) && author.dataset.username === user.username);
  }

  function isOpenMergeRequest(row, approval) {
    if (approval.state) {
      return approval.state === "opened";
    }
    return !row.querySelector('[data-testid="issuable-status"]')?.textContent.trim();
  }

  function setText(element, text) {
    if (element.textContent !== text) {
      element.textContent = text;
    }
  }

  function topLevelControl(controls, element) {
    return [...controls.children].find((child) => child.contains(element)) ?? null;
  }

  function insertAfter(controls, anchor, control) {
    if (anchor) {
      anchor.after(control);
    } else {
      controls.append(control);
    }
  }

  function findApprovalButton(container) {
    const button = container.querySelector('button[data-testid="mr-approvals"]');
    if (button) {
      return button;
    }

    const approved = [...container.querySelectorAll("ul.controls button, ul.controls span")]
      .find((element) => (
        !element.closest("[data-copilot-kind]") && element.textContent.trim() === "Approved"
      ));
    return approved?.closest("button") ?? null;
  }

  function findApprovalSlot(controls) {
    const approvalButton = findApprovalButton(controls);
    if (approvalButton) {
      return topLevelControl(controls, approvalButton);
    }

    // GitLab always renders the reviewers and approval-status wrappers, in that order.
    return [...controls.children]
      .filter((child) => child.classList.contains("empty:gl-hidden"))[1] ?? null;
  }

  function findDiscussionsControl(controls) {
    const icon = [...controls.querySelectorAll('.gl-badge svg[data-testid="comments-icon"]')]
      .find((element) => !element.closest("[data-copilot-kind]"));
    return icon ? topLevelControl(controls, icon) : null;
  }

  function createBadgeControl(kind, details, controlClass, buttonClass) {
    const control = document.createElement("li");
    control.className = controlClass;
    control.dataset.copilotKind = kind;
    control.dataset.copilotMr = details.key;

    const button = document.createElement("button");
    button.type = "button";
    button.className = buttonClass;

    const badge = document.createElement("span");
    badge.className = "gl-badge badge badge-pill copilot-badge";

    const content = document.createElement("span");
    content.className = "gl-badge-content";

    badge.append(content);
    button.append(badge);
    control.append(button);
    return control;
  }

  function syncApprovedBadge(row, details, approvedByMe) {
    const existing = row.querySelector('[data-copilot-kind="approved-by-you"]');
    if (!approvedByMe) {
      existing?.remove();
      return;
    }
    if (existing) {
      return;
    }

    const approvedButton = findApprovalButton(row);
    const controls = approvedButton?.closest("ul.controls");
    const approvalControl = controls && topLevelControl(controls, approvedButton);
    const approvedBadge = approvedButton?.querySelector(".gl-badge");
    if (!approvalControl || !approvedBadge) {
      return;
    }

    const control = document.createElement("li");
    control.className = "!gl-mr-0";
    control.dataset.copilotKind = "approved-by-you";
    control.dataset.copilotMr = details.key;

    const button = approvedButton.cloneNode(true);
    button.removeAttribute("aria-label");
    button.removeAttribute("data-testid");
    button.title = "You approved this merge request";

    const badge = button.querySelector(".gl-badge");
    badge.classList.remove("badge-success");
    badge.classList.add("copilot-badge", "copilot-approved-by-you");
    badge.querySelector(".gl-badge-icon")?.remove();
    badge.querySelector(".gl-badge-content").textContent = "Approved";

    control.append(button);
    (row.querySelector('[data-copilot-kind="approval-count"]') ?? approvalControl).after(control);
  }

  function syncApprovalCount(row, details, approvers) {
    let control = row.querySelector('[data-copilot-kind="approval-count"]');
    const approvedButton = findApprovalButton(row);
    const controls = approvedButton?.closest("ul.controls");
    const approvalControl = controls && topLevelControl(controls, approvedButton);
    if (approvers.length < 2 || !approvalControl) {
      control?.remove();
      return;
    }

    if (!control) {
      control = createBadgeControl(
        "approval-count",
        details,
        "!gl-mr-0",
        "!gl-cursor-default gl-rounded-pill gl-border-none gl-bg-transparent gl-p-0 gl-mt-1"
      );
      control.querySelector(".gl-badge").classList.add("copilot-approval-count");
    }
    // Always directly after GitLab's own "Approved" badge.
    if (control.previousElementSibling !== approvalControl) {
      approvalControl.after(control);
    }

    setText(control.querySelector(".gl-badge-content"), String(approvers.length));
    const names = approvers.map(({ user }) => user?.name).filter(Boolean);
    const tooltip = `${approvers.length} approvals${names.length ? `: ${names.join(", ")}` : ""}`;
    const button = control.querySelector("button");
    button.title = tooltip;
    button.setAttribute("aria-label", tooltip);
  }

  function syncReviewedBadge(row, details, record) {
    let control = row.querySelector('[data-copilot-kind="reviewed"]');
    if (!record) {
      control?.remove();
      return;
    }

    if (!control) {
      const controls = row.querySelector("ul.controls");
      control = createBadgeControl(
        "reviewed",
        details,
        "!gl-mr-0",
        "!gl-cursor-default gl-rounded-pill gl-border-none gl-bg-transparent gl-p-0 gl-mt-1"
      );
      control.querySelector(".gl-badge").classList.add("copilot-reviewed-by-you");
      control.querySelector(".gl-badge-content").textContent = "Reviewed";
      insertAfter(
        controls,
        row.querySelector('[data-copilot-kind="approval-count"]') ?? findApprovalSlot(controls),
        control
      );
    }

    const label = record.source === "review"
      ? `You submitted a review${formatReviewDate(record.reviewedAt)}`
      : `You marked this as reviewed${formatReviewDate(record.reviewedAt)}`;
    const button = control.querySelector("button");
    button.title = label;
    button.setAttribute("aria-label", label);
  }

  function formatReviewDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : ` on ${date.toLocaleString()}`;
  }

  function syncThreadCounter(row, details, threads) {
    let control = row.querySelector('[data-copilot-kind="thread-counter"]');
    if (!threads || threads.total === 0) {
      control?.remove();
      return;
    }

    if (!control) {
      const controls = row.querySelector("ul.controls");
      control = createBadgeControl(
        "thread-counter",
        details,
        "!gl-mr-0 gl-hidden @sm/panel:gl-inline-flex",
        "!gl-cursor-default gl-rounded-pill gl-border-none gl-bg-transparent gl-p-0"
      );
      const anchor = findDiscussionsControl(controls) ??
        row.querySelector('[data-copilot-kind="reviewed"], [data-copilot-kind="approved-by-you"]') ??
        findApprovalSlot(controls);
      insertAfter(controls, anchor, control);
    }

    const { resolved, total, answered } = threads;
    const badge = control.querySelector(".gl-badge");
    const button = control.querySelector("button");
    const summary = describeThreads(resolved, total);
    const tooltip = answered ? `${summary}\n${describeAnswered(answered)}` : summary;
    const allResolved = resolved === total;

    badge.classList.toggle("copilot-threads-open", !allResolved);
    badge.classList.toggle("copilot-threads-resolved", allResolved);
    syncAnsweredIcon(badge, answered > 0);
    setText(control.querySelector(".gl-badge-content"), `${resolved}/${total}`);
    button.title = tooltip;
    button.setAttribute("aria-label", tooltip);
  }

  function syncAnsweredIcon(badge, show) {
    const existing = badge.querySelector(".copilot-answered-icon");
    if (!show) {
      existing?.remove();
      return;
    }
    if (existing) {
      return;
    }

    const icon = createPathIcon(WARNING_ICON_PATH, "gl-badge-icon gl-icon s16 copilot-answered-icon");
    icon.querySelector("path").setAttribute("fill-rule", "evenodd");
    badge.prepend(icon);
  }

  function describeAnswered(count) {
    return count === 1
      ? "1 open comment was answered and needs your attention"
      : `${count} open comments were answered and need your attention`;
  }

  function describeThreads(resolved, total) {
    if (total === 1) {
      return resolved ? "Your only comment is closed" : "Your only comment is still open";
    }
    if (resolved === total) {
      return `All ${total} of your comments are closed`;
    }
    return `${resolved} out of your ${total} comments ${resolved === 1 ? "is" : "are"} closed`;
  }

  function syncUnreadDot(row, details) {
    const title = row.querySelector('[data-testid="issuable-title"]');
    if (!title) {
      return;
    }

    const unread = featureOn("updateDots") ? unreadFor(details.key) : [];
    let dot = title.querySelector(":scope > .copilot-unread-dot");
    if (unread.length === 0) {
      dot?.remove();
      return;
    }
    if (!dot) {
      dot = document.createElement("span");
      dot.className = "copilot-unread-dot";
      dot.setAttribute("role", "img");
      title.prepend(dot);
    }
    const label = describeUnread(unread);
    dot.title = label;
    dot.setAttribute("aria-label", label);
  }

  function describeUnread(unread) {
    const replies = unread.filter((notification) => notification.type === "reply").length;
    const resolved = unread.length - replies;
    const parts = [];
    if (replies) {
      parts.push(`${replies} new ${replies === 1 ? "reply" : "replies"}`);
    }
    if (resolved) {
      parts.push(`${resolved} ${resolved === 1 ? "comment" : "comments"} resolved`);
    }
    return `Since your last visit: ${parts.join(", ")}`;
  }

  async function processRow(row) {
    const details = readRow(row);
    if (!details) {
      return;
    }

    for (const control of row.querySelectorAll("[data-copilot-kind]")) {
      if (control.dataset.copilotMr !== details.key) {
        control.remove();
      }
    }
    syncUnreadDot(row, details);

    const [user, approval] = await Promise.all([
      getCurrentUser(),
      getApproval(details).catch((error) => {
        console.warn(`${LOG_PREFIX} Unable to inspect approvals for ${details.key}.`, error);
        return null;
      })
    ]);
    if (!user || !approval || !isStillShowing(row, details)) {
      return;
    }

    const approvers = Array.isArray(approval.approved_by) ? approval.approved_by : [];
    const approvedByMe = approvers.some(({ user: approver }) => approver?.id === user.id);
    syncApprovalCount(row, details, featureOn("approvalCount") ? approvers : []);
    syncApprovedBadge(row, details, approvedByMe && featureOn("approvedBadge"));

    const reviewable = isOpenMergeRequest(row, approval) && !isAuthoredBy(row, user);
    // Your gold "Approved" already says you reviewed it, so "Reviewed" would only repeat it.
    const showReviewed = reviewable && featureOn("reviewedBadge") &&
      !(approvedByMe && featureOn("approvedBadge"));
    const reviewedStates = showReviewed ? await getReviewedStates() : null;
    if (!isStillShowing(row, details)) {
      return;
    }
    syncReviewedBadge(row, details, reviewedStates?.get(details.storageKey) ?? null);

    const threads = reviewable && (featureOn("commentCounter") || trackingOn())
      ? await getDiscussions(details)
        .then((discussions) => collectMyThreads(discussions, user.id))
        .catch((error) => {
          console.warn(`${LOG_PREFIX} Unable to inspect threads for ${details.key}.`, error);
          return null;
        })
      : null;
    if (!isStillShowing(row, details)) {
      return;
    }
    const summary = threads && featureOn("commentCounter") ? summarizeThreads(threads, user.id) : null;
    if (summary && !featureOn("answeredWarning")) {
      summary.answered = 0;
    }
    syncThreadCounter(row, details, summary);

    if (threads && trackingOn()) {
      await recordThreadUpdates(details, threads, user, rowTitle(row)).catch((error) => {
        console.warn(`${LOG_PREFIX} Unable to record updates for ${details.key}.`, error);
      });
      if (isStillShowing(row, details)) {
        syncUnreadDot(row, details);
      }
    }
  }

  function queueRow(row) {
    pendingRows.add(row);
    if (!flushScheduled) {
      flushScheduled = true;
      setTimeout(flushRows, 0);
    }
  }

  function flushRows() {
    flushScheduled = false;
    const rows = [...pendingRows];
    pendingRows.clear();
    for (const row of rows) {
      processRow(row).catch((error) => {
        console.warn(`${LOG_PREFIX} Unable to update a merge request row.`, error);
      });
    }
  }

  function queueRowsIn(element) {
    const row = element.closest(ROW_SELECTOR);
    if (row) {
      queueRow(row);
    }
    element.querySelectorAll(ROW_SELECTOR).forEach(queueRow);
  }

  // ---------------------------------------------------------------------------------------
  // Bell in GitLab's top bar
  // ---------------------------------------------------------------------------------------

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  }

  function createPathIcon(path, className) {
    const icon = document.createElementNS(SVG_NS, "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("class", className);
    const shape = document.createElementNS(SVG_NS, "path");
    shape.setAttribute("fill", "currentColor");
    shape.setAttribute("d", path);
    icon.append(shape);
    return icon;
  }

  function createGitLabIcon(reference, name, fallbackPath, className) {
    const sprite = reference?.querySelector("use")?.getAttribute("href")?.split("#")[0];
    if (!sprite) {
      return createPathIcon(fallbackPath, className);
    }

    const icon = document.createElementNS(SVG_NS, "svg");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("class", className);
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", `${sprite}#${name}`);
    icon.append(use);
    return icon;
  }

  function ensureBell() {
    if (!storageArea || !featureOn("notificationBell") || bell?.isConnected) {
      return;
    }
    const todoCounter = document.querySelector(TODO_COUNTER_SELECTOR);
    if (!todoCounter) {
      return;
    }

    // Reuse the To-Do counter's look so the bell sits naturally among GitLab's counters.
    bell = element("button", [...todoCounter.classList]
      .filter((name) => !["shortcuts-todos", "js-todos-count", "gl-basis-1/3"].includes(name))
      .concat("copilot-bell")
      .join(" "));
    bell.type = "button";
    bell.setAttribute("aria-haspopup", "dialog");
    bell.setAttribute("aria-expanded", "false");
    bell.append(
      createGitLabIcon(todoCounter, "notifications", BELL_ICON_PATH, "gl-icon s16 gl-shrink-0"),
      element("span", "copilot-bell-count")
    );
    bell.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (panel) {
        closePanel();
      } else {
        openPanel();
      }
    });
    todoCounter.after(bell);
    updateBell();
  }

  function updateBell() {
    if (!bell) {
      return;
    }
    const unread = notifications.filter((notification) => !notification.read).length;
    const count = bell.querySelector(".copilot-bell-count");
    count.textContent = unread > 99 ? "99+" : String(unread);
    count.hidden = unread === 0;
    const label = unread
      ? `Updates on your comments: ${unread} unread`
      : "Updates on your comments";
    bell.title = label;
    bell.setAttribute("aria-label", label);
  }

  function openPanel() {
    panel = element("div", "copilot-bell-panel");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Updates on your comments");
    panel.tabIndex = -1;
    renderPanel();
    document.body.append(panel);
    positionPanel();
    bell.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", closePanelOnOutsideClick, true);
    document.addEventListener("keydown", closePanelOnEscape, true);
    window.addEventListener("resize", positionPanel);
    panel.focus({ preventScroll: true });
  }

  function closePanel() {
    panel?.remove();
    panel = null;
    bell?.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", closePanelOnOutsideClick, true);
    document.removeEventListener("keydown", closePanelOnEscape, true);
    window.removeEventListener("resize", positionPanel);
  }

  function closePanelOnOutsideClick(event) {
    if (!panel?.contains(event.target) && !bell?.contains(event.target)) {
      closePanel();
    }
  }

  function closePanelOnEscape(event) {
    if (event.key === "Escape") {
      closePanel();
      bell?.focus();
    }
  }

  function positionPanel() {
    if (!panel || !bell) {
      return;
    }
    const rect = bell.getBoundingClientRect();
    panel.style.top = `${Math.round(rect.bottom + 6)}px`;
    panel.style.right = `${Math.max(8, Math.round(document.documentElement.clientWidth - rect.right))}px`;
  }

  function renderPanel() {
    const header = element("div", "copilot-bell-header");
    header.append(element("span", "copilot-bell-heading", "Updates on your comments"));
    if (notifications.some((notification) => !notification.read)) {
      const markAll = element("button", "copilot-bell-mark-read", "Mark all as read");
      markAll.type = "button";
      markAll.addEventListener("click", () => markRead(() => true));
      header.append(markAll);
    }

    const content = notifications.length === 0
      ? element(
        "p",
        "copilot-bell-empty",
        "Nothing new. Replies to your comments and comments that get resolved will show up here."
      )
      : element("ul", "copilot-bell-list");
    for (const notification of notifications) {
      content.append(renderNotification(notification));
    }
    const prompt = renderDesktopPrompt();
    panel.replaceChildren(header, content, ...(prompt ? [prompt] : []));
  }

  function renderDesktopPrompt() {
    if (!featureOn("desktopNotifications") || typeof globalThis.Notification !== "function" ||
      Notification.permission === "granted") {
      return null;
    }
    const footer = element("div", "copilot-bell-footer");
    if (Notification.permission === "denied") {
      footer.append(element(
        "span",
        "copilot-bell-footer-text",
        "Desktop notifications are blocked for this site in your browser settings."
      ));
      return footer;
    }
    footer.append(element("span", "copilot-bell-footer-text", "Also get desktop notifications?"));
    const turnOn = element("button", "copilot-bell-action", "Turn on");
    turnOn.type = "button";
    turnOn.addEventListener("click", enableDesktopNotifications);
    const dismiss = element("button", "copilot-bell-action", "No thanks");
    dismiss.type = "button";
    dismiss.addEventListener("click", () => saveSetting("desktopNotifications", false));
    footer.append(turnOn, dismiss);
    return footer;
  }

  function describeUpdate(notification) {
    return notification.type === "reply" ? " replied to your comment" : " resolved your comment";
  }

  function describeMergeRequest(notification) {
    return notification.title ? `!${notification.iid} · ${notification.title}` : `!${notification.iid}`;
  }

  function renderNotification(notification) {
    const item = element("li", notification.read ? "copilot-bell-item" : "copilot-bell-item is-unread");
    const link = element("a", "copilot-bell-link");
    link.href = `${notification.path}#note_${notification.noteId}`;
    link.addEventListener("click", () => {
      markRead((other) => other.id === notification.id);
      closePanel();
    });

    let avatar;
    if (notification.author.avatarUrl) {
      avatar = element("img", "copilot-bell-avatar");
      avatar.src = notification.author.avatarUrl;
      avatar.alt = "";
    } else {
      avatar = element("span", "copilot-bell-avatar", notification.author.name.charAt(0).toUpperCase());
    }

    const body = element("span", "copilot-bell-body");
    const title = element("span", "copilot-bell-title");
    title.append(
      element("strong", "", notification.author.name),
      document.createTextNode(describeUpdate(notification))
    );
    body.append(title);
    if (notification.excerpt) {
      body.append(element("span", "copilot-bell-excerpt", notification.excerpt));
    }
    const meta = element("span", "copilot-bell-meta");
    meta.append(element("span", "copilot-bell-meta-reference", describeMergeRequest(notification)));
    const when = timeAgo(notification.at);
    if (when) {
      meta.append(element("span", "copilot-bell-meta-time", ` · ${when}`));
    }
    body.append(meta);

    link.append(avatar, body);
    if (!notification.read) {
      const dot = element("span", "copilot-bell-unread");
      dot.setAttribute("role", "img");
      dot.setAttribute("aria-label", "Unread");
      link.append(dot);
    }
    item.append(link);
    return item;
  }

  function timeAgo(value) {
    const seconds = (Date.parse(value) - Date.now()) / 1000;
    if (Number.isNaN(seconds)) {
      return "";
    }
    const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
    for (const [unit, size] of units) {
      if (Math.abs(seconds) >= size) {
        return relativeTime.format(Math.round(seconds / size), unit);
      }
    }
    return "just now";
  }

  // ---------------------------------------------------------------------------------------
  // Desktop notifications
  // ---------------------------------------------------------------------------------------

  function saveSetting(id, value) {
    settings = { ...settings, [id]: value };
    return settingsArea?.set({ [SETTINGS_KEY]: settings });
  }

  function requestNotificationPermission() {
    // Older Safari versions only support the callback form.
    return new Promise((resolve) => {
      const request = Notification.requestPermission(resolve);
      request?.then?.(resolve, () => resolve(Notification.permission));
    });
  }

  async function enableDesktopNotifications() {
    if (await requestNotificationPermission() === "granted") {
      showDesktopNotification("Desktop notifications are on", {
        body: "You’ll get one when someone replies to or resolves one of your comments.",
        tag: "gitlab-approved-by-you:enabled"
      });
    }
    if (panel) {
      renderPanel();
    }
  }

  // New updates are grouped for a moment, so that a burst becomes one summary and updates
  // you see right away, on the merge request open in this tab, don't notify at all.
  function queueDesktopNotifications(events) {
    if (events.length === 0 || !desktopNotificationsOn()) {
      return;
    }
    desktopQueue.push(...events);
    if (!desktopFlushScheduled) {
      desktopFlushScheduled = true;
      setTimeout(flushDesktopNotifications, DESKTOP_BATCH_MS);
    }
  }

  function flushDesktopNotifications() {
    desktopFlushScheduled = false;
    const unread = new Set(notifications.filter((notification) => !notification.read).map(({ id }) => id));
    const events = desktopQueue
      .filter((event) => unread.has(event.id))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    desktopQueue = [];
    if (events.length === 0 || !desktopNotificationsOn()) {
      return;
    }

    if (events.length > MAX_DESKTOP_NOTIFICATIONS) {
      const names = [...new Set(events.map((event) => event.author.name))];
      const people = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} others`] : names;
      showDesktopNotification(`${events.length} updates on your comments`, {
        body: `From ${listFormat.format(people)}`,
        tag: "gitlab-approved-by-you:summary"
      }, events.map((event) => event.id), () => {
        if (bell && !panel) {
          openPanel();
        }
      });
      return;
    }
    for (const event of events) {
      const where = describeMergeRequest(event);
      showDesktopNotification(`${event.author.name}${describeUpdate(event)}`, {
        body: event.excerpt ? `${event.excerpt}\n${where}` : where,
        tag: event.id,
        ...(event.author.avatarUrl ? { icon: new URL(event.author.avatarUrl, location.origin).href } : {})
      }, [event.id], () => openComment(event));
    }
  }

  function showDesktopNotification(title, options, ids = [], onClick = () => {}) {
    let notification;
    try {
      notification = new Notification(title, options);
    } catch (error) {
      console.warn(`${LOG_PREFIX} Unable to show a desktop notification.`, error);
      return;
    }
    notification.addEventListener("click", () => {
      window.focus();
      notification.close();
      onClick();
    });
    if (ids.length > 0) {
      desktopNotifications.set(options.tag, { notification, ids });
      notification.addEventListener("close", () => {
        if (desktopNotifications.get(options.tag)?.notification === notification) {
          desktopNotifications.delete(options.tag);
        }
      });
    }
  }

  // Once you've seen an update in GitLab, its desktop notification goes away too.
  function closeSeenDesktopNotifications() {
    const unread = new Set(notifications.filter((notification) => !notification.read).map(({ id }) => id));
    for (const [tag, { notification, ids }] of desktopNotifications) {
      if (!ids.some((id) => unread.has(id))) {
        desktopNotifications.delete(tag);
        notification.close();
      }
    }
  }

  function openComment(notification) {
    // The merge request page marks the update as seen and flags the comment with a red dot.
    if (location.pathname === notification.path) {
      location.hash = `note_${notification.noteId}`;
    } else {
      location.assign(`${notification.path}#note_${notification.noteId}`);
    }
  }

  // ---------------------------------------------------------------------------------------
  // Merge request page: mark updates as seen and flag the comments they concern
  // ---------------------------------------------------------------------------------------

  async function initMergeRequestPage(details, user) {
    const mergeRequest = await getMergeRequest(details);
    if (!mergeRequest || mergeRequest.author?.id === user.id) {
      return;
    }

    const threads = collectMyThreads(await getDiscussions(details), user.id);
    await recordThreadUpdates(details, threads, user, mergeRequest.title);
    watchedPage = details;
    claimPageUpdates(details);
  }

  function claimPageUpdates(details) {
    // A merge request opened in a background tab counts as visited once you look at it.
    if (!trackingOn() || document.visibilityState !== "visible") {
      return;
    }
    const unread = unreadFor(details.key);
    if (unread.length === 0) {
      return;
    }
    for (const notification of unread) {
      pageMarks.set(notification.id, notification);
    }
    applyPageMarks();
    markRead((notification) => notification.mr === details.key);
  }

  function schedulePageMarks() {
    if (pageMarks.size === 0 || pageMarksScheduled) {
      return;
    }
    pageMarksScheduled = true;
    setTimeout(() => {
      pageMarksScheduled = false;
      applyPageMarks();
    }, 50);
  }

  function applyPageMarks() {
    if (!featureOn("updateDots")) {
      return;
    }
    for (const mark of pageMarks.values()) {
      const selector = `[data-discussion-id="${CSS.escape(mark.discussionId)}"]`;
      for (const discussion of document.querySelectorAll(selector)) {
        const note = discussion.querySelector(`[id="note_${mark.noteId}"]`);
        if (mark.type === "resolved") {
          const target = discussion.querySelector(".discussion-resolved-text") ??
            note?.querySelector(".note-header-info");
          addNewDot(target, "Resolved since your last visit");
        } else if (note) {
          addNewDot(note.querySelector(".note-header-info"), "New reply since your last visit");
        } else {
          // The reply is hidden in collapsed replies, so flag the "N replies" bar instead.
          const replies = discussion.querySelector(".toggle-replies-widget");
          addNewDot(replies, "New reply since your last visit", replies?.querySelector('[data-testid="replies-toggle"]'));
        }
      }
    }
  }

  function addNewDot(target, label, after) {
    if (!target || target.querySelector(":scope > .copilot-new-dot")) {
      return;
    }
    const dot = element("span", "copilot-new-dot");
    dot.setAttribute("role", "img");
    dot.setAttribute("aria-label", label);
    dot.title = label;
    if (after?.parentElement === target) {
      after.after(dot);
    } else {
      target.prepend(dot);
    }
  }

  // ---------------------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------------------

  async function startTracking() {
    if (trackingStarted || !storageArea || !trackingOn()) {
      return;
    }
    trackingStarted = true;
    const user = await getCurrentUser();
    if (!user) {
      return;
    }
    if (pageDetails) {
      await initMergeRequestPage(pageDetails, user);
    }
    document.addEventListener("visibilitychange", () => {
      maybePoll();
      if (watchedPage) {
        claimPageUpdates(watchedPage);
      }
    });
    setTimeout(maybePoll, 5000);
    setInterval(maybePoll, 60 * 1000);
  }

  (async () => {
    await loadSettings();
    document.querySelectorAll(ROW_SELECTOR).forEach(queueRow);

    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          const added = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
          if (added && !added.closest(OWN_ELEMENTS_SELECTOR)) {
            queueRowsIn(added);
          }
        }
      }
      ensureBell();
      schedulePageMarks();
    }).observe(document.body, { childList: true, subtree: true });

    if (!storageArea) {
      return;
    }
    if (pageDetails) {
      watchReviewSubmissions(pageDetails);
    }
    await loadNotifications();
    ensureBell();
    await startTracking();
  })().catch((error) => {
    console.warn(`${LOG_PREFIX} Unable to start.`, error);
  });
})();
