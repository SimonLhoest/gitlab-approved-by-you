// Badges on the merge request list: approvals, "Reviewed", and the counter of your comments.
// Run with: deno task test
import { checks, createPage, createStorage, gitlabPage, note, sleep, reviewedKey, ME, SAM, JORDAN, TAYLOR, ORIGIN, PROJECT } from "./harness.mjs";

const { assert, finish } = checks();

const approvalLi = () => `<li class="!gl-mr-0"><button aria-label="2 approvals" data-testid="mr-approvals" class="!gl-cursor-default gl-rounded-pill gl-border-none gl-bg-transparent gl-p-0 gl-mt-1"><span class="gl-badge badge badge-pill badge-success"><svg data-testid="check-circle-icon" class="gl-badge-icon gl-icon s16"></svg> <span class="gl-badge-content">
    Approved
  </span></span></button></li>`;

function row({ iid, authorId = SAM.id, approved = false, discussions = null, status = "" }) {
  return `<li data-testid="issuable-container" class="issue !gl-flex merge-request" data-iid="${iid}">
    <div class="issuable-main-info"><div data-testid="issuable-title"><a href="${PROJECT}/-/merge_requests/${iid}" data-testid="issuable-title-link">MR ${iid}</a></div>
    <div class="issuable-info"><span class="issuable-reference">!${iid}</span> <a data-user-id="${authorId}" data-username="u${authorId}" data-testid="issuable-author">Author</a></div></div>
    <div class="issuable-meta"><ul class="controls gl-flex gl-gap-3">
      <li data-testid="issuable-status" class="!gl-mr-0">${status}</li>
      <li class="!gl-mr-0"><a data-testid="assignee-link"><img class="gl-avatar"></a></li>
      <li class="!gl-mr-0 empty:gl-hidden" data-fixture="reviewers"></li>
      <li class="!gl-mr-0 empty:gl-hidden" data-fixture="approval"${approved ? " data-approved" : ""}></li>
      ${discussions ? `<li class="!gl-mr-0 gl-hidden @sm/panel:gl-inline-flex" data-fixture="discussions"><button class="!gl-cursor-default gl-rounded-pill gl-p-0"><span class="gl-badge badge badge-pill badge-neutral"><svg data-testid="comments-icon" class="gl-badge-icon"></svg> <span class="gl-badge-content">${discussions}</span></span></button></li>` : ""}
      <li class="!gl-mr-0 empty:gl-hidden" data-fixture="custom-status"></li>
    </ul></div></li>`;
}

const mine = (resolved) => ({ notes: [note(ME, "Comment", { resolved })] });
const approvedBy = (...users) => ({ state: "opened", approved_by: users.map((user) => ({ user })) });
const approvals = {
  1010: approvedBy(ME, SAM),
  1018: approvedBy(SAM),
  1005: approvedBy(),
  1006: approvedBy(),
  1019: approvedBy(),
  990: { state: "merged", approved_by: [{ user: ME }] },
  1030: { approved_by: [] },
  1040: approvedBy(),
  1041: approvedBy(),
  1042: approvedBy(),
  1043: approvedBy(),
  1050: approvedBy(SAM, JORDAN, TAYLOR)
};
const discussions = {
  1010: [
    { notes: [note(ME, "Can we rename this?"), note(SAM, "Why?")] },
    { notes: [note(ME, "Typo", { resolved: true })] },
    { notes: [note(SAM, "Someone else's thread")] },
    { notes: [note(ME, "System note", { system: true, resolvable: false })] },
    { notes: [note(ME, "Plain comment", { resolvable: false })] }
  ],
  1018: [{ notes: [note(SAM, "Theirs")] }, { notes: [note(SAM, "Theirs", { resolved: true }), note(ME, "My reply", { resolved: true })] }],
  1005: [mine(true), { notes: [note(ME, "x", { resolved: true }), note(SAM, "y", { resolved: true })] }, { notes: [note(SAM, "z"), note(ME, "reply")] }],
  1006: [],
  1030: [mine(false)],
  1040: [...Array.from({ length: 8 }, () => mine(true)), mine(false)],
  1041: [mine(true)],
  1042: [{ notes: [note(ME, "a"), note(SAM, "answer")] }, { notes: [note(ME, "b"), note(SAM, "answer"), note(ME, "my answer")] }, mine(false)],
  1043: [
    { notes: [note(ME, "a"), note(SAM, "answer")] },
    { notes: [note(ME, "b"), note(JORDAN, "answer"), note(JORDAN, "x", { system: true, resolvable: false })] },
    { notes: [note(ME, "c"), note(SAM, "x", { system: true, resolvable: false })] },
    { notes: [note(ME, "d", { resolved: true }), note(SAM, "e", { resolved: true })] }
  ],
  1050: []
};

