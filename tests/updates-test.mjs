// Updates on your comments: notifications, the bell, red dots, polling, and review submissions.
// Run with: deno task test
import {
  checks, createPage, createStorage, gitlabPage, note, sleep, watchKey, reviewedKey,
  ME, SAM, JORDAN, TAYLOR, ORIGIN, PROJECT, NOTIFICATIONS_KEY, TOP_BAR
} from "./harness.mjs";

const { assert, finish } = checks();

const row = (iid, title) => `<li data-testid="issuable-container" class="issue merge-request">
  <div class="issuable-main-info"><div data-testid="issuable-title" class="issue-title title gl-text-[0]"><a href="${PROJECT}/-/merge_requests/${iid}" data-testid="issuable-title-link">${title}</a></div>
  <div class="issuable-info"><a data-user-id="${SAM.id}" data-username="sam" data-testid="issuable-author">Sam</a></div></div>
  <div class="issuable-meta"><ul class="controls"><li class="!gl-mr-0 empty:gl-hidden"></li><li class="!gl-mr-0 empty:gl-hidden"></li></ul></div></li>`;

console.log("List page: first a baseline, then updates");
{
  const mine1 = note(ME, "Can we rename this variable?");
  const reply1 = note(SAM, "Sure, done");
  const mine2 = note(ME, "Missing a test for this case");
  const mine3 = note(ME, "Typo in the docstring");
  const mine4 = note(ME, "Why not reuse the helper?");
  const discussions = [
    { id: "d1", notes: [mine1, reply1] },
    { id: "d2", notes: [mine2] },
    { id: "d3", notes: [mine3] },
    { id: "d4", notes: [mine4] },
    { id: "d-other", notes: [note(JORDAN, "Not mine")] }
  ];
  const page = createPage({
    url: `${ORIGIN}${PROJECT}/-/merge_requests`,
    html: gitlabPage(`${TOP_BAR}<ul class="content-list">${row(1, "Add retry to the upload client")}${row(2, "Nothing new here")}</ul>`),
    api: (target) => {
      if (target.pathname === "/api/v4/user") return ME;
      if (target.pathname.endsWith("/approvals")) return { state: "opened", approved_by: [] };
      if (target.pathname.endsWith("/merge_requests/1/discussions")) return discussions;
      if (target.pathname.endsWith("/merge_requests/2/discussions")) return [];
      if (target.pathname.endsWith("/merge_requests")) {
        return [{ iid: 1, title: "Add retry to the upload client", state: "opened" }, { iid: 2, title: "Nothing new here", state: "opened" }];
      }
      return undefined;
    }
  });
  page.run();
  await sleep(120);
  const { document, store } = page;

  assert(store[watchKey(1)]?.threads?.d1?.notes?.length === 2 && store[watchKey(1)].title === "Add retry to the upload client", "the first visit records a baseline of your threads");
  assert(!store[watchKey(2)], "merge requests where you have no threads are not watched");
  assert((store[NOTIFICATIONS_KEY] ?? []).length === 0, "the baseline creates no notifications");
  const bell = document.querySelector(".copilot-bell");
  const todo = document.querySelector('[data-testid="todos-shortcut-button"]');
  assert(bell && todo.nextElementSibling === bell, "the bell sits right after GitLab's To-Do counter");
  assert(bell?.classList.contains("btn-default-tertiary") && !bell.classList.contains("js-todos-count"), "the bell looks like the counter without its To-Do hooks");
  assert(bell?.querySelector("use")?.getAttribute("href") === "/assets/icons-abc.svg#notifications", "the bell uses GitLab's own bell icon");
  assert(bell?.querySelector(".copilot-bell-count").hidden && bell.getAttribute("aria-label") === "Updates on your comments", "no count when nothing is unread");

  const reply2 = note(SAM, "I kept the old name because the API uses it.\n\nOK?");
  discussions[0].notes.push(reply2);
  discussions[1].notes = [{ ...mine2, resolved: true, resolved_by: SAM, resolved_at: "2026-12-17T10:20:00Z" }];
  discussions[2].notes = [{ ...mine3, resolved: true, resolved_by: ME, resolved_at: "2026-12-17T10:21:00Z" }];
  discussions[3].notes.push(note(ME, "Never mind"));
  const mine5 = note(ME, "This loop can be simplified");
  const reply5 = note(JORDAN, "Good catch", { at: "2026-12-17T10:25:00Z" });
  discussions.push({ id: "d5", notes: [mine5, reply5] });
  discussions[4].notes.push(note(SAM, "Reply on someone else's thread"));
  page.advance(61 * 1000);
  document.querySelector('[data-testid="issuable-container"] .issuable-info').append(document.createTextNode(" "));
  await sleep(150);

  const list = store[NOTIFICATIONS_KEY] ?? [];
  const ids = list.map((n) => n.id);
  assert(ids.length === 3 && ids.includes(`reply:${reply2.id}`) && ids.includes(`reply:${reply5.id}`) && ids.some((id) => id.startsWith("resolved:d2:")),
    `replies from others, a reply on a new thread, and a resolution by someone else become notifications (${ids.join(", ")})`);
  assert(!ids.some((id) => id.startsWith("resolved:d3")), "your own resolution is not a notification");
  const resolvedEvent = list.find((n) => n.type === "resolved");
  assert(resolvedEvent?.author.name === "Sam Rivera" && resolvedEvent.noteId === mine2.id && resolvedEvent.excerpt === "Missing a test for this case", "a resolution says who resolved it and quotes your comment");
  const replyEvent = list.find((n) => n.id === `reply:${reply2.id}`);
  assert(replyEvent?.excerpt === "I kept the old name because the API uses it. OK?" && replyEvent.path === `${PROJECT}/-/merge_requests/1`, "a reply keeps a one-line excerpt and where it is");
  assert(list[0].id === `reply:${reply5.id}`, "newest first");

  const rows = document.querySelectorAll('[data-testid="issuable-container"]');
  const dot = rows[0].querySelector('[data-testid="issuable-title"] > .copilot-unread-dot');
  assert(dot?.getAttribute("aria-label") === "Since your last visit: 2 new replies, 1 comment resolved", `red dot on the merge request with updates (${dot?.getAttribute("aria-label")})`);
  assert(!rows[1].querySelector(".copilot-unread-dot"), "no red dot without updates");
  assert(bell.querySelector(".copilot-bell-count").textContent === "3" && bell.getAttribute("aria-label") === "Updates on your comments: 3 unread", "the bell shows 3 unread");

  bell.click();
  const panel = document.querySelector(".copilot-bell-panel");
  const items = [...(panel?.querySelectorAll(".copilot-bell-item") ?? [])];
  assert(panel && bell.getAttribute("aria-expanded") === "true" && items.length === 3, "clicking the bell opens the panel");
  assert(items[0]?.querySelector(".copilot-bell-title")?.textContent === "Jordan Lee replied to your comment" && items[0].classList.contains("is-unread"), "entries say who replied");
  assert(items[0]?.querySelector("a").getAttribute("href") === `${PROJECT}/-/merge_requests/1#note_${reply5.id}`, "entries link to the exact comment");
  assert(items[0]?.querySelector(".copilot-bell-meta-reference")?.textContent === "!1 · Add retry to the upload client" && items[0].querySelector(".copilot-bell-meta-time")?.textContent.startsWith(" · "), "entries show the merge request and when");
  assert(items[0]?.querySelector("span.copilot-bell-avatar")?.textContent === "J" && items.some((item) => item.querySelector("img.copilot-bell-avatar")?.getAttribute("src") === "/uploads/sam.png"), "entries show an avatar or initial");
  assert(items.some((item) => item.querySelector(".copilot-bell-title")?.textContent === "Sam Rivera resolved your comment"), "resolutions say who resolved");

  panel.querySelector(".copilot-bell-mark-read").click();
  await sleep(30);
  assert((store[NOTIFICATIONS_KEY] ?? []).every((n) => n.read), "Mark all as read marks everything read");
  assert(bell.querySelector(".copilot-bell-count").hidden && !rows[0].querySelector(".copilot-unread-dot"), "the count and the red dot clear");
  assert(document.querySelectorAll(".copilot-bell-panel .is-unread").length === 0, "the open panel refreshes");

  document.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert(!document.querySelector(".copilot-bell-panel") && bell.getAttribute("aria-expanded") === "false", "Escape closes the panel");
  bell.click();
  document.body.dispatchEvent(new page.window.Event("pointerdown", { bubbles: true }));
  assert(!document.querySelector(".copilot-bell-panel"), "clicking elsewhere closes the panel");
}

