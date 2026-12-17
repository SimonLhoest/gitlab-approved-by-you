# GitLab Approved by You

A browser extension for Safari and Chrome that shows, in GitLab's merge request lists, which
merge requests **you** approved or reviewed and how your own comment threads are doing. It also
tells you when someone answers your comments.

![Merge request list with the extension's badges](docs/merge-requests.png)

## Features

In the merge request list:

- **Your approval**: a gold `Approved` badge on merge requests you approved. GitLab's green
  `Approved` badge looks the same whoever approved; the gold one is yours.
- **Approval count**: a red count, such as `2`, after GitLab's `Approved` badge when two or more
  people approved. Hover it to see who.
- **Reviewed**: a blue `Reviewed` badge on open merge requests once you submit a review in
  GitLab's review panel. The gold badge replaces it when you approve.
- **Your comments**: how many of the threads you started are closed, such as `8/9`, next to
  GitLab's count of everyone's threads.
  - **Warn about answers**: a yellow triangle on that counter when someone else replied last on
    one of your open threads, so it's probably waiting for you.

For the threads you started in other people's merge requests:

- **Notification bell**: next to GitLab's To-Do counter, a list of replies to your comments and
  of comments someone else resolved. Each entry links to the comment.
- **Desktop notifications**: the same updates as system notifications, from any open GitLab
  tab, even in the background. Turn them on from the bell. Clicking one opens the comment.
- **Red dots**: on merge requests with updates since your last visit and, inside the merge
  request, on the comments that changed.

Hover any badge for details. Each feature can be switched off from the extension's toolbar
button.

<p>
  <img src="docs/bell.png" alt="The notification bell's list of updates" width="540">
  <img src="docs/settings.png" alt="Feature switches in the toolbar popup" width="250">
</p>

## Install

### Chrome

Works in Chrome and other Chromium browsers, such as Edge, Brave and Arc.

1. Download or clone this repository.
2. Go to `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `extension` folder.

### Safari

Needs macOS 12 or later and Xcode.

1. Run `scripts/build-safari.sh`. It builds the app and installs it as
   `~/Applications/GitLab Approved by You.app`.
2. Open the app once, then turn the extension on in Safari **Settings > Extensions**.
3. Allow it on your GitLab site when Safari asks.

Without an Apple developer team, the app is signed to run on your Mac only. Safari then loads it
once you turn on **Allow unsigned extensions** in **Develop > Developer Settings** (to see the
Develop menu, turn on **Show features for web developers** in **Settings > Advanced**). Safari
turns that setting off again when it quits. To sign the app instead, create
`scripts/safari.local.env` with your team ID, shown in Xcode **Settings > Accounts**. A free
Apple ID works too.

```sh
DEVELOPMENT_TEAM=ABCDE12345
APP_BUNDLE_ID=com.yourname.gitlab-approved-by-you
```

## Compatibility

Tested with GitLab 18.10 (self-managed). It works with GitLab.com and self-managed instances that
use the standard `/:namespace/:project/-/merge_requests/:iid` URLs.

The extension asks to run on all websites because GitLab can be on any domain, and it only
activates on GitLab pages. You can limit it to your GitLab site: in Chrome with **Site access** in
the extension's details, and in Safari in **Settings > Websites**.

## Privacy

The extension reads GitLab data and never changes it. It only talks to the GitLab site you're on,
with your existing session, through these API endpoints:

- `GET /api/v4/user`
- `GET /api/v4/projects/:id/merge_requests/:iid/approvals`
- `GET /api/v4/projects/:id/merge_requests/:iid/discussions`
- `GET /api/v4/projects/:id/merge_requests/:iid`
- `GET /api/v4/projects/:id/merge_requests?iids[]=…`

Nothing is sent anywhere else. Your Reviewed marks, what it last saw in your threads and your
notifications stay in the browser's extension storage. Chrome syncs your feature switches between
your computers.

## How updates are checked

For each merge request where you started threads, the extension remembers the comments it has
seen and which threads were resolved. The first look only records that state, so older activity
doesn't show up as new. Every 5 minutes, one open GitLab tab checks those merge requests again,
in the background too when desktop notifications are on. Your own merge requests aren't tracked,
and merged or closed ones are dropped after a last check.

## Development

- `extension/`: the extension (Manifest V3), shared by Chrome and Safari. The version in its
  `manifest.json` is also the Safari app's version.
- `safari/`: the Xcode project that wraps `extension/` for Safari.
- `tests/`: tests that run the extension on mock GitLab pages, with `deno task test`
  ([Deno](https://deno.com)).
- `scripts/package-chrome.sh`: zips `extension/` into `dist/` for the Chrome Web Store.
- `scripts/make-icons.swift`: draws the icons, with `xcrun swift scripts/make-icons.swift`.

## License

[MIT](LICENSE)