const storage = createStorage({
  local: {
    [reviewedKey(1005)]: { reviewedAt: "2026-12-10T10:00:00.000Z", source: "review" },
    [reviewedKey(1006)]: { reviewedAt: "2026-12-10T10:00:00.000Z" },
    [reviewedKey(1050)]: { reviewedAt: "2026-12-11T10:00:00.000Z", source: "review" },
    [reviewedKey(1010)]: { reviewedAt: "2026-12-11T10:00:00.000Z", source: "review" }
  }
});
const rows = {
  1010: row({ iid: 1010, approved: true, discussions: "1 of 3" }),
  1018: row({ iid: 1018, approved: true, discussions: "2 of 2" }),
  1005: row({ iid: 1005, discussions: "3 of 4" }),
  1006: row({ iid: 1006 }),
  1019: row({ iid: 1019, authorId: ME.id, discussions: "0 of 1" }),
  990: row({ iid: 990, approved: true, status: "Merged" }),
  1030: row({ iid: 1030 }),
  1040: row({ iid: 1040, discussions: "8 of 9" }),
  1041: row({ iid: 1041, discussions: "Resolved" }),
  1042: row({ iid: 1042, discussions: "0 of 3" }),
  1043: row({ iid: 1043, discussions: "1 of 4" }),
  1050: row({ iid: 1050, approved: true })
};
const page = createPage({
  url: `${ORIGIN}${PROJECT}/-/merge_requests`,
  html: gitlabPage(`<ul class="content-list">${Object.values(rows).join("")}</ul>`),
  storage,
  api: (target) => {
    if (target.pathname === "/api/v4/user") return ME;
    const iid = target.pathname.match(/merge_requests\/(\d+)/)?.[1];
    if (target.pathname.endsWith("/approvals")) return approvals[iid];
    if (target.pathname.endsWith("/discussions")) return discussions[iid];
    if (target.pathname.endsWith("/merge_requests")) return [];
    return undefined;
  }
});
// GitLab nests its approval badge's <li> inside another <li>; only the DOM can build that.
for (const wrapper of page.document.querySelectorAll("[data-approved]")) {
  const template = page.document.createElement("template");
  template.innerHTML = approvalLi();
  wrapper.append(template.content.firstElementChild);
}
page.run();
await sleep(150);

const { document } = page;
const rowOf = (iid) => document.querySelector(`[data-iid="${iid}"]`);
const kind = (iid, name) => rowOf(iid).querySelectorAll(`[data-copilot-kind="${name}"]`);
const text = (element) => element?.querySelector(".gl-badge-content")?.textContent.trim();
const fixture = (iid, name) => rowOf(iid).querySelector(`[data-fixture="${name}"]`);
const button = (element) => element?.querySelector("button");

console.log("Your approval and the approval count");
{
  const count = kind(1010, "approval-count")[0];
  const gold = kind(1010, "approved-by-you")[0];
  assert(fixture(1010, "approval").nextElementSibling === count && count?.nextElementSibling === gold, "order is GitLab's Approved, the count, then your gold Approved");
  assert(text(count) === "2" && button(count).title === "2 approvals: Alex Morgan, Sam Rivera", `2 approvals show a red 2 and who approved (${button(count)?.title})`);
  assert(text(gold) === "Approved" && !gold.querySelector(".gl-badge-icon") && button(gold).title === "You approved this merge request", "gold badge says Approved, with a tooltip");
  assert(gold.querySelector(".gl-badge").classList.contains("copilot-approved-by-you") && !gold.querySelector(".gl-badge").classList.contains("badge-success"), "gold badge has its own style");
  assert(!button(gold).hasAttribute("data-testid") && button(gold).classList.contains("gl-mt-1"), "gold badge keeps GitLab's spacing without copying its test id");
  assert(kind(1010, "reviewed").length === 0, "no Reviewed badge once you approved");
  const three = kind(1050, "approval-count")[0];
  assert(text(three) === "3" && button(three).title === "3 approvals: Sam Rivera, Jordan Lee, Taylor Kim", "3 approvals show 3");
  assert(kind(1018, "approval-count").length === 0 && kind(1005, "approval-count").length === 0, "no count with fewer than 2 approvals");
  assert(kind(990, "approved-by-you").length === 1, "merged merge requests keep your gold Approved");
}