console.log("Merge request page: updates are marked as seen and flagged on the comments");
{
  const mine1 = note(ME, "First");
  const reply1 = note(SAM, "Answer");
  const mine2 = note(ME, "Second");
  const mine3 = note(ME, "Third");
  const hiddenReply = note(JORDAN, "Collapsed reply");
  const discussions = [
    { id: "a1", notes: [mine1, reply1] },
    { id: "a2", notes: [{ ...mine2, resolved: true, resolved_by: SAM }] },
    { id: "a3", notes: [mine3, hiddenReply] }
  ];
  const unread = (id, type, discussionId, noteId, mr = `${PROJECT}!5`) => ({
    id, type, mr, path: `${PROJECT}/-/merge_requests/5`, iid: "5", title: "Fix tiles", discussionId, noteId,
    author: { name: "Sam Rivera", avatarUrl: "" }, excerpt: "x", at: "2026-12-17T09:00:00Z", read: false
  });
  const storage = createStorage({
    local: {
      [watchKey(5)]: {
        projectPath: PROJECT, iid: "5", title: "Fix tiles",
        threads: { a1: { notes: [mine1.id, reply1.id], resolved: false }, a2: { notes: [mine2.id], resolved: true }, a3: { notes: [mine3.id, hiddenReply.id], resolved: false } }
      },
      [NOTIFICATIONS_KEY]: [
        unread(`reply:${reply1.id}`, "reply", "a1", reply1.id),
        unread("resolved:a2:x", "resolved", "a2", mine2.id),
        unread(`reply:${hiddenReply.id}`, "reply", "a3", hiddenReply.id),
        unread("reply:999", "reply", "z9", 999, `${PROJECT}!6`)
      ]
    }
  });
  const noteHtml = (n) => `<li id="note_${n.id}" class="note note-wrapper" data-note-id="${n.id}"><div class="note-header"><div class="note-header-info"><span>${n.author.name}</span></div></div><div class="note-body">${n.body}</div></li>`;
  const discussion = (id, inner) => `<li class="note note-discussion"><div class="discussion" data-discussion-id="${id}"><ul class="notes">${inner}</ul></div></li>`;
  const page = createPage({
    url: `${ORIGIN}${PROJECT}/-/merge_requests/5`,
    html: gitlabPage(`<ul id="notes">
      ${discussion("a1", noteHtml(mine1) + noteHtml(reply1))}
      ${discussion("a2", `<li id="note_${mine2.id}" class="note note-wrapper"><div class="note-header"><div class="note-header-info">Alex</div></div><div class="discussion-resolved-text">Resolved by Sam Rivera</div></li>`)}
      ${discussion("a3", `${noteHtml(mine3)}<li class="toggle-replies-widget"><button data-testid="replies-toggle">></button><button>1 reply</button></li>`)}
    </ul>`, "projects:merge_requests:show"),
    storage,
    api: (target) => {
      if (target.pathname === "/api/v4/user") return ME;
      if (target.pathname.endsWith("/merge_requests/5")) return { iid: 5, title: "Fix tiles", state: "opened", author: { id: SAM.id } };
      if (target.pathname.endsWith("/merge_requests/5/discussions")) return discussions;
      if (target.pathname.endsWith("/merge_requests")) return [{ iid: 5, title: "Fix tiles", state: "opened" }];
      return undefined;
    }
  });
  page.run();
  await sleep(120);
  const { document } = page;
  const list = page.store[NOTIFICATIONS_KEY];
  assert(list.filter((n) => n.mr === `${PROJECT}!5`).every((n) => n.read), "opening the merge request marks its updates as seen");
  assert(list.find((n) => n.mr === `${PROJECT}!6`)?.read === false, "other merge requests keep their updates");
  assert(document.querySelector(`#note_${reply1.id} .note-header-info > .copilot-new-dot`)?.title === "New reply since your last visit", "the new reply gets a red dot");
  assert(!document.querySelector(`#note_${mine1.id} .copilot-new-dot`), "your own comment doesn't");
  assert(document.querySelector('[data-discussion-id="a2"] .discussion-resolved-text > .copilot-new-dot')?.title === "Resolved since your last visit", "the resolved comment gets a red dot next to 'Resolved by'");
  const toggleDot = document.querySelector('[data-discussion-id="a3"] .toggle-replies-widget > .copilot-new-dot');
  assert(toggleDot?.previousElementSibling?.dataset.testid === "replies-toggle", "collapsed replies get a red dot on the replies bar");
  document.querySelector('[data-discussion-id="a3"] ul.notes').insertAdjacentHTML("beforeend", noteHtml(hiddenReply));
  await sleep(120);
  assert(document.querySelector(`#note_${hiddenReply.id} .note-header-info > .copilot-new-dot`), "expanding the replies puts the dot on the reply");
  assert(document.querySelectorAll(".copilot-new-dot").length === 4, "one dot per changed comment");
}

