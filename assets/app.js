import { SITE_DATA, CACHE_KEY, CACHE_TTL_MS } from "./data.js";
import {
  reconcilePullRequests,
  reconcileRepos,
  reconcileHuggingFace,
  filterAndOrderForLens,
  parseCommandQuery,
  readFreshCache,
  writeCache,
  mergeLivePayloads,
  formatTunisClock,
  isEditableTarget,
} from "./logic.js";

const THEME_KEY = "zinoubi_theme";

let toastTimer = null;
let activeTrackId = "germany";
let lastFocusedBeforeCmdk = null;
let cmdkMatches = [];
let cmdkActiveIndex = 0;

function showToast(message) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("is-visible");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove("is-visible");
  }, 2600);
}

async function copyText(text, successMsg) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
      return true;
    }
  } catch {
    // Fall through to legacy selection copy
  }

  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    showToast(ok ? successMsg : `Copy manually: ${text}`);
    return ok;
  } catch {
    showToast(`Copy manually: ${text}`);
    return false;
  }
}

/* --------------------------------------------------------------------------
   1. Live Africa/Tunis (UTC+1) Clock
   -------------------------------------------------------------------------- */
function initClock() {
  const el = document.getElementById("clock-tunis");
  if (!el) return;
  const update = () => {
    el.textContent = formatTunisClock(new Date());
  };
  update();
  setInterval(update, 30_000);
}

/* --------------------------------------------------------------------------
   2. Theme Switcher (Light Swiss Paper default <-> Obsidian Dark)
   -------------------------------------------------------------------------- */
function syncThemeButton() {
  const isDark = document.documentElement.dataset.theme === "dark";
  const btn = document.getElementById("theme-toggle");
  const moon = document.getElementById("theme-icon-moon");
  const sun = document.getElementById("theme-icon-sun");
  if (btn) {
    btn.setAttribute("aria-pressed", String(isDark));
    btn.setAttribute(
      "aria-label",
      isDark ? "Switch to Swiss Paper light theme" : "Switch to Obsidian dark theme"
    );
  }
  if (moon) moon.toggleAttribute("hidden", isDark);
  if (sun) sun.toggleAttribute("hidden", !isDark);
}

function toggleTheme() {
  const isDark = document.documentElement.dataset.theme === "dark";
  const next = isDark ? "light" : "dark";
  if (next === "dark") {
    document.documentElement.dataset.theme = "dark";
  } else {
    delete document.documentElement.dataset.theme;
  }
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // Ignore restricted storage
  }
  syncThemeButton();
  showToast(next === "dark" ? "Obsidian dark theme enabled" : "Swiss Paper light theme enabled");
}

function initTheme() {
  syncThemeButton();
  const btn = document.getElementById("theme-toggle");
  if (btn) btn.addEventListener("click", toggleTheme);
}

/* --------------------------------------------------------------------------
   3. Audience Lens Switcher + ?lens= URL Sync
   -------------------------------------------------------------------------- */
