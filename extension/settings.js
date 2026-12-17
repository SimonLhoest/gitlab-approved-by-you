// Feature switches shared by the content script and the toolbar popup.
globalThis.gitlabApprovedByYou = Object.freeze({
  SETTINGS_KEY: "settings",
  FEATURES: Object.freeze([
    {
      id: "approvedBadge",
      section: "Merge request list",
      title: "Your approval",
      description: "Gold “Approved” when you’ve approved."
    },
    {
      id: "approvalCount",
      section: "Merge request list",
      title: "Approval count",
      description: "Red count when 2 or more people approved."
    },
    {
      id: "reviewedBadge",
      section: "Merge request list",
      title: "Reviewed",
      description: "Blue “Reviewed” once you submit a review."
    },
    {
      id: "commentCounter",
      section: "Merge request list",
      title: "Your comments",
      description: "How many of your threads are closed, like 8/9."
    },
    {
      id: "answeredWarning",
      parent: "commentCounter",
      section: "Merge request list",
      title: "Warn about answers",
      description: "Yellow triangle when someone answered you."
    },
    {
      id: "notificationBell",
      section: "Updates on your comments",
      title: "Notification bell",
      description: "Replies and resolutions, in GitLab’s top bar."
    },
    {
      id: "desktopNotifications",
      parent: "notificationBell",
      section: "Updates on your comments",
      title: "Desktop notifications",
      description: "System notifications too, while GitLab is open."
    },
    {
      id: "updateDots",
      section: "Updates on your comments",
      title: "Red dots",
      description: "On what changed since your last visit."
    }
  ]),
  DEFAULT_SETTINGS: Object.freeze({
    approvedBadge: true,
    approvalCount: true,
    reviewedBadge: true,
    commentCounter: true,
    answeredWarning: true,
    notificationBell: true,
    desktopNotifications: true,
    updateDots: true
  })
});