console.log("Merge request page: your own merge request and background tabs");
{
  const unreadOn = (iid) => ({ id: `reply:${iid}`, type: "reply", mr: `${PROJECT}!${iid}`, path: `${PROJECT}/-/merge_requests/${iid}`, iid: String(iid), title: "t", discussionId: "q", noteId: 1, author: { name: "A", avatarUrl: "" }, excerpt: "", at: "2026-12-17T09:00:00Z", read: false });
  const own = createPage({
    url: `${ORIGIN}${PROJECT}/-/merge_requests/7`,
    html: gitlabPage("", "projects:merge_requests:show"),
    storage: createStorage({ local: { [NOTIFICATIONS_KEY]: [unreadOn(7)] } }),
    api: (target) => {
      if (target.pathname === "/api/v4/user") return ME;
      if (target.pathname.endsWith("/merge_requests/7")) return { iid: 7, title: "Mine", state: "opened", author: { id: ME.id } };
      return undefined;
    }
  });
  own.run();
  await sleep(80);
  assert(!own.requests.some((r) => r.includes("/discussions")) && own.store[NOTIFICATIONS_KEY][0].read === false, "your own merge request is not tracked");

  const background = createPage({
    url: `${ORIGIN}${PROJECT}/-/merge_requests/8`,
    html: gitlabPage("", "projects:merge_requests:show"),
    storage: createStorage({ local: { [NOTIFICATIONS_KEY]: [unreadOn(8)] } }),
    visible: false,
    api: (target) => {
      if (target.pathname === "/api/v4/user") return ME;
      if (target.pathname.endsWith("/merge_requests/8")) return { iid: 8, title: "Theirs", state: "opened", author: { id: SAM.id } };
      if (target.pathname.endsWith("/discussions")) return [];
      return undefined;
    }
  });
  background.run();
  await sleep(80);
  assert(background.store[NOTIFICATIONS_KEY][0].read === false, "a merge request in a background tab isn't seen yet");
  Object.defineProperty(background.document, "visibilityState", { configurable: true, get: () => "visible" });
  background.document.dispatchEvent(new background.window.Event("visibilitychange"));
  await sleep(50);
  assert(background.store[NOTIFICATIONS_KEY][0].read === true, "it counts as seen once you switch to it");
}