function applyLens(rawLens, { updateUrl = true, announce = false } = {}) {
  const result = filterAndOrderForLens(
    rawLens,
    SITE_DATA.flagshipRepos,
    SITE_DATA.commercialPlatforms
  );

  document.documentElement.dataset.lens = result.lens;

  document.querySelectorAll("[data-lens-btn]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.lensBtn === result.lens));
  });

  // Reorder Sections 03 / 04 in DOM so WCAG focus order matches visual order
  const workStack = document.querySelector(".work-stack");
  const ossSec = document.getElementById("systems");
  const commSec = document.getElementById("platforms");
  if (workStack && ossSec && commSec) {
    const ordered = result.sectionOrder[0] === "commercial" ? [commSec, ossSec] : [ossSec, commSec];
    ordered.forEach((sec, idx) => {
      workStack.appendChild(sec);
      const numEl = sec.querySelector(".sec-num");
      if (numEl) numEl.textContent = idx === 0 ? "03" : "04";
    });
  }

  // Reorder and emphasize flagship OSS cards
  const ossGrid = document.getElementById("oss-grid");
  if (ossGrid) {
    const cardsByName = new Map();
    ossGrid.querySelectorAll("[data-repo]").forEach((card) => {
      cardsByName.set(card.dataset.repo, card);
    });
    for (const item of result.ossRepos) {
      const card = cardsByName.get(item.name);
      if (!card) continue;
      card.classList.toggle("is-priority", result.lens !== "all" && item.emphasized);
      card.classList.toggle("is-dimmed", result.lens !== "all" && !item.emphasized);
      ossGrid.appendChild(card);
    }
  }

  // Emphasize matching commercial cards
  const commGrid = document.getElementById("commercial-grid");
  if (commGrid) {
    commGrid.querySelectorAll(".project-card").forEach((card) => {
      const lenses = (card.dataset.lenses || "").split(",").map((s) => s.trim());
      const match = lenses.includes(result.lens);
      card.classList.toggle("is-priority", result.lens !== "all" && match);
      card.classList.toggle("is-dimmed", result.lens !== "all" && !match);
    });
  }

  // Emphasize matching capability cells
  document.querySelectorAll(".cap-cell[data-cap-lens]").forEach((cell) => {
    const capLens = cell.dataset.capLens;
    const match = result.lens !== "all" && (capLens === result.lens || capLens === "both");
    cell.classList.toggle("is-priority", match);
  });

  // Highlight recommended CV
  document.querySelectorAll(".cv-card[data-cv-id]").forEach((card) => {
    card.classList.toggle(
      "is-recommended",
      Boolean(result.highlightedCvId && card.dataset.cvId === result.highlightedCvId)
    );
  });

  if (updateUrl) {
    try {
      const url = new URL(window.location.href);
      if (result.lens === "all") {
        url.searchParams.delete("lens");
      } else {
        url.searchParams.set("lens", result.lens);
      }
      window.history.replaceState(null, "", url.toString());
    } catch {
      // Ignore history API restrictions
    }
  }

  if (announce) {
    const labels = {
      all: "Viewing All Work",
      systems: "Systems & AI Infrastructure lens active",
      fullstack: "Full-Stack Engineering lens active (Commercial Platforms prioritized)",
    };
    showToast(labels[result.lens]);
  }
}

function initLens() {
  const params = new URLSearchParams(window.location.search);
  const initial = params.get("lens") || "all";
  applyLens(initial, { updateUrl: false, announce: false });

  document.querySelectorAll("[data-lens-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyLens(btn.dataset.lensBtn, { updateUrl: true, announce: true });
    });
  });
}

/* --------------------------------------------------------------------------
   4. Inline Architecture Spec Drawers
   -------------------------------------------------------------------------- */
function initSpecDrawers() {
  document.querySelectorAll(".spec-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const panelId = btn.getAttribute("aria-controls");
      const panel = panelId ? document.getElementById(panelId) : null;
      if (!panel) return;
      const nextOpen = btn.getAttribute("aria-expanded") !== "true";
      btn.setAttribute("aria-expanded", String(nextOpen));
      panel.hidden = !nextOpen;
    });
  });
}

/* --------------------------------------------------------------------------
   5. Interactive International Mobility Explorer
   -------------------------------------------------------------------------- */
function selectMobilityTrack(trackId) {
  const track = SITE_DATA.mobilityTracks.find((t) => t.id === trackId);
  if (!track) return;
  activeTrackId = track.id;

  document.querySelectorAll(".mobility-tab[data-track]").forEach((tab) => {
    const active = tab.dataset.track === track.id;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });

  const panel = document.getElementById("mobility-panel");
  if (panel) panel.setAttribute("aria-labelledby", `tab-${track.id}`);

  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  setText("mob-country", track.label);
  setText("mob-pathway", track.pathway);
  setText("mob-degree", track.degree);
  setText("mob-advantage", track.advantage);

  const timelineWrap = document.getElementById("mob-timeline-wrap");
  if (timelineWrap) {
    timelineWrap.hidden = !track.timeline;
    setText("mob-timeline", track.timeline || "");
  }

  const feeWrap = document.getElementById("mob-fee-wrap");
  if (feeWrap) {
    feeWrap.hidden = !track.fee;
    setText("mob-fee", track.fee || "");
  }
}

