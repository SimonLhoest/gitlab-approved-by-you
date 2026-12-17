(async () => {
  "use strict";

  const api = globalThis.browser ?? globalThis.chrome;
  const { FEATURES, DEFAULT_SETTINGS, SETTINGS_KEY } = globalThis.gitlabApprovedByYou;
  // Same storage as the content script: synced in Chrome, local in Safari.
  const area = api.storage.sync ?? api.storage.local;
  const container = document.getElementById("features");

  document.getElementById("version").textContent = `Version ${api.runtime.getManifest().version}`;
  let settings = { ...DEFAULT_SETTINGS, ...(await area.get(SETTINGS_KEY))?.[SETTINGS_KEY] };

  let section = null;
  for (const feature of FEATURES) {
    if (feature.section !== section?.dataset.title) {
      section = document.createElement("section");
      section.dataset.title = feature.section;
      const heading = document.createElement("h2");
      heading.textContent = feature.section;
      section.append(heading);
      container.append(section);
    }
    section.append(renderFeature(feature));
  }
  updateDependentSwitches();

  function renderFeature(feature) {
    const row = document.createElement("label");
    row.className = feature.parent ? "feature is-child" : "feature";

    const text = document.createElement("span");
    text.className = "feature-text";
    const title = document.createElement("span");
    title.className = "feature-title";
    title.textContent = feature.title;
    const description = document.createElement("span");
    description.className = "feature-description";
    description.textContent = feature.description;
    text.append(title, description);

    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "switch";
    input.setAttribute("role", "switch");
    input.checked = settings[feature.id] !== false;
    input.dataset.feature = feature.id;
    if (feature.parent) {
      input.dataset.parent = feature.parent;
    }
    input.addEventListener("change", async () => {
      settings = { ...settings, [feature.id]: input.checked };
      updateDependentSwitches();
      await area.set({ [SETTINGS_KEY]: settings });
    });

    row.append(text, input);
    return row;
  }

  // An option that refines another one only applies while that one is on.
  function updateDependentSwitches() {
    for (const input of container.querySelectorAll("input[data-parent]")) {
      const parentOn = settings[input.dataset.parent] !== false;
      input.disabled = !parentOn;
      input.closest(".feature").classList.toggle("is-disabled", !parentOn);
    }
  }
})();