console.log("Checking watched merge requests every few minutes");
{
  const mine10 = note(ME, "Open question");
  const mine11 = note(ME, "On a merged merge request");
  const reply10 = note(SAM, "Answered while you were away");
  const reply11 = note(JORDAN, "Answered before merge");
  const page = createPage({
    url: `${ORIGIN}/dashboard/todos`,
    html: gitlabPage(TOP_BAR, "dashboard:todos:index"),
    storage: createStorage({
      local: {
        [watchKey(10)]: { projectPath: PROJECT, iid: "10", title: "Old title", threads: { p10: { notes: [mine10.id], resolved: false } } },
        [watchKey(11)]: { projectPath: PROJECT, iid: "11", title: "Merged", threads: { p11: { notes: [mine11.id], resolved: false } } },
        "watch:https://other.example/group/project!1": { projectPath: "/group/project", iid: "1", title: "Other host", threads: {} }
      }
    }),
    api: (target) => {
      if (target.pathname === "/api/v4/user") return ME;
      if (target.pathname.endsWith(`${encodeURIComponent(PROJECT.slice(1))}/merge_requests`)) {
        return [{ iid: 10, title: "New title", state: "opened" }, { iid: 11, title: "Merged", state: "merged" }];
      }
      if (target.pathname.endsWith("/merge_requests/10/discussions")) return [{ id: "p10", notes: [mine10, reply10] }];
      if (target.pathname.endsWith("/merge_requests/11/discussions")) return [{ id: "p11", notes: [mine11, reply11] }];
      return undefined;
    }
  });
  page.run();
  await sleep(200);
  const listCalls = page.requests.filter((r) => r.includes("/merge_requests?"));
  assert(listCalls.length === 1 && listCalls[0].includes("iids[]=10") && listCalls[0].includes("iids[]=11") && listCalls[0].includes("state=all"), "one request per project fetches the watched merge requests");
  const ids = (page.store[NOTIFICATIONS_KEY] ?? []).map((n) => n.id);
  assert(ids.includes(`reply:${reply10.id}`) && ids.includes(`reply:${reply11.id}`), "replies on watched merge requests become notifications on any GitLab page");
  assert(page.store[NOTIFICATIONS_KEY].find((n) => n.id === `reply:${reply10.id}`)?.title === "New title", "notifications use the current title");
  assert(page.store[watchKey(10)] && !page.store[watchKey(11)], "merged merge requests stop being watched after a last check");
  assert(page.store["watch:https://other.example/group/project!1"], "other GitLab hosts are left alone");
  assert(page.document.querySelector(".copilot-bell-count")?.textContent === "2", "the bell updates");
  const callsBefore = page.requests.length;
  page.document.dispatchEvent(new page.window.Event("visibilitychange"));
  await sleep(50);
  assert(page.requests.length === callsBefore, "checks wait at least 5 minutes between runs");
}