function initMobility() {
  const tabs = Array.from(document.querySelectorAll(".mobility-tab[data-track]"));
  tabs.forEach((tab, idx) => {
    tab.addEventListener("click", () => selectMobilityTrack(tab.dataset.track));
    tab.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const dir = e.key === "ArrowRight" ? 1 : -1;
        const next = tabs[(idx + dir + tabs.length) % tabs.length];
        selectMobilityTrack(next.dataset.track);
        next.focus();
      }
    });
  });

  const copyBtn = document.getElementById("copy-hr-summary");
  if (copyBtn) {
    copyBtn.addEventListener("click", () => {
      const track = SITE_DATA.mobilityTracks.find((t) => t.id === activeTrackId);
      if (track) {
        copyText(track.hrSummary, `Copied ${track.label} HR relocation summary`);
      }
    });
  }

  selectMobilityTrack("germany");
}

/* --------------------------------------------------------------------------
   6. Copy Email Buttons
   -------------------------------------------------------------------------- */
function initCopyEmail() {
  document.querySelectorAll("[data-copy-email]").forEach((btn) => {
    btn.addEventListener("click", () => {
      copyText(SITE_DATA.profile.email, `Copied ${SITE_DATA.profile.email}`);
    });
  });
}

/* --------------------------------------------------------------------------
   7. Live GitHub & Hugging Face Telemetry Hydration (15-min Cache + Fallback)
   -------------------------------------------------------------------------- */
function applyLivePayload(payload, syncLabel) {
  if (!payload || typeof payload !== "object") return;

  // 1. Public repos count
  if (typeof payload.publicRepos === "number" && payload.publicRepos > 0) {
    const el = document.getElementById("ledger-repos");
    if (el) el.textContent = `${payload.publicRepos} public`;
  }

  // 2. Pull requests reconciliation
  const prRes = reconcilePullRequests(SITE_DATA.pullRequests, payload.prs || {});
  const visibleMap = new Map(prRes.visiblePrs.map((p) => [p.key, p]));

  document.querySelectorAll(".pr-row[data-pr-key]").forEach((row) => {
    const key = row.dataset.prKey;
    const item = visibleMap.get(key);
    if (!item) {
      row.hidden = true;
      return;
    }
    row.hidden = false;
    const badgeEl = row.querySelector(".pr-badge");
    if (badgeEl) {
      badgeEl.textContent = item.badge;
      badgeEl.dataset.state = item.badge;
    }
  });

  const ledgerOss = document.getElementById("ledger-oss");
  if (ledgerOss) {
    ledgerOss.textContent = `${prRes.mergedCount} Merged · ${prRes.openCount} Open`;
  }

  // 3. Flagship repo metadata
  if (Array.isArray(payload.repos)) {
    const reconciledRepos = reconcileRepos(SITE_DATA.flagshipRepos, payload.repos);
    for (const repo of reconciledRepos) {
      const card = document.querySelector(`.project-card[data-repo="${repo.name}"]`);
      if (!card) continue;
      const langEl = card.querySelector('[data-field="lang"]');
      const starsEl = card.querySelector('[data-field="stars"]');
      const pushedEl = card.querySelector('[data-field="pushed"]');
      if (langEl) langEl.textContent = repo.language;
      if (starsEl) starsEl.textContent = repo.starLabel;
      if (pushedEl) pushedEl.textContent = repo.pushedDate;
    }
  }

  // 4. Hugging Face all-time downloads
  const hfRes = reconcileHuggingFace(
    SITE_DATA.baselineMetrics.hfDownloadsAllTime,
    payload.hfModels || []
  );
  const ledgerHf = document.getElementById("ledger-hf");
  if (ledgerHf) ledgerHf.textContent = `${hfRes.formatted} GGUF dl`;
  const hfComp = document.getElementById("hf-companion-desc");
  if (hfComp) {
    hfComp.textContent = `Quantized GGUF model releases with VRAM budgeting & local serving notes — ${hfRes.formatted} all-time downloads.`;
  }

  // 5. Sync status footer
  const syncEl = document.getElementById("ledger-sync");
  if (syncEl && syncLabel) syncEl.textContent = syncLabel;
}

