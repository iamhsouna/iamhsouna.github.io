const VALID_LENSES = new Set(["all", "systems", "fullstack"]);

const VISA_ALIASES = {
  de: "germany",
  germany: "germany",
  dach: "germany",
  bluecard: "germany",
  nl: "netherlands",
  netherlands: "netherlands",
  ind: "netherlands",
  ca: "canada",
  canada: "canada",
  c16: "canada",
  fr: "france",
  france: "france",
  mt: "malta-italy",
  malta: "malta-italy",
  it: "malta-italy",
  italy: "malta-italy",
  uae: "uae-remote",
  dubai: "uae-remote",
  remote: "uae-remote",
  b2b: "uae-remote",
};

/**
 * Reconciles baseline PR records with live GitHub Pull Request API responses.
 * Auto-hides PRs closed without merge, rolls DRAFT into openCount while
 * preserving the DRAFT row badge, and falls back cleanly on null/errored entries.
 */
export function reconcilePullRequests(baselinePrs, liveByKey = {}) {
  const visiblePrs = [];
  let mergedCount = 0;
  let openCount = 0;

  for (const pr of baselinePrs) {
    const live = liveByKey && Object.prototype.hasOwnProperty.call(liveByKey, pr.key)
      ? liveByKey[pr.key]
      : null;

    let badge = pr.baselineBadge;

    if (live && typeof live === "object") {
      if (live.merged === true) {
        badge = "MERGED";
      } else if (live.state === "closed" && live.merged !== true) {
        continue; // Auto-hide closed unmerged PR
      } else if (live.state === "open") {
        badge = live.draft === true ? "DRAFT" : "OPEN";
      }
    }

    if (badge === "MERGED") {
      mergedCount += 1;
    } else {
      openCount += 1;
    }

    visiblePrs.push({ ...pr, badge });
  }

  return { visiblePrs, mergedCount, openCount };
}

/**
 * Merges live GitHub repo metadata into the baseline flagship list.
 * Omits zero stars (`starLabel = ""`) to keep visual noise low.
 */
export function reconcileRepos(baselineRepos, liveRepoList = []) {
  const byName = new Map();
  if (Array.isArray(liveRepoList)) {
    for (const item of liveRepoList) {
      if (item && typeof item.name === "string") {
        byName.set(item.name.toLowerCase(), item);
      }
    }
  }

  return baselineRepos.map((repo) => {
    const live = byName.get(repo.name.toLowerCase());
    const language =
      live && typeof live.language === "string" && live.language.trim()
        ? live.language.trim()
        : repo.language;
    const stars =
      live && typeof live.stargazers_count === "number" && Number.isFinite(live.stargazers_count)
        ? Math.max(0, Math.floor(live.stargazers_count))
        : repo.stars || 0;
    const pushedDate =
      live && typeof live.pushed_at === "string" && live.pushed_at.length >= 10
        ? live.pushed_at.slice(0, 10)
        : repo.pushedDate;

    return {
      ...repo,
      language,
      stars,
      starLabel: stars > 0 ? `${stars} ★` : "",
      pushedDate,
    };
  });
}

/**
 * Sums all-time Hugging Face model downloads and clamps to the verified baseline
 * so transient partial API payloads never display a regressed number.
 */
export function reconcileHuggingFace(baselineDownloads, liveModels = []) {
  let sum = 0;
  if (Array.isArray(liveModels)) {
    for (const model of liveModels) {
      if (
        model &&
        typeof model.downloadsAllTime === "number" &&
        Number.isFinite(model.downloadsAllTime) &&
        model.downloadsAllTime > 0
      ) {
        sum += Math.floor(model.downloadsAllTime);
      }
    }
  }

  const totalDownloads = Math.max(sum, baselineDownloads);
  return {
    totalDownloads,
    formatted: `${totalDownloads.toLocaleString("en-US")}+`,
  };
}

/**
 * Normalizes Audience Lens (`all` | `systems` | `fullstack`), computes section
 * priority order, stably orders flagship repos with matching items first, and
 * highlights the matching primary CV.
 */
export function filterAndOrderForLens(rawLens, ossRepos, commercialApps) {
  const normalized =
    typeof rawLens === "string" ? rawLens.trim().toLowerCase() : "all";
  const lens = VALID_LENSES.has(normalized) ? normalized : "all";

  if (lens === "all") {
    return {
      lens: "all",
      sectionOrder: ["oss", "commercial"],
      ossRepos: ossRepos.map((r) => ({ ...r, emphasized: true })),
      commercialApps: commercialApps.map((a) => ({ ...a, emphasized: true })),
      highlightedCvId: null,
    };
  }

  const rankByLens = (items) => {
    const matched = [];
    const rest = [];
    for (const item of items) {
      const hasMatch = Array.isArray(item.lenses) && item.lenses.includes(lens);
      if (hasMatch) {
        matched.push({ ...item, emphasized: true });
      } else {
        rest.push({ ...item, emphasized: false });
      }
    }
    return [...matched, ...rest];
  };

  return {
    lens,
    sectionOrder: lens === "fullstack" ? ["commercial", "oss"] : ["oss", "commercial"],
    ossRepos: rankByLens(ossRepos),
    commercialApps: rankByLens(commercialApps),
    highlightedCvId: lens === "fullstack" ? "fullstack" : "ai-linux",
  };
}