console.log("Desktop notifications: turning them on from the bell");
{
  const bellPage = (notifications, answer) => createPage({
    url: `${ORIGIN}/dashboard/todos`,
    html: gitlabPage(TOP_BAR, "dashboard:todos:index"),
    notifications,
    answer,
    api: (target) => (target.pathname === "/api/v4/user" ? ME : undefined)
  });
  const page = bellPage("default", "granted");
  page.run();
  await sleep(60);
  page.document.querySelector(".copilot-bell").click();
  const footer = () => page.document.querySelector(".copilot-bell-panel .copilot-bell-footer");
  const buttons = [...(footer()?.querySelectorAll("button") ?? [])].map((button) => button.textContent);
  assert(footer()?.textContent.startsWith("Also get desktop notifications?") && buttons.join() === "Turn on,No thanks", "the bell panel offers desktop notifications");
  footer().querySelector("button").click();
  await sleep(20);
  assert(page.window.Notification.permission === "granted" && page.desktop[0]?.title === "Desktop notifications are on", "Turn on asks the browser, then confirms with a first notification");
  assert(page.document.querySelector(".copilot-bell-panel") && !footer(), "the offer goes away and the panel stays open");

  const declined = bellPage("default");
  declined.run();
  await sleep(60);
  declined.document.querySelector(".copilot-bell").click();
  [...declined.document.querySelectorAll(".copilot-bell-footer button")].at(-1).click();
  await sleep(20);
  assert(declined.storage.sync.data.settings?.desktopNotifications === false && declined.desktop.length === 0, "No thanks switches desktop notifications off");
  assert(declined.document.querySelector(".copilot-bell-panel") && !declined.document.querySelector(".copilot-bell-footer"), "and the panel stays open without the offer");

  const blocked = bellPage("denied");
  blocked.run();
  await sleep(60);
  blocked.document.querySelector(".copilot-bell").click();
  assert(blocked.document.querySelector(".copilot-bell-footer")?.textContent === "Desktop notifications are blocked for this site in your browser settings." && !blocked.document.querySelector(".copilot-bell-footer button"), "if the site blocks them, the panel says so");
}