async function fetchJsonSafe(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function initLiveSync() {
  const now = Date.now();
  let storage = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }

  const cached = readFreshCache(storage, CACHE_KEY, now, CACHE_TTL_MS);
  if (cached) {
    const prefix = cached.syncQuality === "partial" ? "Partial sync" : "Live synced";
    applyLivePayload(cached, `${prefix} · ${formatTunisClock(new Date(cached.syncedAt || now))}`);
    return;
  }

  // Read any stale previous snapshot so transient single-source failures do not clobber valid data
  let stalePrev = null;
  if (storage && typeof storage.getItem === "function") {
    try {
      const raw = storage.getItem(CACHE_KEY);
      if (raw) stalePrev = JSON.parse(raw)?.data ?? null;
    } catch {
      stalePrev = null;
    }
  }

  const prUrls = SITE_DATA.pullRequests.map((pr) => ({
    key: pr.key,
    url: `https://api.github.com/repos/${pr.repo}/pulls/${pr.number}`,
  }));

  const [userRes, reposRes, hfRes, ...prResults] = await Promise.allSettled([
    fetchJsonSafe("https://api.github.com/users/iamhsouna"),
    fetchJsonSafe("https://api.github.com/users/iamhsouna/repos?per_page=100&sort=pushed"),
    fetchJsonSafe("https://huggingface.co/api/models?author=iamhsouna&expand[]=downloadsAllTime"),
    ...prUrls.map((item) => fetchJsonSafe(item.url)),
  ]);

  const user = userRes.status === "fulfilled" ? userRes.value : null;
  const repos = reposRes.status === "fulfilled" ? reposRes.value : null;
  const hfModels = hfRes.status === "fulfilled" ? hfRes.value : null;

  const prs = {};
  let anyLiveHit = Boolean(user || repos || hfModels);
  prUrls.forEach((item, i) => {
    const val = prResults[i]?.status === "fulfilled" ? prResults[i].value : null;
    if (val && typeof val === "object") {
      prs[item.key] = {
        state: val.state,
        merged: Boolean(val.merged),
        draft: Boolean(val.draft),
      };
      anyLiveHit = true;
    } else {
      prs[item.key] = null;
    }
  });

  if (!anyLiveHit) return;

  const { payload, syncQuality } = mergeLivePayloads(
    stalePrev,
    { user, repos, hfModels, prs },
    SITE_DATA.baselineMetrics.publicRepos,
    now
  );

  writeCache(storage, CACHE_KEY, payload, now);
  const labelPrefix = syncQuality === "live" ? "Live synced" : "Partial sync";
  applyLivePayload(payload, `${labelPrefix} · ${formatTunisClock(new Date(now))}`);
}

/* --------------------------------------------------------------------------
   8. ⌘K / / Swiss Command Launcher
   -------------------------------------------------------------------------- */