/**
 * Filters Cmd+K commands and recognizes parameterized `visa <country>` and
 * `lens <mode>` invocations, returning a safe recovery hint when nothing matches.
 */
export function parseCommandQuery(rawQuery, commands) {
  const q = typeof rawQuery === "string" ? rawQuery.trim().toLowerCase() : "";
  if (!q) {
    return { matches: commands, directAction: null, hint: "" };
  }

  const parts = q.split(/\s+/);
  if (parts[0] === "visa" && parts[1]) {
    const countryKey = parts.slice(1).join("");
    const trackId = VISA_ALIASES[parts[1]] || VISA_ALIASES[countryKey];
    if (trackId) {
      const directAction = { type: "visa", value: trackId };
      const synthetic = {
        id: `visa-${trackId}`,
        name: `visa ${parts[1]}`,
        label: `Open International Mobility → ${trackId.toUpperCase()}`,
        hint: "Section 06",
        action: directAction,
      };
      return { matches: [synthetic], directAction, hint: "" };
    }
  }

  if (parts[0] === "lens" && parts[1] && VALID_LENSES.has(parts[1])) {
    const directAction = { type: "lens", value: parts[1] };
    const matched = commands.filter(
      (c) => c.action?.type === "lens" && c.action?.value === parts[1]
    );
    return { matches: matched, directAction, hint: "" };
  }

  const matches = commands.filter((cmd) => {
    const haystack = [
      cmd.name,
      cmd.label,
      ...(Array.isArray(cmd.keywords) ? cmd.keywords : []),
    ]
      .join(" ")
      .toLowerCase();
    return parts.every((token) => haystack.includes(token));
  });

  return {
    matches,
    directAction: matches.length === 1 ? matches[0].action : null,
    hint:
      matches.length === 0
        ? 'No matching command. Try "help", "prs", "repos", "visa de", "lens systems", or "email".'
        : "",
  };
}

/**
 * Safely reads a TTL-bounded JSON cache entry from Web Storage.
 */
export function readFreshCache(storage, key, nowMs, ttlMs) {
  if (!storage || typeof storage.getItem !== "function") return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.ts !== "number" ||
      nowMs - parsed.ts > ttlMs ||
      nowMs < parsed.ts
    ) {
      return null;
    }
    return parsed.data ?? null;
  } catch {
    return null;
  }
}

/**
 * Safely persists a timestamped JSON cache entry into Web Storage.
 */
export function writeCache(storage, key, data, nowMs) {
  if (!storage || typeof storage.setItem !== "function") return false;
  try {
    storage.setItem(key, JSON.stringify({ ts: nowMs, data }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Merges incoming partial or full live API responses with any prior cached
 * payload so transient per-source failures never clobber valid data or claim
 * a full live sync dishonestly.
 */
export function mergeLivePayloads(prevPayload, incoming, baselinePublicRepos, nowMs) {
  const prev = prevPayload && typeof prevPayload === "object" ? prevPayload : {};
  const hasUser = Boolean(incoming.user && typeof incoming.user.public_repos === "number");
  const hasRepos = Array.isArray(incoming.repos) && incoming.repos.length > 0;
  const hasHf = Array.isArray(incoming.hfModels) && incoming.hfModels.length > 0;

  const incomingPrs = incoming.prs && typeof incoming.prs === "object" ? incoming.prs : {};
  const prKeys = Object.keys(incomingPrs);
  const allPrsOk = prKeys.length > 0 && prKeys.every((k) => incomingPrs[k] !== null);

  const mergedPrs = { ...(prev.prs && typeof prev.prs === "object" ? prev.prs : {}) };
  for (const k of prKeys) {
    if (incomingPrs[k] !== null) {
      mergedPrs[k] = incomingPrs[k];
    } else if (!(k in mergedPrs)) {
      mergedPrs[k] = null;
    }
  }

  const allOk = hasUser && hasRepos && hasHf && allPrsOk;

  const payload = {
    syncedAt: nowMs,
    syncQuality: allOk ? "live" : "partial",
    publicRepos: hasUser
      ? incoming.user.public_repos
      : typeof prev.publicRepos === "number"
        ? prev.publicRepos
        : baselinePublicRepos,
    repos: hasRepos ? incoming.repos : Array.isArray(prev.repos) ? prev.repos : [],
    hfModels: hasHf ? incoming.hfModels : Array.isArray(prev.hfModels) ? prev.hfModels : [],
    prs: mergedPrs,
  };

  return { payload, syncQuality: payload.syncQuality };
}

/**
 * Formats HH:MM in Africa/Tunis (UTC+1 year-round, zero DST ambiguity).
 */
export function formatTunisClock(date = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Tunis",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
  } catch {
    const utcPlus1 = new Date(date.getTime() + 60 * 60 * 1000);
    const hh = String(utcPlus1.getUTCHours()).padStart(2, "0");
    const mm = String(utcPlus1.getUTCMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }
}

/**
 * Returns true if keyboard events should not trigger global shortcuts like `/`.
 */
export function isEditableTarget(el) {
  if (!el || typeof el !== "object") return false;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(el.isContentEditable);
}
