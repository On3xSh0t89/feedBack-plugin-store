(() => {
  'use strict';

  const GLOBAL_KEY = "__feedBackPluginStore";
  const API = "/api/plugins/plugin_store";
  const state = window[GLOBAL_KEY] || {
    bound: false,
    busy: new Set(),
    restartRequired: false,
    restarting: false,
    catalog: null,
    sidebarObserver: null,
    selfUpdating: false,
    searchQuery: "",
    filter: "all",
    versionContext: null,
  };
  window[GLOBAL_KEY] = state;

  function elements() {
    return {
      app: document.getElementById("plugin-store-app"),
      list: document.getElementById("plugin-store-list"),
      banner: document.getElementById("plugin-store-banner"),
      updateBanner: document.getElementById("plugin-store-update-banner"),
      updateTitle: document.getElementById("plugin-store-update-title"),
      updateDetail: document.getElementById("plugin-store-update-detail"),
      updateLink: document.getElementById("plugin-store-update-link"),
      refresh: document.getElementById("plugin-store-refresh"),
      restart: document.getElementById("plugin-store-restart"),
      search: document.getElementById("plugin-store-search"),
      filters: document.getElementById("plugin-store-filters"),
      updateAll: document.getElementById("plugin-store-update-all"),
      summaryInstalled: document.getElementById("plugin-store-summary-installed"),
      summaryUpdates: document.getElementById("plugin-store-summary-updates"),
      summaryAvailable: document.getElementById("plugin-store-summary-available"),
      addStore: document.getElementById("plugin-store-add-store"),
      installGithub: document.getElementById("plugin-store-install-github"),
      root: document.getElementById("plugin-store-root"),
      host: document.getElementById("plugin-store-host"),
      dialog: document.getElementById("plugin-store-add-dialog"),
      addForm: document.getElementById("plugin-store-add-form"),
      addUrl: document.getElementById("plugin-store-add-url"),
      addAck: document.getElementById("plugin-store-add-ack"),
      addSubmit: document.getElementById("plugin-store-add-submit"),
      addError: document.getElementById("plugin-store-add-error"),
      addClose: document.getElementById("plugin-store-add-close"),
      addCancel: document.getElementById("plugin-store-add-cancel"),
      githubDialog: document.getElementById("plugin-store-github-dialog"),
      githubForm: document.getElementById("plugin-store-github-form"),
      githubUrl: document.getElementById("plugin-store-github-url"),
      githubAck: document.getElementById("plugin-store-github-ack"),
      githubSubmit: document.getElementById("plugin-store-github-submit"),
      githubError: document.getElementById("plugin-store-github-error"),
      githubClose: document.getElementById("plugin-store-github-close"),
      githubCancel: document.getElementById("plugin-store-github-cancel"),
      versionsDialog: document.getElementById("plugin-store-versions-dialog"),
      versionsTitle: document.getElementById("plugin-store-versions-title"),
      versionsRepo: document.getElementById("plugin-store-versions-repo"),
      versionsList: document.getElementById("plugin-store-versions-list"),
      versionsClose: document.getElementById("plugin-store-versions-close"),
    };
  }

  function sidebarStoreIcon() {
    return `
      <svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor"
           stroke-width="1.8" viewBox="0 0 24 24" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round"
              d="M4 7h16l-1 13H5L4 7zm3 0V5a5 5 0 0110 0v2M8 11h.01M12 11h.01M16 11h.01"/>
      </svg>`;
  }

  function syncSidebarEntryActive() {
    const entry = document.getElementById("plugin-store-sidebar-entry");
    const pluginScreen = document.getElementById("plugin-plugin_store");
    if (!entry || !pluginScreen) return;

    const active = pluginScreen.classList.contains("active");
    entry.classList.toggle("bg-fb-card", active);
    entry.classList.toggle("text-fb-text", active);
    entry.classList.toggle("text-fb-textDim", !active);
  }

  function ensureSidebarEntry() {
    const nav = document.getElementById("v3-nav");
    if (!nav) return;

    if (document.getElementById("plugin-store-sidebar-entry")) {
      syncSidebarEntryActive();
      return;
    }

    const pluginsEntry = nav.querySelector('[data-v3-nav="plugins"]');
    if (!pluginsEntry) return;

    const entry = document.createElement("a");
    entry.id = "plugin-store-sidebar-entry";
    entry.href = "#/plugin-store";
    entry.className =
      "flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-fb-textDim " +
      "hover:text-fb-text hover:bg-fb-card/50 transition-colors";
    entry.innerHTML =
      sidebarStoreIcon() +
      '<span class="truncate v3-nav-label">Plugin Store</span>';

    entry.addEventListener("click", (event) => {
      event.preventDefault();
      if (typeof window.showScreen === "function") {
        window.showScreen("plugin-plugin_store");
      }
      syncSidebarEntryActive();
    });

    pluginsEntry.insertAdjacentElement("afterend", entry);
    syncSidebarEntryActive();
  }

  async function checkSelfUpdate(forceRefresh = false) {
    const {
      updateBanner,
      updateTitle,
      updateDetail,
      updateLink,
    } = elements();

    if (!updateBanner) return;

    try {
      const status = await api(
        `/self-update?refresh=${forceRefresh ? "true" : "false"}`
      );

      if (!status.update_available) {
        updateBanner.hidden = true;
        return;
      }

      const installed = status.installed_version || "unknown";
      const available = status.available_version || "newer";

      if (updateTitle) {
        updateTitle.textContent = `Plugin Store ${available} is available`;
      }
      if (updateDetail) {
        updateDetail.textContent =
          `You are running ${installed}. Update and restart feedBack to apply ${available}.`;
      }
      if (updateLink) {
        updateLink.disabled = state.selfUpdating;
        updateLink.textContent = state.selfUpdating
          ? "Updating…"
          : "Update Plugin Store";
      }

      updateBanner.hidden = false;
    } catch (_) {
      // Advisory only: a failed GitHub check must never break the catalog.
      updateBanner.hidden = true;
    }
  }

  function setBanner(message, kind = "info") {
    // Restart progress has to show wherever the restart was started from.
    if (state.restarting) setInstalledMessage(message, kind);
    const { banner } = elements();
    if (!banner) return;
    if (!message) {
      banner.hidden = true;
      banner.textContent = "";
      banner.dataset.kind = "";
      return;
    }
    banner.hidden = false;
    banner.dataset.kind = kind;
    banner.textContent = message;
  }

  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    if (options.method && options.method !== "GET") {
      headers.set("X-FeedBack-Plugin-Store", "1");
    }
    if (options.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const response = await fetch(`${API}${path}`, {
      ...options,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message =
        payload && typeof payload.detail === "string"
          ? payload.detail
          : `Request failed with HTTP ${response.status}`;
      throw new Error(message);
    }
    return payload;
  }

  function restartModeLabel(info) {
    if (!info) return "unknown";
    if (info.mode === "container") return "container";
    if (info.mode === "desktop") return "desktop";
    if (info.mode === "manual") return "manual";
    return info.mode || "unknown";
  }

  function restartFailureMessage(info) {
    if (info && info.mode === "desktop") {
      return "feedBack Desktop did not restart its backend within 60 seconds. Quit feedBack completely and reopen it.";
    }
    if (info && info.mode === "container") {
      return "feedBack did not return within 60 seconds. Check the container restart policy and logs.";
    }
    return "Automatic restart is unavailable on this installation. Quit feedBack completely and reopen it.";
  }

  function manualRestartMessage(prefix = "Changes installed.") {
    return `${prefix} Automatic restart is unavailable on this installation. Quit feedBack completely and reopen it.`;
  }

  async function loadRestartInfo() {
    try {
      state.restartInfo = await api("/restart-info");
    } catch (_) {
      state.restartInfo = null;
    }
    syncRestartButton();
  }

  function syncRestartButton() {
    // One button on the store's own page, one in Settings → Plugins.
    for (const restart of [elements().restart, settingsElements().restart]) {
      if (!restart) continue;
      restart.hidden = !state.restartRequired;
      restart.disabled = state.restarting;
      if (state.restarting) {
        restart.textContent = "Restarting…";
      } else if (state.restartInfo && state.restartInfo.automatic === false) {
        restart.textContent = "Restart feedBack manually";
      } else {
        restart.textContent = "Restart feedBack";
      }
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  async function waitForNewInstance(oldInstanceId, timeoutMs = 60000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await sleep(1000);
      try {
        const response = await fetch(`${API}/instance?_=${Date.now()}`, {
          method: "GET",
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!response.ok) continue;
        const payload = await response.json();
        if (payload.instance_id && payload.instance_id !== oldInstanceId) {
          return true;
        }
      } catch (_) {
        // Expected while Docker is between the old and new feedBack process.
      }
    }
    return false;
  }

  async function refreshPluginStoreFrontendAssets(expectedVersion) {
    // Some feedBack builds keep plugin screen HTML / classic JS cached across
    // a backend restart. Force-refresh the exact URLs the host loader uses so
    // the subsequent full-page navigation cannot resurrect the old Plugin
    // Store frontend from HTTP cache.
    const urls = [
      "/api/plugins/plugin_store/screen.html",
      "/api/plugins/plugin_store/screen.js",
      "/api/plugins/plugin_store/settings.html",
      "/api/plugins/plugin_store/assets/plugin.css",
    ];

    // Wait briefly for the restarted backend to report the expected plugin
    // version before refreshing assets. Plugin registration is incremental.
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`/api/plugins?_=${Date.now()}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (response.ok) {
          const plugins = await response.json();
          const self = Array.isArray(plugins)
            ? plugins.find((plugin) => plugin && plugin.id === "plugin_store")
            : null;
          if (!expectedVersion || (self && self.version === expectedVersion)) {
            break;
          }
        }
      } catch (_) {
        // Backend may still be completing plugin registration.
      }
      await sleep(500);
    }

    await Promise.allSettled(
      urls.map((url) =>
        fetch(url, {
          method: "GET",
          cache: "reload",
          credentials: "same-origin",
          headers: {
            "Cache-Control": "no-cache",
          },
        })
      )
    );
  }

  function hardReloadAfterSelfUpdate(version) {
    const url = new URL(window.location.href);
    url.searchParams.set(
      "_plugin_store_reload",
      `${version || "updated"}-${Date.now()}`
    );
    window.location.replace(url.toString());
  }

  async function updatePluginStore() {
    if (state.selfUpdating || state.restarting) return;

    state.selfUpdating = true;
    const { updateLink } = elements();
    if (updateLink) {
      updateLink.disabled = true;
      updateLink.textContent = "Updating…";
    }
    setBanner(
      "Downloading and validating the Plugin Store update…",
      "info"
    );

    try {
      const result = await api("/self-update/install", { method: "POST" });
      state.restartInfo = result;

      if (result.manual_required || result.restarting === false) {
        state.restartRequired = true;
        state.restarting = false;
        state.selfUpdating = false;
        syncRestartButton();
        if (updateLink) {
          updateLink.disabled = true;
          updateLink.textContent = "Update Installed";
        }
        setBanner(
          manualRestartMessage(
            `Plugin Store ${result.version || "update"} installed.`
          ),
          "warning"
        );
        return;
      }

      state.restarting = true;
      syncRestartButton();
      if (updateLink) updateLink.textContent = "Restarting…";
      setBanner(
        `Plugin Store ${result.version || "update"} installed. Restarting feedBack (${restartModeLabel(result)})…`,
        "success"
      );

      const restarted = await waitForNewInstance(result.instance_id);
      if (restarted) {
        setBanner("feedBack is back. Refreshing Plugin Store assets…", "success");
        await refreshPluginStoreFrontendAssets(result.version);
        hardReloadAfterSelfUpdate(result.version);
        return;
      }

      setBanner(restartFailureMessage(result), "error");
    } catch (error) {
      setBanner(error.message || String(error), "error");
      state.selfUpdating = false;
      state.restarting = false;
      syncRestartButton();
      if (updateLink) {
        updateLink.disabled = false;
        updateLink.textContent = "Update Plugin Store";
      }
    }
  }

  async function restartFeedBack(confirmRestart = true) {
    if (state.restarting) return;

    if (state.restartInfo && state.restartInfo.automatic === false) {
      setBanner(
        manualRestartMessage("A feedBack restart is required."),
        "warning"
      );
      return;
    }

    if (confirmRestart && !window.confirm(
      "Restart feedBack now? The page will wait for it to return and then reload automatically."
    )) return;

    state.restarting = true;
    syncRestartButton();
    setBanner("Restarting feedBack… waiting for the server to come back online.", "info");

    try {
      const result = await api("/restart", { method: "POST" });
      state.restartInfo = result;

      if (result.manual_required || result.restarting === false) {
        setBanner(
          manualRestartMessage("A feedBack restart is required."),
          "warning"
        );
        return;
      }

      const restarted = await waitForNewInstance(result.instance_id);
      if (restarted) {
        setBanner("feedBack is back. Reloading…", "success");
        await sleep(250);
        window.location.reload();
        return;
      }
      setBanner(restartFailureMessage(result), "error");
    } catch (error) {
      setBanner(error.message || String(error), "error");
    } finally {
      state.restarting = false;
      syncRestartButton();
    }
  }

  function openSettingsPanel(pluginId, tries = 16) {
    let target = null;
    // A plugin's settings.category can put its panel on another settings tab.
    const all = document.querySelectorAll('[id^="plugin-settings"] details[data-plugin-id]');
    for (const details of all) {
      if (details.getAttribute("data-plugin-id") === pluginId) {
        target = details;
        break;
      }
    }
    if (target) {
      const panel = target.closest(".fb-tabpanel");
      const tab = panel && document.querySelector(`#settings-tabbar .fb-tab[data-tab="${panel.dataset.tab}"]`);
      if (tab) tab.click();
      target.open = true;
      try {
        target.style.scrollMarginTop = "90px"; // clear of the top bar
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (_) {
        target.scrollIntoView();
      }
      return;
    }
    if (tries > 0) {
      window.requestAnimationFrame(() => openSettingsPanel(pluginId, tries - 1));
    }
  }

  function openPluginSettings(plugin) {
    if (!plugin || !plugin.installed || !plugin.has_settings) return;
    if (typeof window.showScreen === "function") {
      window.showScreen("settings");
      openSettingsPanel(plugin.id);
    }
  }

  function openPluginScreen(plugin) {
    if (!plugin || !plugin.installed || !plugin.has_screen) return;
    if (typeof window.showScreen !== "function") return;

    // feedBack mounts every plugin screen as `plugin-<id>`; a manifest's
    // nav.screen (e.g. "practice") is not an element id, so try the host's
    // id first and keep nav.screen only as a fallback.
    const screenId = [`plugin-${plugin.id}`, plugin.nav_screen]
      .find((id) => id && document.getElementById(id));
    if (screenId) {
      window.showScreen(screenId);
      return;
    }
    if (plugin.has_settings) {
      openPluginSettings(plugin);
      return;
    }
    setBanner(`${plugin.name} is still loading. Try opening it again in a moment.`, "warning");
  }

  function openInstalledPlugin(plugin) {
    if (!plugin || !plugin.installed) return;
    if (plugin.has_settings) openPluginSettings(plugin);
    else if (plugin.has_screen) openPluginScreen(plugin);
  }

  function actionButton(label, className, disabled, handler, title = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `plugin-store__button ${className || ""}`.trim();
    button.textContent = label;
    button.disabled = Boolean(disabled);
    if (title) button.title = title;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      handler(event);
    });
    return button;
  }

  function badge(text, kind = "default") {
    const el = document.createElement("span");
    el.className = `plugin-store__badge plugin-store__badge--${kind}`;
    el.textContent = text;
    return el;
  }

  function pluginMatchesView(plugin, store) {
    const filter = state.filter || "all";
    if (filter === "installed" && !plugin.installed) return false;
    if (
      filter === "updates" &&
      !(plugin.status === "update_available" && plugin.can_update)
    ) return false;
    if (filter === "available" && plugin.installed) return false;

    const query = (state.searchQuery || "").trim().toLowerCase();
    if (!query) return true;

    const haystack = [
      plugin.id,
      plugin.name,
      plugin.description,
      plugin.repository,
      store && store.name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  }

  function catalogSummary(data) {
    const seen = new Map();

    for (const store of (data && data.stores) || []) {
      for (const plugin of store.plugins || []) {
        if (!plugin || !plugin.id) continue;

        // Prefer an installed/update entry when duplicate ids appear across stores.
        const existing = seen.get(plugin.id);
        if (
          !existing ||
          plugin.installed ||
          plugin.status === "update_available"
        ) {
          seen.set(plugin.id, plugin);
        }
      }
    }

    let installed = 0;
    let updates = 0;
    let available = 0;

    for (const plugin of seen.values()) {
      if (plugin.installed) installed += 1;
      if (plugin.status === "update_available" && plugin.can_update) updates += 1;
      if (!plugin.installed && plugin.can_install) available += 1;
    }

    return { installed, updates, available };
  }

  function renderCatalogSummary(data) {
    const {
      summaryInstalled,
      summaryUpdates,
      summaryAvailable,
    } = elements();

    const summary = catalogSummary(data);

    if (summaryInstalled) summaryInstalled.textContent = String(summary.installed);
    if (summaryUpdates) summaryUpdates.textContent = String(summary.updates);
    if (summaryAvailable) summaryAvailable.textContent = String(summary.available);
  }

  function availableUpdates(data) {
    const updates = [];
    for (const store of (data && data.stores) || []) {
      for (const plugin of store.plugins || []) {
        if (
          plugin.status === "update_available" &&
          plugin.can_update &&
          !plugin.excluded
        ) {
          updates.push({ store, plugin });
        }
      }
    }
    return updates;
  }

  function syncUpdateAllButton() {
    const { updateAll } = elements();
    if (!updateAll) return;
    const updates = availableUpdates(state.catalog);
    const busy = state.busy.has("update-all");
    updateAll.hidden = updates.length === 0;
    updateAll.disabled = busy;
    updateAll.textContent = busy
      ? "Updating…"
      : `Update All (${updates.length})`;
  }

  function statusLabel(plugin) {
    const builtin = plugin.install_source === "builtin";
    const manual = plugin.install_source === "manual";
    switch (plugin.status) {
      case "installed":
        return builtin
          ? `Built into feedBack ${plugin.installed_version || ""}`.trim()
          : `Installed ${plugin.installed_version || ""}`.trim();
      case "update_available":
        return builtin
          ? `Built into feedBack ${plugin.installed_version || "?"} — update ${plugin.version} available`
          : `Update available: ${plugin.installed_version || "?"} → ${plugin.version}`;
      case "local_newer":
        return builtin
          ? `Built into feedBack ${plugin.installed_version || "?"} (newer than catalog)`
          : `Installed ${plugin.installed_version || "?"} (newer than catalog)`;
      case "installed_external":
        if (manual) {
          const newer = plugin.catalog_newer ? ` (catalog has ${plugin.version})` : "";
          return `Installed manually ${plugin.installed_version || ""}${newer} — manage it in Settings → Plugins`;
        }
        return `Installed ${plugin.installed_version || ""} — not managed by this store`.trim();
      case "incompatible":
        return "Not compatible with this feedBack version";
      case "broken":
        return "Installed, but manifest validation failed";
      default:
        return `Available ${plugin.version}`;
    }
  }

  function thirdPartyInstallWarning(plugin, store) {
    return [
      `Install ${plugin.name} from third-party store “${store.name}”?`,
      "",
      `Repository: ${plugin.repository}`,
      "",
      "This plugin can execute server-side and browser code with feedBack's permissions. Third-party plugins are not reviewed or endorsed by feedBack.",
      "",
      "Continue only if you trust this store and repository."
    ].join("\n");
  }

  async function mutate(plugin, store, operation) {
    const key = `${operation}:${store.id}:${plugin.id}`;
    if (state.busy.has(key)) return;

    if (operation === "remove") {
      if (!window.confirm(
        `Remove ${plugin.name}? The plugin files will be deleted. The change takes effect after feedBack restarts.`
      )) return;
    } else if (store.third_party) {
      if (!window.confirm(thirdPartyInstallWarning(plugin, store))) return;
    }

    state.busy.add(key);
    renderCatalog(state.catalog);
    setBanner(`${operation[0].toUpperCase()}${operation.slice(1)}ing ${plugin.name}…`);

    try {
      const method = operation === "remove" ? "DELETE" : "POST";
      const options = { method };
      if (method === "POST") {
        options.body = JSON.stringify({
          acknowledge_third_party: store.third_party === true,
        });
      }
      await api(
        `/${operation}/${encodeURIComponent(store.id)}/${encodeURIComponent(plugin.id)}`,
        options
      );
      state.restartRequired = true;
      syncRestartButton();
      setBanner(
        `${plugin.name}: ${operation} completed. Restart feedBack to apply the change.`,
        "success"
      );
      await loadCatalog(false);
    } catch (error) {
      setBanner(error.message || String(error), "error");
    } finally {
      state.busy.delete(key);
      renderCatalog(state.catalog);
    }
  }

  async function checkPlugin(plugin, store) {
    const key = `check:${store.id}:${plugin.id}`;
    if (state.busy.has(key)) return;
    state.busy.add(key);
    renderCatalog(state.catalog);
    setBanner(`Checking ${plugin.name}…`);

    try {
      const checked = await api(
        `/check/${encodeURIComponent(store.id)}/${encodeURIComponent(plugin.id)}`
      );
      setBanner(
        checked.status === "update_available"
          ? `${plugin.name}: update ${checked.version} is available.`
          : `${plugin.name} is up to date.`,
        checked.status === "update_available" ? "warning" : "success"
      );
      await loadCatalog(false);
    } catch (error) {
      setBanner(error.message || String(error), "error");
    } finally {
      state.busy.delete(key);
      renderCatalog(state.catalog);
    }
  }

  async function toggleExcluded(plugin) {
    const next = !plugin.excluded;
    const key = `exclude:${plugin.id}`;
    if (state.busy.has(key)) return;
    state.busy.add(key);
    renderCatalog(state.catalog);

    try {
      await api(`/exclude/${encodeURIComponent(plugin.id)}`, {
        method: "POST",
        body: JSON.stringify({ excluded: next }),
      });
      setBanner(
        next
          ? `${plugin.name} will be skipped by Update All.`
          : `${plugin.name} is included in Update All again.`,
        "success"
      );
      await loadCatalog(false);
    } catch (error) {
      setBanner(error.message || String(error), "error");
    } finally {
      state.busy.delete(key);
      renderCatalog(state.catalog);
    }
  }

  function closeVersionsDialog() {
    const { versionsDialog } = elements();
    state.versionContext = null;
    if (!versionsDialog) return;
    if (typeof versionsDialog.close === "function") versionsDialog.close();
    else versionsDialog.removeAttribute("open");
  }

  async function installVersion(plugin, store, item) {
    if (item.compatible === false) return;

    if (store.third_party) {
      if (!window.confirm(thirdPartyInstallWarning(plugin, store))) return;
    }

    const action = plugin.installed ? "Switch" : "Install";
    if (!window.confirm(
      `${action} ${plugin.name} ${item.version} (${item.label || item.ref})?\n\n` +
      (plugin.installed
        ? "The current version will be saved as a rollback snapshot. "
        : "") +
      "Restart feedBack after the change."
    )) return;

    const key = `version:${store.id}:${plugin.id}:${item.ref}`;
    if (state.busy.has(key)) return;
    state.busy.add(key);

    const { versionsList } = elements();
    if (versionsList) {
      const loading = document.createElement("div");
      loading.className = "plugin-store__loading";
      loading.textContent = `Installing ${plugin.name} ${item.version}…`;
      versionsList.replaceChildren(loading);
    }

    try {
      const result = await api(
        `/version/${encodeURIComponent(store.id)}/${encodeURIComponent(plugin.id)}`,
        {
          method: "POST",
          body: JSON.stringify({
            ref: item.ref,
            ref_kind: item.ref_kind,
            acknowledge_third_party: store.third_party === true,
          }),
        }
      );
      state.restartRequired = true;
      syncRestartButton();
      closeVersionsDialog();
      setBanner(
        `${plugin.name} ${result.version} installed. Restart feedBack to apply it.`,
        "success"
      );
      await loadCatalog(false);
    } catch (error) {
      setBanner(error.message || String(error), "error");
      closeVersionsDialog();
    } finally {
      state.busy.delete(key);
    }
  }

  function renderVersions(plugin, store, data) {
    const { versionsTitle, versionsRepo, versionsList } = elements();
    if (!versionsList) return;

    if (versionsTitle) versionsTitle.textContent = `${plugin.name} Versions`;
    if (versionsRepo) versionsRepo.textContent = data.repository || plugin.repository || "";
    versionsList.replaceChildren();

    const versions = Array.isArray(data.versions) ? data.versions : [];
    if (!versions.length) {
      const empty = document.createElement("div");
      empty.className = "plugin-store__loading";
      empty.textContent = "No tagged versions were found.";
      versionsList.append(empty);
      return;
    }

    for (const item of versions) {
      const row = document.createElement("div");
      row.className = "plugin-store__version-row";

      const info = document.createElement("div");
      info.className = "plugin-store__version-info";

      const version = document.createElement("strong");
      version.textContent = item.version || item.ref;
      info.append(version);

      const ref = document.createElement("span");
      ref.textContent =
        item.label === "Latest"
          ? `Latest · ${item.ref}`
          : `Git tag · ${item.label || item.ref}`;
      info.append(ref);

      if (item.compatibility_reason) {
        const reason = document.createElement("small");
        reason.className = "plugin-store__error";
        reason.textContent = item.compatibility_reason;
        info.append(reason);
      }

      const isInstalled =
        plugin.installed &&
        plugin.installed_version === item.version;

      const button = actionButton(
        isInstalled
          ? "Installed"
          : plugin.installed
            ? "Switch"
            : "Install",
        isInstalled
          ? "plugin-store__button--secondary"
          : "plugin-store__button--primary",
        isInstalled || item.compatible === false,
        () => installVersion(plugin, store, item)
      );

      row.append(info, button);
      versionsList.append(row);
    }
  }

  async function showVersions(plugin, store) {
    const {
      versionsDialog,
      versionsTitle,
      versionsRepo,
      versionsList,
    } = elements();
    if (!versionsDialog || !versionsList) return;

    state.versionContext = { plugin, store };
    if (versionsTitle) versionsTitle.textContent = `${plugin.name} Versions`;
    if (versionsRepo) versionsRepo.textContent = plugin.repository || "";
    const loading = document.createElement("div");
    loading.className = "plugin-store__loading";
    loading.textContent = "Loading GitHub versions…";
    versionsList.replaceChildren(loading);

    if (typeof versionsDialog.showModal === "function") versionsDialog.showModal();
    else versionsDialog.setAttribute("open", "");

    try {
      const data = await api(
        `/versions/${encodeURIComponent(store.id)}/${encodeURIComponent(plugin.id)}`
      );
      renderVersions(plugin, store, data);
    } catch (error) {
      versionsList.replaceChildren();
      const failure = document.createElement("div");
      failure.className = "plugin-store__dialog-error";
      failure.textContent = error.message || String(error);
      versionsList.append(failure);
    }
  }

  async function rollbackPlugin(plugin) {
    const version = plugin.rollback_version || "previous version";
    if (!window.confirm(
      `Roll back ${plugin.name} to ${version}?\n\nThe current version will be saved as another rollback snapshot. The change takes effect after feedBack restarts.`
    )) return;

    const key = `rollback:${plugin.id}`;
    if (state.busy.has(key)) return;
    state.busy.add(key);
    renderCatalog(state.catalog);
    setBanner(`Rolling back ${plugin.name}…`);

    try {
      const result = await api(`/rollback/${encodeURIComponent(plugin.id)}`, {
        method: "POST",
      });
      state.restartRequired = true;
      syncRestartButton();
      setBanner(
        `${plugin.name} rolled back to ${result.version || version}. Restart feedBack to apply it.`,
        "success"
      );
      await loadCatalog(false);
    } catch (error) {
      setBanner(error.message || String(error), "error");
    } finally {
      state.busy.delete(key);
      renderCatalog(state.catalog);
    }
  }

  async function updateAllPlugins() {
    const updates = availableUpdates(state.catalog);
    if (!updates.length || state.busy.has("update-all")) return;

    const thirdParty = updates.filter(({ store }) => store.third_party);
    const names = updates.map(({ plugin }) => plugin.name).join(", ");
    let message =
      `Update ${updates.length} plugin${updates.length === 1 ? "" : "s"}?\n\n${names}\n\n` +
      "A rollback snapshot will be created before each update. Restart feedBack once when all updates finish.";

    if (thirdParty.length) {
      message +=
        `\n\nWARNING: ${thirdParty.length} update${thirdParty.length === 1 ? "" : "s"} ` +
        "come from third-party stores. Those plugins can execute unreviewed code with feedBack's permissions.";
    }
    if (!window.confirm(message)) return;

    state.busy.add("update-all");
    syncUpdateAllButton();
    renderCatalog(state.catalog);
    setBanner(`Updating ${updates.length} plugins…`);

    try {
      const result = await api("/update-all", {
        method: "POST",
        body: JSON.stringify({
          acknowledge_third_party: thirdParty.length > 0,
        }),
      });

      if (result.updated_count > 0) {
        state.restartRequired = true;
        syncRestartButton();
      }

      if (result.failed_count > 0) {
        const failures = (result.failed || [])
          .map((item) => `${item.name || item.plugin_id}: ${item.error}`)
          .join("  ");
        setBanner(
          `Updated ${result.updated_count}; ${result.failed_count} failed. ${failures}`,
          "warning"
        );
      } else if (result.updated_count > 0) {
        setBanner(
          `Updated ${result.updated_count} plugin${result.updated_count === 1 ? "" : "s"}. Restart feedBack to apply the changes.`,
          "success"
        );
      } else {
        setBanner("No plugin updates are currently available.", "info");
      }

      await loadCatalog(false);
    } catch (error) {
      setBanner(error.message || String(error), "error");
    } finally {
      state.busy.delete("update-all");
      syncUpdateAllButton();
      renderCatalog(state.catalog);
    }
  }

  function renderPlugin(plugin, store) {
    const card = document.createElement("article");
    card.className = "plugin-store__card";

    const canOpenInstalled = plugin.installed && (plugin.has_settings || plugin.has_screen);
    if (canOpenInstalled) {
      card.classList.add("plugin-store__card--openable");
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.setAttribute(
        "aria-label",
        plugin.has_settings ? `Open ${plugin.name} settings` : `Open ${plugin.name}`
      );
      card.addEventListener("click", () => openInstalledPlugin(plugin));
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openInstalledPlugin(plugin);
        }
      });
    }

    const body = document.createElement("div");
    body.className = "plugin-store__card-body";

    const titleRow = document.createElement("div");
    titleRow.className = "plugin-store__title-row";
    const title = document.createElement("h3");
    title.textContent = plugin.name;
    titleRow.append(title);
    if (store.third_party) titleRow.append(badge("THIRD-PARTY", "warning"));
    if (plugin.excluded) titleRow.append(badge("EXCLUDED", "warning"));
    body.append(titleRow);

    const description = document.createElement("p");
    description.className = "plugin-store__description";
    description.textContent = plugin.description || "No description provided.";
    body.append(description);

    const status = document.createElement("p");
    status.className = `plugin-store__status plugin-store__status--${plugin.status}`;
    status.textContent = statusLabel(plugin);
    body.append(status);

    if (store.third_party) {
      const repo = document.createElement("p");
      repo.className = "plugin-store__repo";
      repo.textContent = plugin.repository;
      body.append(repo);
    }

    if (plugin.compatibility_reason) {
      const compatibility = document.createElement("p");
      compatibility.className = "plugin-store__compatibility";
      compatibility.textContent = plugin.compatibility_reason;
      body.append(compatibility);
    }

    if (plugin.error) {
      const error = document.createElement("p");
      error.className = "plugin-store__error";
      error.textContent = plugin.error;
      body.append(error);
    }

    const actions = document.createElement("div");
    actions.className = "plugin-store__actions";

    if (!plugin.installed) {
      const busy = state.busy.has(`install:${store.id}:${plugin.id}`);
      const disabled = busy || !plugin.can_install;
      actions.append(
        actionButton(
          plugin.compatible === false ? "Incompatible" : "Install",
          "plugin-store__button--primary",
          disabled,
          () => mutate(plugin, store, "install"),
          plugin.compatibility_reason || ""
        )
      );
    } else {
      if (plugin.status === "update_available" || plugin.status === "broken") {
        const busy = state.busy.has(`update:${store.id}:${plugin.id}`);
        actions.append(
          actionButton(
            plugin.status === "broken" ? "Repair" : "Update",
            "plugin-store__button--primary",
            busy || !plugin.can_update,
            () => mutate(plugin, store, "update"),
            !plugin.can_update && store.third_party
              ? "Automatic update is blocked because this install is not managed by this store or is incompatible."
              : ""
          )
        );
      }

      if (plugin.rollback_available) {
        const rollbackBusy = state.busy.has(`rollback:${plugin.id}`);
        actions.append(
          actionButton(
            `Roll Back to ${plugin.rollback_version || "Previous"}`,
            "plugin-store__button--secondary",
            rollbackBusy,
            () => rollbackPlugin(plugin)
          )
        );
      }

      if (plugin.has_settings) {
        actions.append(
          actionButton(
            "Settings",
            "plugin-store__button--secondary",
            false,
            () => openPluginSettings(plugin)
          )
        );
      }
      if (plugin.has_screen) {
        actions.append(
          actionButton(
            "Open Plugin",
            "plugin-store__button--secondary",
            false,
            () => openPluginScreen(plugin)
          )
        );
      }
      if (plugin.can_remove) {
        const busy = state.busy.has(`remove:${store.id}:${plugin.id}`);
        actions.append(
          actionButton(
            "Remove",
            "plugin-store__button--danger",
            busy,
            () => mutate(plugin, store, "remove")
          )
        );
      }
    }

    const checkBusy = state.busy.has(`check:${store.id}:${plugin.id}`);
    actions.append(
      actionButton(
        checkBusy ? "Checking…" : "Check",
        "plugin-store__button--secondary",
        checkBusy,
        () => checkPlugin(plugin, store),
        "Check just this plugin for a newer version."
      )
    );

    actions.append(
      actionButton(
        "Versions",
        "plugin-store__button--secondary",
        false,
        () => showVersions(plugin, store),
        "View tagged GitHub versions and switch to a specific release."
      )
    );

    if (plugin.installed) {
      const excludeBusy = state.busy.has(`exclude:${plugin.id}`);
      actions.append(
        actionButton(
          plugin.excluded ? "Include in Update All" : "Exclude from Update All",
          "plugin-store__button--secondary",
          excludeBusy,
          () => toggleExcluded(plugin)
        )
      );
    }

    card.append(body, actions);
    return card;
  }

  async function removeThirdPartyStore(store) {
    const pluginCount = Array.isArray(store.plugins) ? store.plugins.length : 0;
    if (!window.confirm(
      `Remove third-party store “${store.name}”?\n\nThis removes the catalog source only. Any plugins already installed from it will remain installed.\n\nCatalog plugins: ${pluginCount}`
    )) return;

    try {
      const result = await api(`/stores/${encodeURIComponent(store.id)}`, {
        method: "DELETE",
      });
      const preserved = result.installed_plugins_preserved || [];
      const suffix = preserved.length
        ? ` Installed plugins were preserved: ${preserved.join(", ")}.`
        : "";
      setBanner(`Removed third-party store “${store.name}”.${suffix}`, "success");
      await loadCatalog(false);
    } catch (error) {
      setBanner(error.message || String(error), "error");
    }
  }

  function renderStore(store) {
    const section = document.createElement("section");
    section.className = "plugin-store__store";
    if (store.third_party) section.classList.add("plugin-store__store--third-party");

    const header = document.createElement("div");
    header.className = "plugin-store__store-header";

    const headingWrap = document.createElement("div");
    const headingLine = document.createElement("div");
    headingLine.className = "plugin-store__store-heading-line";
    const heading = document.createElement("h2");
    heading.textContent = store.name;
    headingLine.append(heading);
    headingLine.append(
      badge(store.third_party ? "THIRD-PARTY STORE" : "OFFICIAL", store.third_party ? "warning" : "official")
    );
    headingWrap.append(headingLine);

    if (store.description) {
      const description = document.createElement("p");
      description.className = "plugin-store__store-description";
      description.textContent = store.description;
      headingWrap.append(description);
    }

    if (store.url) {
      const source = document.createElement("p");
      source.className = "plugin-store__store-source";
      source.textContent = store.url;
      headingWrap.append(source);
    }
    header.append(headingWrap);

    if (store.third_party && !store.direct) {
      header.append(
        actionButton(
          "Remove Store",
          "plugin-store__button--danger",
          false,
          () => removeThirdPartyStore(store)
        )
      );
    }
    section.append(header);

    if (store.third_party) {
      const risk = document.createElement("div");
      risk.className = "plugin-store__third-party-notice";
      risk.textContent =
        "Third-party plugins are unreviewed and may execute code with feedBack's permissions. Verify the repository before installing.";
      section.append(risk);
    }

    if (store.warning) {
      const warning = document.createElement("div");
      warning.className = "plugin-store__store-warning";
      warning.textContent = store.warning;
      section.append(warning);
    }

    const grid = document.createElement("div");
    grid.className = "plugin-store__grid";
    const visiblePlugins = (store.plugins || []).filter((plugin) =>
      pluginMatchesView(plugin, store)
    );

    for (const plugin of visiblePlugins) {
      grid.append(renderPlugin(plugin, store));
    }

    if (visiblePlugins.length === 0) {
      if ((store.plugins || []).length === 0 && store.warning) {
        const empty = document.createElement("div");
        empty.className = "plugin-store__loading";
        empty.textContent = "This store is currently unavailable.";
        grid.append(empty);
      } else {
        return null;
      }
    }

    section.append(grid);
    return section;
  }

  function renderCatalog(data) {
    if (!data) return;
    const { list, root, host } = elements();
    if (!list) return;

    list.replaceChildren();
    let renderedStores = 0;
    for (const store of data.stores || []) {
      const section = renderStore(store);
      if (section) {
        list.append(section);
        renderedStores += 1;
      }
    }
    if (renderedStores === 0) {
      const empty = document.createElement("div");
      empty.className = "plugin-store__loading";
      empty.textContent =
        (state.searchQuery || state.filter !== "all")
          ? "No plugins match the current search/filter."
          : "No plugin stores are configured.";
      list.append(empty);
    }

    const { filters } = elements();
    if (filters) {
      for (const button of filters.querySelectorAll("[data-filter]")) {
        button.classList.toggle("is-active", button.dataset.filter === state.filter);
      }
    }
    syncUpdateAllButton();
    renderCatalogSummary(data);

    if (root) root.textContent = data.plugin_root ? `Install path: ${data.plugin_root}` : "";
    if (host) {
      host.textContent = data.host_version
        ? `feedBack ${data.host_version} · Plugin spec v${data.plugin_spec_major || 1}`
        : `feedBack version unavailable · Plugin spec v${data.plugin_spec_major || 1}`;
    }
  }

  async function loadCatalog(forceRefresh = false) {
    const { list, refresh } = elements();
    if (!list) return;
    if (refresh) refresh.disabled = true;

    if (!state.catalog) {
      list.replaceChildren();
      const loading = document.createElement("div");
      loading.className = "plugin-store__loading";
      loading.textContent = forceRefresh ? "Checking plugin stores…" : "Loading plugin catalog…";
      list.append(loading);
    }

    try {
      const data = await api(`/catalog?refresh=${forceRefresh ? "true" : "false"}`);
      state.catalog = data;
      renderCatalog(data);

      const warnings = (data.stores || [])
        .filter((store) => store.warning)
        .map((store) => `${store.name}: ${store.warning}`);
      if (warnings.length) {
        setBanner(warnings.join("  "), "warning");
      } else if (forceRefresh) {
        setBanner("Plugin stores refreshed.", "success");
      }
    } catch (error) {
      setBanner(error.message || String(error), "error");
      if (!state.catalog) {
        list.replaceChildren();
        const failure = document.createElement("div");
        failure.className = "plugin-store__loading plugin-store__error";
        failure.textContent = error.message || String(error);
        list.append(failure);
      }
    } finally {
      if (refresh) refresh.disabled = false;
    }
  }

  function showAddStoreDialog() {
    const { dialog, addUrl, addAck, addError } = elements();
    if (!dialog) return;
    if (addUrl) addUrl.value = "";
    if (addAck) addAck.checked = false;
    if (addError) {
      addError.hidden = true;
      addError.textContent = "";
    }
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    window.setTimeout(() => addUrl && addUrl.focus(), 0);
  }

  function closeAddStoreDialog() {
    const { dialog } = elements();
    if (!dialog) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }

  async function submitAddStore(event) {
    event.preventDefault();
    const { addUrl, addAck, addSubmit, addError } = elements();
    const url = addUrl ? addUrl.value.trim() : "";
    const acknowledged = Boolean(addAck && addAck.checked);

    if (!url || !acknowledged) {
      if (addError) {
        addError.hidden = false;
        addError.textContent = "Enter the YAML URL and acknowledge the third-party plugin warning.";
      }
      return;
    }

    if (addSubmit) addSubmit.disabled = true;
    if (addError) {
      addError.hidden = false;
      addError.textContent = "Checking store YAML and plugin compatibility…";
    }

    try {
      const result = await api("/stores", {
        method: "POST",
        body: JSON.stringify({ url, acknowledge_risk: true }),
      });
      closeAddStoreDialog();
      setBanner(`Added third-party store “${result.store.name}”.`, "success");
      await loadCatalog(false);
    } catch (error) {
      if (addError) {
        addError.hidden = false;
        addError.textContent = error.message || String(error);
      }
    } finally {
      if (addSubmit) addSubmit.disabled = false;
    }
  }

  function showGithubDialog() {
    const {
      githubDialog,
      githubUrl,
      githubAck,
      githubError,
    } = elements();
    if (!githubDialog) return;
    if (githubUrl) githubUrl.value = "";
    if (githubAck) githubAck.checked = false;
    if (githubError) {
      githubError.hidden = true;
      githubError.textContent = "";
    }
    if (typeof githubDialog.showModal === "function") githubDialog.showModal();
    else githubDialog.setAttribute("open", "");
    window.setTimeout(() => githubUrl && githubUrl.focus(), 0);
  }

  function closeGithubDialog() {
    const { githubDialog } = elements();
    if (!githubDialog) return;
    if (typeof githubDialog.close === "function") githubDialog.close();
    else githubDialog.removeAttribute("open");
  }

  async function submitGithubInstall(event) {
    event.preventDefault();
    const {
      githubUrl,
      githubAck,
      githubSubmit,
      githubError,
    } = elements();

    const repository = githubUrl ? githubUrl.value.trim() : "";
    const acknowledged = Boolean(githubAck && githubAck.checked);

    if (!repository || !acknowledged) {
      if (githubError) {
        githubError.hidden = false;
        githubError.textContent =
          "Enter a public GitHub repository URL and acknowledge the third-party code warning.";
      }
      return;
    }

    if (githubSubmit) githubSubmit.disabled = true;
    if (githubError) {
      githubError.hidden = false;
      githubError.textContent =
        "Validating plugin.json, feedBack compatibility, and repository structure…";
    }

    try {
      const result = await api("/direct/install", {
        method: "POST",
        body: JSON.stringify({
          repository,
          acknowledge_third_party: true,
        }),
      });
      closeGithubDialog();
      state.restartRequired = true;
      syncRestartButton();
      setBanner(
        `${result.plugin_id} ${result.version} installed from GitHub. Restart feedBack to load it.`,
        "success"
      );
      await loadCatalog(false);
    } catch (error) {
      if (githubError) {
        githubError.hidden = false;
        githubError.textContent = error.message || String(error);
      }
    } finally {
      if (githubSubmit) githubSubmit.disabled = false;
    }
  }

  function bind() {
    const {
      refresh, restart, addStore, addForm, addClose, addCancel, dialog,
      search, filters, updateAll, updateLink,
      installGithub, githubDialog, githubForm, githubClose, githubCancel,
      versionsDialog, versionsClose,
    } = elements();

    if (updateLink && updateLink.dataset.pluginStoreBound !== "1") {
      updateLink.dataset.pluginStoreBound = "1";
      updateLink.addEventListener("click", updatePluginStore);
    }
    if (refresh && refresh.dataset.pluginStoreBound !== "1") {
      refresh.dataset.pluginStoreBound = "1";
      refresh.addEventListener("click", () => {
        checkSelfUpdate(true);
        loadCatalog(true);
      });
    }
    if (search && search.dataset.pluginStoreBound !== "1") {
      search.dataset.pluginStoreBound = "1";
      search.value = state.searchQuery || "";
      search.addEventListener("input", () => {
        state.searchQuery = search.value || "";
        renderCatalog(state.catalog);
      });
    }
    if (filters && filters.dataset.pluginStoreBound !== "1") {
      filters.dataset.pluginStoreBound = "1";
      filters.addEventListener("click", (event) => {
        const button = event.target.closest("[data-filter]");
        if (!button) return;
        state.filter = button.dataset.filter || "all";
        renderCatalog(state.catalog);
      });
    }
    if (updateAll && updateAll.dataset.pluginStoreBound !== "1") {
      updateAll.dataset.pluginStoreBound = "1";
      updateAll.addEventListener("click", updateAllPlugins);
    }

    if (restart && restart.dataset.pluginStoreBound !== "1") {
      restart.dataset.pluginStoreBound = "1";
      restart.addEventListener("click", restartFeedBack);
    }
    if (installGithub && installGithub.dataset.pluginStoreBound !== "1") {
      installGithub.dataset.pluginStoreBound = "1";
      installGithub.addEventListener("click", showGithubDialog);
    }
    if (githubForm && githubForm.dataset.pluginStoreBound !== "1") {
      githubForm.dataset.pluginStoreBound = "1";
      githubForm.addEventListener("submit", submitGithubInstall);
    }
    for (const button of [githubClose, githubCancel]) {
      if (button && button.dataset.pluginStoreBound !== "1") {
        button.dataset.pluginStoreBound = "1";
        button.addEventListener("click", closeGithubDialog);
      }
    }
    if (githubDialog && githubDialog.dataset.pluginStoreBound !== "1") {
      githubDialog.dataset.pluginStoreBound = "1";
      githubDialog.addEventListener("click", (event) => {
        if (event.target === githubDialog) closeGithubDialog();
      });
    }
    if (versionsClose && versionsClose.dataset.pluginStoreBound !== "1") {
      versionsClose.dataset.pluginStoreBound = "1";
      versionsClose.addEventListener("click", closeVersionsDialog);
    }
    if (versionsDialog && versionsDialog.dataset.pluginStoreBound !== "1") {
      versionsDialog.dataset.pluginStoreBound = "1";
      versionsDialog.addEventListener("click", (event) => {
        if (event.target === versionsDialog) closeVersionsDialog();
      });
    }

    if (addStore && addStore.dataset.pluginStoreBound !== "1") {
      addStore.dataset.pluginStoreBound = "1";
      addStore.addEventListener("click", showAddStoreDialog);
    }
    if (addForm && addForm.dataset.pluginStoreBound !== "1") {
      addForm.dataset.pluginStoreBound = "1";
      addForm.addEventListener("submit", submitAddStore);
    }
    for (const button of [addClose, addCancel]) {
      if (button && button.dataset.pluginStoreBound !== "1") {
        button.dataset.pluginStoreBound = "1";
        button.addEventListener("click", closeAddStoreDialog);
      }
    }
    if (dialog && dialog.dataset.pluginStoreBound !== "1") {
      dialog.dataset.pluginStoreBound = "1";
      dialog.addEventListener("click", (event) => {
        if (event.target === dialog) closeAddStoreDialog();
      });
    }

    syncRestartButton();
  }

  // ---------- Settings → Plugins: every installed plugin ----------

  function settingsElements() {
    return {
      panel: document.getElementById("plugin-store-installed"),
      message: document.getElementById("plugin-store-installed-message"),
      check: document.getElementById("plugin-store-installed-check"),
      updateAll: document.getElementById("plugin-store-installed-update-all"),
      restart: document.getElementById("plugin-store-installed-restart"),
      list: document.getElementById("plugin-store-installed-list"),
      builtin: document.getElementById("plugin-store-installed-builtin"),
      builtinCount: document.getElementById("plugin-store-installed-builtin-count"),
      github: document.getElementById("plugin-store-installed-github"),
      githubUrl: document.getElementById("plugin-store-installed-github-url"),
      network: document.getElementById("plugin-store-installed-network"),
      networkToggle: document.getElementById("plugin-store-installed-network-toggle"),
      networkStatus: document.getElementById("plugin-store-installed-network-status"),
    };
  }

  function ensureInstalledPanel() {
    if (settingsElements().panel) return true;
    const rows = document.querySelector('.fb-tabpanel[data-tab="plugins"] .fb-srows');
    if (!rows) return false;

    const panel = document.createElement("section");
    panel.id = "plugin-store-installed";
    panel.className = "fb-srow fb-srow-stack plugin-store-installed";
    panel.setAttribute("aria-label", "Installed plugins");
    panel.innerHTML = `
      <div class="plugin-store-installed__head">
        <div class="fb-srow-main">
          <div class="fb-srow-title">Installed plugins</div>
          <div class="fb-srow-desc">Update, switch off or uninstall any plugin, however it was installed.</div>
        </div>
        <div class="plugin-store-installed__tools">
          <button id="plugin-store-installed-restart" class="plugin-store__button plugin-store__button--primary" type="button" hidden>Restart feedBack</button>
          <button id="plugin-store-installed-update-all" class="plugin-store__button plugin-store__button--primary" type="button" hidden>Update all</button>
          <button id="plugin-store-installed-check" class="plugin-store__button" type="button">Check for updates</button>
          <button id="plugin-store-installed-browse" class="plugin-store__button" type="button">Browse the store</button>
        </div>
      </div>
      <div id="plugin-store-installed-message" class="plugin-store__banner" role="status" hidden></div>
      <div id="plugin-store-installed-list"><div class="plugin-store__loading">Loading plugins…</div></div>
      <details class="plugin-store-installed__more">
        <summary>Built into feedBack (<span id="plugin-store-installed-builtin-count">0</span>)</summary>
        <div id="plugin-store-installed-builtin"></div>
      </details>
      <details class="plugin-store-installed__more">
        <summary>Install from GitHub</summary>
        <form id="plugin-store-installed-github" class="plugin-store-installed__github">
          <input id="plugin-store-installed-github-url" type="url" required autocomplete="off"
                 aria-label="GitHub repository link" placeholder="https://github.com/owner/repository" />
          <button class="plugin-store__button" type="submit">Install</button>
        </form>
      </details>
      <div id="plugin-store-installed-network" class="plugin-store-installed__network" hidden>
        <div class="fb-srow-main">
          <div class="fb-srow-title">Let other devices on your network connect</div>
          <div id="plugin-store-installed-network-status" class="fb-srow-desc"></div>
        </div>
        <label class="fb-switch">
          <input id="plugin-store-installed-network-toggle" type="checkbox" aria-label="Let other devices on your network connect" />
          <span class="fb-switch-track"></span>
        </label>
      </div>`;
    rows.prepend(panel);

    // This panel does everything the host's own update box does, and unlike it
    // never updates over the user's own changes.
    const hostBox = document.getElementById("btn-check-updates");
    const hostRow = hostBox && hostBox.closest(".fb-srow");
    if (hostRow) hostRow.style.display = "none";

    const { check, updateAll, restart, github } = settingsElements();
    check.addEventListener("click", () => loadInstalled(true));
    updateAll.addEventListener("click", updateAllInstalled);
    restart.addEventListener("click", restartFeedBack);
    github.addEventListener("submit", installFromSettings);
    document.getElementById("plugin-store-installed-browse").addEventListener("click", () => {
      if (typeof window.showScreen === "function") window.showScreen("plugin-plugin_store");
    });
    setupNetworkSwitch();
    syncRestartButton();
    return true;
  }

  function setInstalledMessage(message, kind = "info") {
    const { message: box } = settingsElements();
    if (!box) return;
    box.hidden = !message;
    box.dataset.kind = kind;
    box.textContent = message || "";
  }

  function plural(count, word) {
    return `${count} ${word}${count === 1 ? "" : "s"}`;
  }

  function installedStatus(row) {
    switch (row.state) {
      case "local_changes": {
        const parts = [];
        if (row.local_commits) parts.push(`${plural(row.local_commits, "commit")} GitHub doesn't have`);
        if (row.changed_count) {
          const more = row.changed_count - row.changed_files.length;
          parts.push(`edited here: ${row.changed_files.join(", ")}${more > 0 ? ` and ${more} more` : ""}`);
        }
        return `Has your own changes (${parts.join("; ")})`;
      }
      case "update":
        return row.new_version && row.new_version !== row.version
          ? `Update available: ${row.version || "?"} → ${row.new_version}`
          : `Update available: ${plural(row.commits_behind || 1, "new commit")}`;
      case "current":
        if (row.origin === "builtin") return "Updated with feedBack";
        return state.installed.checked ? "Up to date" : "Not checked yet";
      default:
        return row.reason || "";
    }
  }

  function installedRow(row) {
    const el = document.createElement("div");
    el.className = "plugin-store-installed__row";
    el.dataset.pluginId = row.id;
    const info = document.createElement("div");
    info.className = "plugin-store-installed__info";
    const title = document.createElement("div");
    title.className = "plugin-store-installed__name";
    const name = document.createElement("strong");
    name.textContent = row.name;
    title.append(name);
    if (row.version) {
      const version = document.createElement("span");
      version.className = "plugin-store-installed__version";
      version.textContent = row.version;
      title.append(version);
    }
    if (row.state === "local_changes") title.append(badge("Yours, don't update", "warning"));
    if (row.excluded) title.append(badge("Updates skipped"));
    if (!row.enabled) title.append(badge("Off"));
    const status = document.createElement("div");
    status.className = `plugin-store-installed__status plugin-store-installed__status--${row.state}`;
    status.textContent = installedStatus(row);
    info.append(title, status);

    const busy = state.busy.has(`installed:${row.id}`) || state.busy.has("installed");
    const actions = document.createElement("div");
    actions.className = "plugin-store-installed__actions";
    if (row.can_undo) {
      actions.append(actionButton(
        "Undo update", "", busy, () => undoInstalled(row),
        `Go back to ${row.undo_version || "the version before the last update"}`
      ));
    }
    if (row.can_update) {
      actions.append(actionButton("Update", "plugin-store__button--primary", busy, () => updateInstalled(row)));
    }
    // Switching the store off would take this very panel with it.
    if (row.can_disable) {
      const label = document.createElement("label");
      label.className = "fb-switch";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = row.enabled;
      box.disabled = busy;
      box.setAttribute("aria-label", `${row.name} on`);
      box.addEventListener("change", () => setInstalledEnabled(row, box.checked));
      const track = document.createElement("span");
      track.className = "fb-switch-track";
      label.append(box, track);
      actions.append(label);
    }

    const menu = document.createElement("details");
    menu.className = "plugin-store-installed__menu";
    const summary = document.createElement("summary");
    summary.textContent = "⋯";
    summary.setAttribute("aria-label", `More for ${row.name}`);
    const items = document.createElement("div");
    const item = (label, handler, className = "") => {
      items.append(actionButton(label, className, busy, () => {
        menu.open = false;
        handler();
      }));
    };
    const running = { ...row, installed: true };
    if (row.has_settings && row.enabled) item("Settings", () => openPluginSettings(running));
    if (row.has_screen && row.enabled) item("Open", () => openPluginScreen(running));
    if (row.repository) {
      item("GitHub page", () => window.open(row.repository, "_blank", "noopener"));
    }
    if (row.origin === "git" || row.origin === "store") {
      item(row.excluded ? "Stop skipping updates" : "Skip updates", () => skipInstalled(row));
    }
    if (row.can_remove) item("Uninstall", () => removeInstalled(row), "plugin-store__button--danger");
    if (items.childElementCount) {
      menu.append(summary, items);
      actions.append(menu);
    }
    el.append(info, actions);
    return el;
  }

  function installedUpdates() {
    return ((state.installed && state.installed.plugins) || []).filter((row) => row.can_update && !row.excluded);
  }

  function renderInstalled() {
    const { list, builtin, builtinCount, check, updateAll } = settingsElements();
    if (!list || !state.installed) return;
    const rows = state.installed.plugins;
    const own = rows.filter((row) => row.origin !== "builtin");
    // Built-in plugins are out of the way unless one of them has an update.
    const core = rows.filter((row) => row.origin === "builtin" && !row.can_update);
    const first = (row) => (row.can_update ? 0 : 1);
    const shown = rows
      .filter((row) => !core.includes(row))
      .sort((a, b) => first(a) - first(b));
    list.replaceChildren(...shown.map(installedRow));
    if (!own.length && !shown.length) {
      const empty = document.createElement("div");
      empty.className = "plugin-store__loading";
      empty.textContent = "No plugins added yet. Browse the store to find some.";
      list.append(empty);
    }
    builtin.replaceChildren(...core.map(installedRow));
    builtinCount.textContent = String(core.length);

    const updates = installedUpdates();
    const busy = state.busy.has("installed");
    check.disabled = busy;
    updateAll.hidden = updates.length === 0;
    updateAll.disabled = busy;
    updateAll.textContent = `Update all (${updates.length})`;
  }

  async function loadInstalled(check = false) {
    const { check: button } = settingsElements();
    if (!button || state.busy.has("installed")) return;
    state.busy.add("installed");
    button.disabled = true;
    if (check) setInstalledMessage("Checking every plugin for updates…");
    try {
      const [data, host] = await Promise.all([
        api(`/installed?check=${check}`),
        fetch("/api/plugins", { cache: "no-store" }).then((r) => (r.ok ? r.json() : [])).catch(() => []),
      ]);
      const enabled = new Map(host.map((plugin) => [plugin.id, plugin.enabled !== false]));
      for (const row of data.plugins) {
        row.enabled = enabled.get(row.id) !== false;
        // feedBack only knows plugins it found at startup, and keeps a few on.
        row.can_disable = enabled.has(row.id) && row.id !== "plugin_store" &&
          row.id !== "capability_inspector" && !row.id.startsWith("app_tour_");
      }
      state.installed = data;
      if (check) {
        const updates = installedUpdates().length;
        const failed = data.plugins.filter((row) => row.state === "error").length;
        setInstalledMessage(
          (updates ? `${plural(updates, "update")} available.` : "Everything is up to date.") +
            (failed ? ` ${plural(failed, "plugin")} couldn't be checked.` : ""),
          failed ? "warning" : "success"
        );
      }
    } catch (error) {
      setInstalledMessage(error.message || String(error), "error");
    } finally {
      state.busy.delete("installed");
      button.disabled = false;
      renderInstalled();
    }
  }

  async function changeInstalled(key, working, task) {
    if (state.busy.has(key) || state.busy.has("installed")) return;
    state.busy.add(key);
    renderInstalled();
    setInstalledMessage(working);
    try {
      const { message, kind = "success", restart = true } = await task();
      if (restart) state.restartRequired = true;
      syncRestartButton();
      setInstalledMessage(restart ? `${message} Restart feedBack to apply it.` : message, kind);
    } catch (error) {
      setInstalledMessage(error.message || String(error), "error");
    } finally {
      state.busy.delete(key);
      await loadInstalled(false);
    }
  }

  const THIRD_PARTY_NOTE =
    "Third-party plugins are not reviewed by feedBack and can run code with its permissions.";

  function updateInstalled(row) {
    if (row.third_party && !window.confirm(`Update ${row.name}?\n\n${THIRD_PARTY_NOTE}`)) return;
    changeInstalled(`installed:${row.id}`, `Updating ${row.name}…`, async () => {
      const result = await api(`/installed/${encodeURIComponent(row.id)}/update`, {
        method: "POST",
        body: JSON.stringify({ acknowledge_third_party: row.third_party }),
      });
      return { message: `${row.name} updated to ${result.version || "the newest version"}.` };
    });
  }

  function updateAllInstalled() {
    const rows = installedUpdates();
    if (!rows.length) return;
    const thirdParty = rows.some((row) => row.third_party);
    if (!window.confirm(
      `Update ${plural(rows.length, "plugin")}?\n\n${rows.map((row) => row.name).join(", ")}\n\n` +
      `Each one can be undone afterwards.${thirdParty ? ` ${THIRD_PARTY_NOTE}` : ""}`
    )) return;
    changeInstalled("installed-all", `Updating ${plural(rows.length, "plugin")}…`, async () => {
      const result = await api("/installed/update-all", {
        method: "POST",
        body: JSON.stringify({ acknowledge_third_party: thirdParty }),
      });
      const failed = result.failed.map((item) => `${item.name}: ${item.error}`).join(" ");
      return {
        message: `Updated ${plural(result.updated.length, "plugin")}.${failed ? ` Not updated: ${failed}` : ""}`,
        kind: failed ? "warning" : "success",
        restart: result.updated.length > 0,
      };
    });
  }

  function undoInstalled(row) {
    changeInstalled(`installed:${row.id}`, `Undoing the ${row.name} update…`, async () => {
      const result = await api(`/installed/${encodeURIComponent(row.id)}/undo`, { method: "POST" });
      return { message: `${row.name} is back to ${result.version || "the version before"}.` };
    });
  }

  function removeInstalled(row) {
    const own = row.state === "local_changes" ? "\n\nIt has your own changes, which are not on GitHub." : "";
    if (!window.confirm(`Uninstall ${row.name}?${own}\n\nThe folder is moved out of the way, not deleted.`)) return;
    changeInstalled(`installed:${row.id}`, `Uninstalling ${row.name}…`, async () => {
      const result = await api(`/installed/${encodeURIComponent(row.id)}`, { method: "DELETE" });
      return { message: `${row.name} uninstalled and moved to ${result.moved_to}.` };
    });
  }

  function skipInstalled(row) {
    changeInstalled(`installed:${row.id}`, "Saving…", async () => {
      await api(`/exclude/${encodeURIComponent(row.id)}`, {
        method: "POST",
        body: JSON.stringify({ excluded: !row.excluded }),
      });
      return {
        message: row.excluded
          ? `${row.name} is part of Update all again.`
          : `Update all will leave ${row.name} alone.`,
        restart: false,
      };
    });
  }

  function setInstalledEnabled(row, enabled) {
    changeInstalled(`installed:${row.id}`, "Saving…", async () => {
      const response = await fetch(`/api/plugins/${encodeURIComponent(row.id)}/enabled`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || `Couldn't switch ${row.name} ${enabled ? "on" : "off"}.`);
      }
      return { message: `${row.name} switched ${enabled ? "on" : "off"}.` };
    });
  }

  function installFromSettings(event) {
    event.preventDefault();
    const { githubUrl } = settingsElements();
    const repository = githubUrl.value.trim();
    if (!repository || !window.confirm(`Install ${repository}?\n\n${THIRD_PARTY_NOTE} Only continue if you trust it.`)) return;
    changeInstalled("installed-github", "Checking and installing…", async () => {
      const result = await api("/direct/install", {
        method: "POST",
        body: JSON.stringify({ repository, acknowledge_third_party: true }),
      });
      githubUrl.value = "";
      return { message: `${result.plugin_id} ${result.version} installed.` };
    });
  }

  // Desktop only: the app can serve this feedBack to the local network.
  function setupNetworkSwitch() {
    const network = window.feedBackDesktop && window.feedBackDesktop.network;
    const { network: box, networkToggle: toggle, networkStatus: status } = settingsElements();
    if (!network || typeof network.getLanAccess !== "function" || typeof network.setLanAccess !== "function") return;
    const show = ({ enabled, urls }) => {
      toggle.checked = enabled;
      status.textContent = !enabled
        ? "Only this computer can connect."
        : urls && urls.length
          ? `Others can open ${urls.join(" or ")}. Your firewall may ask the first time.`
          : "On, but no network address was found. Is this computer connected to a network?";
    };
    network.getLanAccess().then((info) => {
      show(info);
      box.hidden = false;
    }).catch(() => {});
    toggle.addEventListener("change", async () => {
      const wanted = toggle.checked;
      toggle.disabled = true;
      status.textContent = "Restarting the server to apply this…";
      try {
        show(await network.setLanAccess(wanted));
      } catch (error) {
        toggle.checked = !wanted;
        status.textContent = `That didn't work: ${(error && error.message) || error}`;
      } finally {
        toggle.disabled = false;
      }
    });
  }

  document.addEventListener("click", (event) => {
    for (const menu of document.querySelectorAll(".plugin-store-installed__menu[open]")) {
      if (!menu.contains(event.target)) menu.open = false;
    }
  });

  bind();
  ensureSidebarEntry();
  if (ensureInstalledPanel()) loadInstalled(false);
  loadRestartInfo();
  checkSelfUpdate(false);
  loadCatalog(false);

  // feedBack v3 currently rebuilds a hard-coded sidebar. Re-add the Plugin
  // Store shortcut if the shell replaces the nav DOM after plugins load.
  if (!state.sidebarObserver && document.body) {
    state.sidebarObserver = new MutationObserver(() => ensureSidebarEntry());
    state.sidebarObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  if (!state.bound && window.feedBack && typeof window.feedBack.on === "function") {
    state.bound = true;
    window.feedBack.on("screen:changed", (event) => {
      // The host emits { id, from } as the event's detail.
      const detail = event && event.detail;
      const screenId =
        typeof event === "string"
          ? event
          : event && (event.screen || event.screenId || (detail && detail.id) || detail);

      ensureSidebarEntry();
      syncSidebarEntryActive();

      if (screenId === "plugin-plugin_store") {
        bind();
        checkSelfUpdate(false);
        loadCatalog(false);
      } else if (screenId === "settings" && ensureInstalledPanel()) {
        loadInstalled(false);
      }
    });
  }
})();