function renderCmdkPreview(mode) {
  const preview = document.getElementById("cmdk-preview");
  if (!preview) return;
  preview.replaceChildren();

  if (!mode) {
    preview.hidden = true;
    return;
  }

  const lines =
    mode === "whoami"
      ? [
          ["Hsouna Zinoubi (@iamhsouna)", " — Senior Full-Stack & Linux / AI Systems Architect (since 2008)."],
          ["Stack:", " Rust · Go · TypeScript (Next.js/NestJS) · Python · PHP · Proxmox · Docker · CUDA · llama.cpp."],
          ["Proof:", " NVIDIA AICR (merged PR), Graphistry (2 merged PRs), etcd, Zellij, NATS Server, Atuin; 18,776+ HF GGUF downloads."],
          ["Availability:", " Immediate relocation (EU / Canada C16 / UAE) or Remote B2B (UTC+1 / CET)."],
        ]
      : [
          ["Shortcuts:", " Cmd+K / Ctrl+K or / opens launcher · ↑↓ move · Enter run · Esc close."],
          ["Smart commands:", " visa de · visa nl · visa ca · visa fr · lens systems · lens fullstack · lens all."],
          ["Direct actions:", " email (copy address) · theme (Light/Dark) · prs · repos · apps · stack · cv."],
        ];

  for (const [lead, body] of lines) {
    const row = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = lead;
    row.appendChild(strong);
    row.appendChild(document.createTextNode(body));
    preview.appendChild(row);
  }
  preview.hidden = false;
}

function closeCmdk({ restoreFocus = true } = {}) {
  const backdrop = document.getElementById("cmdk-backdrop");
  if (!backdrop || backdrop.hidden) return;
  backdrop.hidden = true;
  renderCmdkPreview(null);
  const opener = lastFocusedBeforeCmdk;
  lastFocusedBeforeCmdk = null;
  if (restoreFocus && opener && typeof opener.focus === "function") {
    // Defer focus restore past the current Enter keyup/click cycle so #cmdk-open is never re-triggered
    requestAnimationFrame(() => {
      opener.focus({ preventScroll: true });
    });
  }
}

function executeCmdkAction(action) {
  if (!action) return;

  if (action.type === "preview") {
    renderCmdkPreview(action.value);
    return;
  }

  const isNavAction = action.type === "visa" || action.type === "scroll";
  closeCmdk({ restoreFocus: !isNavAction });

  if (action.type === "copy-email") {
    copyText(SITE_DATA.profile.email, `Copied ${SITE_DATA.profile.email}`);
    return;
  }

  if (action.type === "theme") {
    toggleTheme();
    return;
  }

  if (action.type === "lens") {
    applyLens(action.value, { updateUrl: true, announce: true });
    return;
  }

  if (action.type === "visa") {
    selectMobilityTrack(action.value);
    const sec = document.getElementById("mobility");
    if (sec) sec.scrollIntoView({ behavior: "smooth" });
    const tab = document.getElementById(`tab-${action.value}`);
    if (tab) {
      requestAnimationFrame(() => tab.focus({ preventScroll: true }));
    }
    showToast(`Mobility: ${action.value.toUpperCase()}`);
    return;
  }

  if (action.type === "scroll" && action.target) {
    const el = document.querySelector(action.target);
    if (el) {
      el.scrollIntoView({ behavior: "smooth" });
      if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
      requestAnimationFrame(() => el.focus({ preventScroll: true }));
    }
  }
}