console.log("Desktop notifications: updates while GitLab is in the background");
{
  const question = note(ME, "Should we cap the retries?");
  const reply = note(SAM, "Capped at 5, with backoff", { at: "2026-12-17T10:40:00Z" });
  const request = note(ME, "Missing a test");
  const api = (target) => {
    if (target.pathname === "/api/v4/user") return ME;
    if (target.pathname.endsWith("/merge_requests")) return [{ iid: 10, title: "Add retry", state: "opened" }];
    if (target.pathname.endsWith("/merge_requests/10/discussions")) {
      return [
        { id: "n1", notes: [question, reply] },
        { id: "n2", notes: [{ ...request, resolved: true, resolved_by: JORDAN, resolved_at: "2026-12-17T10:30:00Z" }] }
      ];
    }
    return undefined;
  };
  const background = (notifications) => createPage({
    url: `${ORIGIN}/dashboard/todos`,
    html: gitlabPage(TOP_BAR, "dashboard:todos:index"),
    storage: createStorage({
      local: {
        [watchKey(10)]: { projectPath: PROJECT, iid: "10", title: "Add retry", threads: { n1: { notes: [question.id], resolved: false }, n2: { notes: [request.id], resolved: false } } }
      }
    }),
    visible: false,
    notifications,
    api
  });

  const off = background("default");
  off.run();
  await sleep(150);
  assert(!off.requests.some((r) => r.includes("/discussions")), "without desktop notifications, background tabs don't check");

  const page = background("granted");
  page.run();
  await sleep(200);
  const replied = page.desktop.find((n) => n.tag === `reply:${reply.id}`);
  const resolved = page.desktop.find((n) => n.tag.startsWith("resolved:n2:"));
  assert(page.desktop.length === 2 && page.desktop[1] === replied, `a background tab checks and notifies, newest last (${page.desktop.length})`);
  assert(replied?.title === "Sam Rivera replied to your comment" && replied.body === "Capped at 5, with backoff\n!10 · Add retry", "a reply says who answered, what, and where");
  assert(replied?.icon === `${ORIGIN}/uploads/sam.png` && resolved && !("icon" in resolved), "with their avatar when they have one");
  assert(resolved?.title === "Jordan Lee resolved your comment" && resolved.body === "Missing a test\n!10 · Add retry", "a resolution quotes your comment");

  await page.storage.local.set({ [NOTIFICATIONS_KEY]: page.store[NOTIFICATIONS_KEY].map((n) => ({ ...n, read: n.type === "resolved" })) });
  await sleep(20);
  assert(resolved.closed && !replied.closed, "a notification goes away once you've seen the update in GitLab");
  replied.dispatchEvent(new page.window.Event("click"));
  assert(replied.closed && page.navigations() === 1, "clicking it opens the comment");
}

console.log("Desktop notifications: bursts, and the merge request in front of you");
{
  const question = note(ME, "Is this thread-safe?");
  const replies = [SAM, JORDAN, TAYLOR, SAM, JORDAN].map((author, i) => note(author, `Reply ${i}`));
  const page = createPage({
    url: `${ORIGIN}/dashboard/todos`,
    html: gitlabPage(TOP_BAR, "dashboard:todos:index"),
    storage: createStorage({ local: { [watchKey(30)]: { projectPath: PROJECT, iid: "30", title: "Cache", threads: { b1: { notes: [question.id], resolved: false } } } } }),
    notifications: "granted",
    api: (target) => {
      if (target.pathname === "/api/v4/user") return ME;
      if (target.pathname.endsWith("/merge_requests")) return [{ iid: 30, title: "Cache", state: "opened" }];
      if (target.pathname.endsWith("/merge_requests/30/discussions")) return [{ id: "b1", notes: [question, ...replies] }];
      return undefined;
    }
  });
  page.run();
  await sleep(200);
  assert(page.desktop.length === 1 && page.desktop[0].title === "5 updates on your comments" && page.desktop[0].body === "From Sam Rivera, Jordan Lee, and Taylor Kim", `many updates at once become one summary (${page.desktop.map((n) => `${n.title}: ${n.body}`).join(" | ")})`);
  page.desktop[0]?.dispatchEvent(new page.window.Event("click"));
  assert(page.document.querySelector(".copilot-bell-panel"), "clicking the summary opens the bell panel");

  const mine = note(ME, "Rename this?");
  const answer = note(SAM, "Done");
  const open = createPage({
    url: `${ORIGIN}${PROJECT}/-/merge_requests/31`,
    html: gitlabPage(TOP_BAR, "projects:merge_requests:show"),
    storage: createStorage({ local: { [watchKey(31)]: { projectPath: PROJECT, iid: "31", title: "Rename", threads: { c1: { notes: [mine.id], resolved: false } } } } }),
    notifications: "granted",
    api: (target) => {
      if (target.pathname === "/api/v4/user") return ME;
      if (target.pathname.endsWith("/merge_requests/31")) return { iid: 31, title: "Rename", state: "opened", author: { id: SAM.id } };
      if (target.pathname.endsWith("/merge_requests/31/discussions")) return [{ id: "c1", notes: [mine, answer] }];
      if (target.pathname.endsWith("/merge_requests")) return [{ iid: 31, title: "Rename", state: "opened" }];
      return undefined;
    }
  });
  open.run();
  await sleep(200);
  assert(open.store[NOTIFICATIONS_KEY]?.[0]?.read === true && open.desktop.length === 0, "no desktop notification for the merge request open in front of you");
}