console.log("Reviewed");
{
  const fromReview = kind(1005, "reviewed")[0];
  assert(text(fromReview) === "Reviewed" && fromReview.querySelector(".gl-badge").classList.contains("copilot-reviewed-by-you"), "a submitted review shows a blue Reviewed badge");
  assert(button(fromReview).title.startsWith("You submitted a review on ") && button(fromReview).getAttribute("aria-label") === button(fromReview).title, "its tooltip says when you submitted the review");
  assert(button(kind(1006, "reviewed")[0])?.title.startsWith("You marked this as reviewed on "), "older manual marks still show as Reviewed");
  assert(kind(1018, "reviewed").length === 0 && kind(1030, "reviewed").length === 0, "no badge on merge requests you haven't reviewed");
  assert(kind(1050, "approval-count")[0].nextElementSibling === kind(1050, "reviewed")[0], "Reviewed comes after the approval count");
  button(fromReview).dispatchEvent(new page.window.MouseEvent("click", { bubbles: true }));
  await sleep(20);
  assert(page.store[reviewedKey(1005)] && kind(1005, "reviewed").length === 1, "clicking the badge does nothing");
  await storage.local.set({ [reviewedKey(1018)]: { reviewedAt: "2026-12-17T10:00:00.000Z", source: "review" } });
  await sleep(80);
  assert(text(kind(1018, "reviewed")[0]) === "Reviewed" && fixture(1018, "approval").nextElementSibling === kind(1018, "reviewed")[0], "a review submitted in another tab appears right away, after GitLab's Approved");
}

console.log("Your comments (closed/total)");
const one = "\n1 open comment was answered and needs your attention";
const counters = [
  [1010, "1/2", `1 out of your 2 comments is closed${one}`, "open"],
  [1005, "2/2", "All 2 of your comments are closed", "resolved"],
  [1030, "0/1", "Your only comment is still open", "open"],
  [1040, "8/9", "8 out of your 9 comments are closed", "open"],
  [1041, "1/1", "Your only comment is closed", "resolved"],
  [1042, "0/3", `0 out of your 3 comments are closed${one}`, "open"],
  [1043, "1/4", "1 out of your 4 comments is closed\n2 open comments were answered and need your attention", "open"]
];
for (const [iid, label, tooltip, state] of counters) {
  const counter = kind(iid, "thread-counter")[0];
  const badge = counter?.querySelector(".gl-badge");
  assert(text(counter) === label && button(counter)?.title === tooltip, `${iid}: ${label} — "${tooltip.replace("\n", " / ")}"`);
  assert(badge?.classList.contains(`copilot-threads-${state}`), `${iid}: ${state === "open" ? "grey" : "green"} style`);
}
for (const iid of [1010, 1042, 1043]) {
  const icon = kind(iid, "thread-counter")[0].querySelector(".gl-badge").firstElementChild;
  assert(icon?.classList.contains("copilot-answered-icon") && icon.querySelector("path").getAttribute("fill-rule") === "evenodd", `${iid}: warning triangle before the numbers`);
}
for (const iid of [1005, 1030, 1040, 1041]) {
  assert(!kind(iid, "thread-counter")[0].querySelector(".copilot-answered-icon"), `${iid}: no triangle when no open comment was answered`);
}
assert(fixture(1040, "discussions").nextElementSibling === kind(1040, "thread-counter")[0], "the counter sits right after GitLab's thread count");
assert(kind(1018, "thread-counter").length === 0, "no counter when you started no threads");
assert(rowOf(1019).querySelectorAll("[data-copilot-kind]").length === 0, "nothing is added to your own merge request");
assert(!page.requests.some((r) => r.includes("/990/discussions")), "merged merge requests don't load threads");

console.log("Re-renders");
rowOf(1040).querySelector(".issuable-info").append(document.createTextNode(" "));
await sleep(80);
const duplicates = [...document.querySelectorAll("[data-iid]")].filter((element) =>
  ["approved-by-you", "approval-count", "reviewed", "thread-counter"].some((name) => element.querySelectorAll(`[data-copilot-kind="${name}"]`).length > 1));
assert(duplicates.length === 0, "repeated changes don't duplicate badges");

finish();