function renderCmdkList(query = "") {
  const list = document.getElementById("cmdk-list");
  const input = document.getElementById("cmdk-input");
  const statusEl = document.getElementById("cmdk-status");
  if (!list) return;
  const { matches, hint } = parseCommandQuery(query, SITE_DATA.commands);
  cmdkMatches = matches;
  cmdkActiveIndex = 0;

  list.replaceChildren();

  if (matches.length === 0) {
    if (input) {
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    }
    if (statusEl) {
      statusEl.textContent = hint;
      statusEl.hidden = false;
    }
    return;
  }

  if (statusEl) {
    statusEl.textContent = "";
    statusEl.hidden = true;
  }

  matches.forEach((cmd, idx) => {
    const li = document.createElement("li");
    li.className = "cmdk-option";
    li.setAttribute("role", "option");
    li.id = `cmdk-opt-${idx}`;
    li.setAttribute("aria-selected", String(idx === cmdkActiveIndex));

    const main = document.createElement("span");
    main.className = "cmdk-opt-main";

    const name = document.createElement("span");
    name.className = "cmdk-opt-name";
    name.textContent = cmd.name;

    const label = document.createElement("span");
    label.className = "cmdk-opt-label";
    label.textContent = cmd.label;

    const hintSpan = document.createElement("span");
    hintSpan.className = "cmdk-opt-hint";
    hintSpan.textContent = cmd.hint || "";

    main.appendChild(name);
    main.appendChild(label);
    li.appendChild(main);
    li.appendChild(hintSpan);

    li.addEventListener("mouseenter", () => setCmdkActive(idx));
    li.addEventListener("click", () => executeCmdkAction(cmd.action));
    list.appendChild(li);
  });

  if (input) {
    input.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-activedescendant", "cmdk-opt-0");
  }
}

function setCmdkActive(idx) {
  if (!cmdkMatches.length) return;
  cmdkActiveIndex = (idx + cmdkMatches.length) % cmdkMatches.length;
  const list = document.getElementById("cmdk-list");
  const input = document.getElementById("cmdk-input");
  if (!list) return;
  const items = list.querySelectorAll(".cmdk-option");
  items.forEach((el, i) => {
    const selected = i === cmdkActiveIndex;
    el.setAttribute("aria-selected", String(selected));
    if (selected) el.scrollIntoView({ block: "nearest" });
  });
  if (input) {
    input.setAttribute("aria-activedescendant", `cmdk-opt-${cmdkActiveIndex}`);
  }
}

function openCmdk() {
  const backdrop = document.getElementById("cmdk-backdrop");
  const input = document.getElementById("cmdk-input");
  if (!backdrop || !input) return;
  lastFocusedBeforeCmdk = document.activeElement;
  backdrop.hidden = false;
  input.value = "";
  renderCmdkPreview(null);
  renderCmdkList("");
  input.focus();
}

function initCmdk() {
  const openBtn = document.getElementById("cmdk-open");
  const closeBtn = document.getElementById("cmdk-close");
  const backdrop = document.getElementById("cmdk-backdrop");
  const input = document.getElementById("cmdk-input");

  if (openBtn) openBtn.addEventListener("click", openCmdk);
  if (closeBtn) closeBtn.addEventListener("click", closeCmdk);

  if (backdrop) {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeCmdk();
    });
  }

  if (input) {
    input.addEventListener("input", () => {
      renderCmdkPreview(null);
      renderCmdkList(input.value);
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setCmdkActive(cmdkActiveIndex + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setCmdkActive(cmdkActiveIndex - 1);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        const chosen = cmdkMatches[cmdkActiveIndex];
        if (chosen) executeCmdkAction(chosen.action);
      }
    });
  }

  document.addEventListener("keydown", (e) => {
    const isOpen = backdrop && !backdrop.hidden;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (isOpen) closeCmdk();
      else openCmdk();
      return;
    }

    if (e.key === "/" && !isOpen && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditableTarget(e.target)) {
      e.preventDefault();
      openCmdk();
      return;
    }

    if (e.key === "Escape" && isOpen) {
      e.preventDefault();
      closeCmdk();
      return;
    }

    // Strict focus trap inside Cmd+K dialog
    if (e.key === "Tab" && isOpen && backdrop) {
      const dialog = backdrop.querySelector(".cmdk-dialog") || backdrop;
      const focusables = Array.from(
        dialog.querySelectorAll('input, button:not([disabled])')
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!dialog.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */
function boot() {
  initClock();
  initTheme();
  initLens();
  initSpecDrawers();
  initMobility();
  initCopyEmail();
  initCmdk();
  initLiveSync();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