console.log("Submitting a review marks the merge request as reviewed");
{
  const reviewPage = (iid) => createPage({
    url: `${ORIGIN}${PROJECT}/-/merge_requests/${iid}/diffs`,
    html: gitlabPage(`<form data-testid="submit-gl-form"><textarea data-testid="comment-textarea"></textarea><button type="submit" data-testid="submit-review-button">Submit review</button></form>`, "projects:merge_requests:diffs"),
    api: (target) => {
      if (target.pathname === "/api/v4/user") return ME;
      if (target.pathname.endsWith(`/merge_requests/${iid}`)) return { iid, title: "t", state: "opened", author: { id: SAM.id } };
      if (target.pathname.endsWith("/discussions")) return [];
      return undefined;
    }
  });
  const clicked = reviewPage(21);
  clicked.run();
  await sleep(30);
  assert(!clicked.store[reviewedKey(21)], "nothing is marked before submitting");
  clicked.document.querySelector("form").dispatchEvent(new clicked.window.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(30);
  assert(clicked.store[reviewedKey(21)]?.source === "review" && Boolean(clicked.store[reviewedKey(21)].reviewedAt), "Submit review marks it as reviewed");

  const shortcut = reviewPage(22);
  shortcut.run();
  await sleep(30);
  shortcut.document.querySelector("textarea").dispatchEvent(new shortcut.window.KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }));
  await sleep(30);
  assert(shortcut.store[reviewedKey(22)]?.source === "review", "Cmd+Enter in the review summary marks it too");
  shortcut.document.body.dispatchEvent(new shortcut.window.KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }));
  await sleep(30);
  assert(Object.keys(shortcut.store).filter((k) => k.startsWith("reviewed:")).length === 1, "shortcuts elsewhere are ignored");
}

console.log("Two copies of the extension on one page");
{
  const page = createPage({
    url: `${ORIGIN}${PROJECT}/-/merge_requests`,
    html: gitlabPage(`${TOP_BAR}<ul class="content-list">${row(1, "One")}</ul>`),
    api: (target) => {
      if (target.pathname === "/api/v4/user") return ME;
      if (target.pathname.endsWith("/approvals")) return { state: "opened", approved_by: [] };
      if (target.pathname.endsWith("/discussions")) return [];
      if (target.pathname.endsWith("/merge_requests")) return [];
      return undefined;
    }
  });
  page.run();
  page.run();
  await sleep(120);
  assert(page.document.querySelectorAll(".copilot-bell").length === 1, "only one bell");
  assert(page.requests.filter((r) => r === "/api/v4/user").length === 1, "the second copy does nothing");
}

console.log("Other websites");
{
  const page = createPage({
    url: "https://example.com/page",
    html: `<!doctype html><html><head></head><body>${TOP_BAR}<ul>${row(1, "Looks like GitLab")}</ul></body></html>`,
    api: () => ({})
  });
  page.run();
  await sleep(80);
  assert(page.requests.length === 0 && !page.document.querySelector(".copilot-bell"), "nothing runs outside GitLab");
}

finish();
