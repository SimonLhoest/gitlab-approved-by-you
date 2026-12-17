// Feature switches: the toolbar popup, and the page reacting when they change.
// Run with: deno task test
import {
  checks, createPage, createStorage, gitlabPage, note, openPopup, sleep, watchKey,
  ME, SAM, ORIGIN, PROJECT, TOP_BAR, NOTIFICATIONS_KEY
} from "./harness.mjs";

const { assert, finish } = checks();
const ALL_OFF = {
  approvedBadge: false, approvalCount: false, reviewedBadge: false, commentCounter: false,
  answeredWarning: false, notificationBell: false, desktopNotifications: false, updateDots: false
};

const approvalLi = `<li class="!gl-mr-0"><button data-testid="mr-approvals" class="gl-mt-1"><span class="gl-badge badge badge-pill badge-success"><svg class="gl-badge-icon"></svg><span class="gl-badge-content">Approved</span></span></button></li>`;
const listHtml = gitlabPage(`${TOP_BAR}<ul class="content-list"><li data-testid="issuable-container" class="issue merge-request">
  <div class="issuable-main-info"><div data-testid="issuable-title"><a href="${PROJECT}/-/merge_requests/1" data-testid="issuable-title-link">One</a></div>
  <div class="issuable-info"><a data-user-id="${SAM.id}" data-testid="issuable-author">Sam</a></div></div>
  <div class="issuable-meta"><ul class="controls"><li class="!gl-mr-0 empty:gl-hidden"></li><li class="!gl-mr-0 empty:gl-hidden" id="approval"></li></ul></div></li></ul>`);
const api = (target) => {
  if (target.pathname === "/api/v4/user") return ME;
  if (target.pathname.endsWith("/approvals")) return { state: "opened", approved_by: [{ user: ME }, { user: SAM }] };
  if (target.pathname.endsWith("/discussions")) return [{ id: "t1", notes: [note(ME, "Question"), note(SAM, "Answer")] }];
  if (target.pathname.endsWith("/merge_requests")) return [{ iid: 1, title: "One", state: "opened" }];
  return undefined;
};
const unread = { id: "reply:1", type: "reply", mr: `${PROJECT}!1`, path: `${PROJECT}/-/merge_requests/1`, iid: "1", title: "One", discussionId: "t1", noteId: 1, author: { name: "Sam Rivera", avatarUrl: "" }, excerpt: "", at: "2026-12-17T09:00:00Z", read: false };

function listPage(storage, options = {}) {
  const page = createPage({ url: `${ORIGIN}${PROJECT}/-/merge_requests`, html: listHtml, api, storage, ...options });
  const template = page.document.createElement("template");
  template.innerHTML = approvalLi;
  page.document.getElementById("approval").append(template.content.firstElementChild);
  return page;
}
const kinds = (page) => [...page.document.querySelectorAll("[data-copilot-kind]")].map((element) => element.dataset.copilotKind).sort();

console.log("Everything switched off");
{
  const storage = createStorage({ sync: { settings: ALL_OFF }, local: { [NOTIFICATIONS_KEY]: [unread] } });
  const page = listPage(storage);
  page.run();
  await sleep(150);
  assert(kinds(page).length === 0 && !page.document.querySelector(".copilot-bell, .copilot-unread-dot"), "nothing is added to the page");
  assert(!page.requests.some((r) => r.includes("/discussions")) && !page.store[watchKey(1)], "threads aren't loaded or tracked");

  console.log("Switching features on from the popup updates open tabs");
  await storage.sync.set({ settings: { ...ALL_OFF, approvedBadge: true, approvalCount: true, commentCounter: true, answeredWarning: true } });
  await sleep(150);
  assert(kinds(page).join() === "approval-count,approved-by-you,thread-counter", `badges appear right away (${kinds(page).join()})`);
  assert(page.document.querySelector(".copilot-answered-icon"), "the warning triangle appears with the counter");
  assert(!page.document.querySelector(".copilot-bell") && !page.store[watchKey(1)], "update tracking stays off");

  await storage.sync.set({ settings: { ...ALL_OFF, approvedBadge: true, approvalCount: true, commentCounter: true, answeredWarning: false } });
  await sleep(150);
  assert(page.document.querySelector('[data-copilot-kind="thread-counter"]') && !page.document.querySelector(".copilot-answered-icon"), "turning the warning off keeps the counter");

  await storage.sync.set({ settings: { ...ALL_OFF, notificationBell: true } });
  await sleep(200);
  assert(kinds(page).length === 0, "badges disappear when switched off");
  const bell = page.document.querySelector(".copilot-bell");
  assert(bell && bell.querySelector(".copilot-bell-count").textContent === "1", "the bell appears with the unread update");
  assert(page.store[watchKey(1)], "update tracking starts");
  assert(!page.document.querySelector(".copilot-unread-dot"), "red dots stay off");

  bell.click();
  await storage.sync.set({ settings: { ...ALL_OFF, updateDots: true } });
  await sleep(150);
  assert(!page.document.querySelector(".copilot-bell, .copilot-bell-panel"), "turning the bell off removes it and its panel");
  assert(page.document.querySelector(".copilot-unread-dot"), "red dots appear");
}

console.log("Safari, without synced storage");
{
  const storage = createStorage({ local: { settings: { ...ALL_OFF, approvedBadge: true } } });
  const page = listPage(storage, { chrome: false });
  page.run();
  await sleep(150);
  assert(kinds(page).join() === "approved-by-you", "settings are read from local storage");
}

console.log("Toolbar popup");
{
  const storage = createStorage({ sync: { settings: { commentCounter: false } } });
  const popup = await openPopup({ storage, version: "0.4.0" });
  const { document } = popup;
  assert(document.getElementById("version").textContent === "Version 0.4.0", "shows the version");
  const headings = [...document.querySelectorAll("h2")].map((h) => h.textContent);
  assert(headings.join() === "Merge request list,Updates on your comments", `groups features (${headings.join()})`);
  const switches = [...document.querySelectorAll('input[role="switch"]')];
  const byId = Object.fromEntries(switches.map((input) => [input.dataset.feature, input]));
  assert(switches.length === 8 && Object.keys(byId).join() === "approvedBadge,approvalCount,reviewedBadge,commentCounter,answeredWarning,notificationBell,desktopNotifications,updateDots", "one switch per feature");
  assert(byId.approvedBadge.checked && !byId.commentCounter.checked, "switches show the saved settings, on by default");
  assert(byId.answeredWarning.disabled && byId.answeredWarning.closest(".feature").classList.contains("is-disabled"), "the warning switch is disabled while the counter is off");
  assert(byId.reviewedBadge.closest(".feature").textContent.includes("once you submit a review"), "each switch explains what it does");

  byId.commentCounter.click();
  await sleep(20);
  assert(storage.sync.data.settings.commentCounter === true && !byId.answeredWarning.disabled, "turning the counter on saves it and enables the warning switch");
  byId.notificationBell.click();
  await sleep(20);
  assert(storage.sync.data.settings.notificationBell === false && storage.sync.data.settings.approvedBadge === true, "each change is saved without touching the others");
  assert(byId.desktopNotifications.disabled, "desktop notifications depend on the bell");
}

finish();
