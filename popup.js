const DEFAULT_MAPPINGS = {
  rewind: { status: 0xB0, data1: 43, data2: 127 },
  play: { status: 0xB0, data1: 41, data2: 127 },
  pause: { status: 0xB0, data1: 42, data2: 127 },
  forward: { status: 0xB0, data1: 44, data2: 127 },
  loop: { status: 0xB0, data1: 45, data2: 127 },
  "hold-play": { status: 0xB0, data1: 46, data2: 127 },
  "metro-toggle": { status: 0xB0, data1: 47, data2: 127 },
  "metro-tap": { status: 0xB0, data1: 48, data2: 127 }
};

let currentMappings = JSON.parse(JSON.stringify(DEFAULT_MAPPINGS));
let learningAction = null;
let midiBtnMode = "request"; // "request" | "reload"
let selectedChannel = "any"; // "any" or "1".."16"
let deviceProfiles = {}; // { [deviceName]: { channel: "any"|"1".."16", mappings: {...} } }
let selectedDeviceName = "";

let savedLoops = [];
let activeLoopState = { state: "off", a: null, b: null };
let currentPageKey = "";
let loopFilter = "page"; // "page" | "all"
let loopSearchQuery = "";

const tabControlsBtn = document.getElementById("tab-controls");
const tabLoopsBtn = document.getElementById("tab-loops");
const tabMidiBtn = document.getElementById("tab-midi");
const viewControls = document.getElementById("view-controls");
const viewLoops = document.getElementById("view-loops");
const viewMidi = document.getElementById("view-midi");
const loopCountEl = document.getElementById("loop-count");
const playPauseBtn = document.getElementById("play-pause");

const loopBtn = document.getElementById("loop");
const loopStatusEl = document.getElementById("loop-status");
const loopEditorEl = document.getElementById("loop-editor");
const loopAInput = document.getElementById("loop-a-input");
const loopBInput = document.getElementById("loop-b-input");
const saveLoopBtn = document.getElementById("save-loop-btn");
const saveLoopBtn2 = document.getElementById("save-loop-btn-2");
const loopsListEl = document.getElementById("loops-list");
const filterPageBtn = document.getElementById("filter-page");
const filterAllBtn = document.getElementById("filter-all");
const loopSearchInput = document.getElementById("loop-search-input");

const metroToggleBtn = document.getElementById("metro-toggle-btn");
const metroToggleLabel = metroToggleBtn.querySelector("span");
const metroBpmInput = document.getElementById("metro-bpm");
const metroTapBtn = document.getElementById("metro-tap-btn");
const metroVolInput = document.getElementById("metro-vol");
const metroPolyAInput = document.getElementById("metro-poly-a");
const metroPolyBInput = document.getElementById("metro-poly-b");

const midiSelect = document.getElementById("midi-select");
const midiChannelSelect = document.getElementById("midi-channel-select");
const requestMidiBtn = document.getElementById("request-midi-btn");
const requestMidiBtnText = requestMidiBtn.querySelector("span");
const skipSecondsInput = document.getElementById("skip-seconds");
const logMidiToggle = document.getElementById("log-midi-toggle");

function normalizePageUrl(rawUrl) {
  if (!rawUrl) return "";
  try {
    const u = new URL(rawUrl);
    u.hash = "";
    u.searchParams.delete("t");
    u.searchParams.delete("time_continue");
    u.searchParams.delete("start");
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function createSvgIcon(paths, attrs = { viewBox: "0 0 16 16", fill: "currentColor" }) {
  const svg = document.createElementNS("http://w3.org", "svg");
  Object.entries(attrs).forEach(([k, v]) => svg.setAttribute(k, v));
  paths.forEach(([tag, tagAttrs]) => {
    const el = document.createElementNS("http://w3.org", tag);
    Object.entries(tagAttrs).forEach(([k, v]) => el.setAttribute(k, v));
    svg.appendChild(el);
  });
  return svg;
}

function formatTime(sec, includeMillis = false) {
  if (typeof sec !== "number" || Number.isNaN(sec)) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, "0");
  if (!includeMillis) return `${m}:${s}`;
  const ms = Math.floor((sec % 1) * 100).toString().padStart(2, "0");
  return `${m}:${s}.${ms}`;
}

function formatEditableTime(sec) {
  if (typeof sec !== "number" || Number.isNaN(sec)) return "0:00.000";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, "0");
  const ms = Math.round((sec % 1) * 1000).toString().padStart(3, "0");
  return `${m}:${s}.${ms}`;
}

function parseTimecodeInput(raw) {
  const str = String(raw || "").trim();
  if (!str) return null;

  if (!str.includes(":")) {
    const num = Number(str);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }

  const parts = str.split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;

  if (parts.length === 2) {
    return parts.at(0) * 60 + parts.at(1);
  } else if (parts.length === 3) {
    return parts.at(0) * 3600 + parts.at(1) * 60 + parts.at(2);
  }
  return null;
}

async function switchTab(target, persist = true) {
  const validTarget = target === "loops" || target === "midi" ? target : "controls";

  tabControlsBtn.classList.toggle("active", validTarget === "controls");
  tabLoopsBtn.classList.toggle("active", validTarget === "loops");
  tabMidiBtn.classList.toggle("active", validTarget === "midi");

  viewControls.style.display = validTarget === "controls" ? "block" : "none";
  viewLoops.style.display = validTarget === "loops" ? "block" : "none";
  viewMidi.style.display = validTarget === "midi" ? "block" : "none";

  if (validTarget === "loops") {
    renderLoopsList();
  }

  if (persist) {
    await browser.storage.local.set({ activePopupTab: validTarget });
  }
}

tabControlsBtn.addEventListener("click", () => switchTab("controls"));
tabLoopsBtn.addEventListener("click", () => switchTab("loops"));
tabMidiBtn.addEventListener("click", () => switchTab("midi"));

async function refreshLoopStatus() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;

  try {
    const [res] = await browser.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        let loop = { state: "off", a: null, b: null };
        try {
          const raw = document.documentElement.dataset.mediaMidiLoop;
          if (raw) loop = JSON.parse(raw);
        } catch { }

        const isPlaying = Array.from(document.querySelectorAll("video, audio")).some(
          (m) => !m.paused && !m.ended
        );

        return { loop, isPlaying };
      }
    });

    activeLoopState = res?.result?.loop || { state: "off", a: null, b: null };
    playPauseBtn.classList.toggle("is-playing", Boolean(res?.result?.isPlaying));

    loopBtn.classList.remove("loop-a", "loop-active");
    const canSave = activeLoopState.state === "looping" && activeLoopState.a !== null && activeLoopState.b !== null;
    saveLoopBtn.disabled = !canSave;
    saveLoopBtn2.disabled = !canSave;

    loopEditorEl.style.display = canSave ? "flex" : "none";
    if (canSave) {
      if (document.activeElement !== loopAInput) {
        loopAInput.value = formatEditableTime(activeLoopState.a);
      }
      if (document.activeElement !== loopBInput) {
        loopBInput.value = formatEditableTime(activeLoopState.b);
      }
    }

    if (activeLoopState.state === "a-set") {
      loopBtn.classList.add("loop-a");
      loopStatusEl.textContent = `Loop: A=${formatTime(activeLoopState.a, true)} (set B)`;
    } else if (canSave) {
      loopBtn.classList.add("loop-active");
      loopStatusEl.textContent = `Loop: ${formatTime(activeLoopState.a, true)}–${formatTime(activeLoopState.b, true)}`;
    } else {
      loopStatusEl.textContent = "Loop: Off";
    }
  } catch {
    activeLoopState = { state: "off", a: null, b: null };
    playPauseBtn.classList.remove("is-playing");
    saveLoopBtn.disabled = true;
    saveLoopBtn2.disabled = true;
    loopEditorEl.style.display = "none";
    loopStatusEl.textContent = "Loop: Off";
  }
}


async function applyEditedLoopBounds() {
  if (activeLoopState.state !== "looping") return;

  const newA = parseTimecodeInput(loopAInput.value);
  const newB = parseTimecodeInput(loopBInput.value);

  if (newA === null || newB === null || newB <= newA + 0.05) {
    loopAInput.value = formatEditableTime(activeLoopState.a);
    loopBInput.value = formatEditableTime(activeLoopState.b);
    return;
  }

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;

  const aChanged = Math.abs(newA - activeLoopState.a) > 0.0005;

  await browser.scripting.executeScript({
    target: { tabId: tab.id },
    func: (a, b, jumpToA) => {
      const nextLoop = { state: "looping", a, b };
      window.__mediaMidiLoop = nextLoop;
      document.documentElement.dataset.mediaMidiLoop = JSON.stringify(nextLoop);

      document.querySelectorAll("video, audio").forEach((media) => {
        if (jumpToA || media.currentTime < a || media.currentTime >= b) {
          media.currentTime = a;
        }
      });
    },
    args: [newA, newB, aChanged]
  });

  await refreshLoopStatus();
}

[loopAInput, loopBInput].forEach((input) => {
  input.addEventListener("change", applyEditedLoopBounds);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      input.blur();
    }
  });

  input.addEventListener("wheel", async (e) => {
    if (activeLoopState.state !== "looping") return;
    e.preventDefault();

    const currentVal = parseTimecodeInput(input.value);
    if (currentVal === null) return;

    const step = e.shiftKey ? 1.0 : 0.05;
    const direction = e.deltaY < 0 ? 1 : -1;
    let nextVal = Math.max(0, Math.round((currentVal + direction * step) * 1000) / 1000);

    if (input === loopAInput) {
      const currentB = parseTimecodeInput(loopBInput.value) ?? activeLoopState.b;
      nextVal = Math.min(nextVal, Math.max(0, currentB - 0.05));
    } else {
      const currentA = parseTimecodeInput(loopAInput.value) ?? activeLoopState.a;
      nextVal = Math.max(nextVal, currentA + 0.05);
    }

    input.value = formatEditableTime(nextVal);
    await applyEditedLoopBounds();
  }, { passive: false });
});
let metroIsRunning = false;
let tapTimestamps = [];

function updateMetroVolTooltip() {
  const pct = Math.max(0, Math.min(100, parseInt(metroVolInput.value, 10) || 0));
  metroVolInput.title = `Metronome Volume: ${pct}% (Drag or Scroll)`;
}

function getMetroConfigFromInputs() {
  const bpm = Math.max(20, Math.min(300, parseInt(metroBpmInput.value, 10) || 120));
  const beatsA = Math.max(1, Math.min(32, parseInt(metroPolyAInput.value, 10) || 4));
  const beatsB = Math.max(1, Math.min(32, parseInt(metroPolyBInput.value, 10) || 4));
  const rawVol = parseInt(metroVolInput.value, 10);
  const volPct = Number.isNaN(rawVol) ? 80 : Math.max(0, Math.min(100, rawVol));

  metroBpmInput.value = bpm;
  metroPolyAInput.value = beatsA;
  metroPolyBInput.value = beatsB;
  metroVolInput.value = volPct;
  updateMetroVolTooltip();

  return { bpm, beatsA, beatsB, volume: volPct / 100 };
}

function updateMetroButtonUI(running) {
  metroIsRunning = Boolean(running);
  if (metroToggleLabel) {
    metroToggleLabel.textContent = metroIsRunning ? "Stop" : "Start";
  }
  metroToggleBtn.classList.toggle("running", metroIsRunning);
}

async function saveAndSyncMetronome() {
  const config = getMetroConfigFromInputs();
  await browser.storage.local.set({ metroConfig: config });
  const res = await browser.runtime.sendMessage({ type: "METRO_UPDATE", config });
  if (res) updateMetroButtonUI(res.running);
}

metroToggleBtn.addEventListener("click", async () => {
  const config = getMetroConfigFromInputs();
  await browser.storage.local.set({ metroConfig: config });

  if (metroIsRunning) {
    const res = await browser.runtime.sendMessage({ type: "METRO_STOP" });
    updateMetroButtonUI(res?.running ?? false);
  } else {
    const res = await browser.runtime.sendMessage({ type: "METRO_START", config });
    updateMetroButtonUI(res?.running ?? true);
  }
});

metroBpmInput.addEventListener("wheel", async (e) => {
  e.preventDefault();
  const current = parseInt(metroBpmInput.value, 10) || 120;
  const step = e.shiftKey ? 10 : 1;
  const dir = e.deltaY < 0 ? 1 : -1;
  metroBpmInput.value = Math.max(20, Math.min(300, current + dir * step));
  await saveAndSyncMetronome();
}, { passive: false });

[metroPolyAInput, metroPolyBInput].forEach((input) => {
  input.addEventListener("wheel", async (e) => {
    e.preventDefault();
    const current = parseInt(input.value, 10) || 4;
    const dir = e.deltaY < 0 ? 1 : -1;
    input.value = Math.max(1, Math.min(32, current + dir));
    await saveAndSyncMetronome();
  }, { passive: false });
});

[metroBpmInput, metroPolyAInput, metroPolyBInput].forEach((input) => {
  input.addEventListener("change", saveAndSyncMetronome);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") input.blur();
  });
});

metroVolInput.addEventListener("input", async () => {
  updateMetroVolTooltip();
  await saveAndSyncMetronome();
});

metroVolInput.addEventListener("wheel", async (e) => {
  e.preventDefault();
  const current = parseInt(metroVolInput.value, 10) || 0;
  const step = e.shiftKey ? 1 : 5;
  const dir = e.deltaY < 0 ? 1 : -1;
  metroVolInput.value = Math.max(0, Math.min(100, current + dir * step));
  updateMetroVolTooltip();
  await saveAndSyncMetronome();
}, { passive: false });

metroTapBtn.addEventListener("click", async () => {
  const now = performance.now();
  if (tapTimestamps.length > 0 && now - tapTimestamps.at(-1) > 2500) {
    tapTimestamps = [];
  }
  tapTimestamps.push(now);
  if (tapTimestamps.length > 5) tapTimestamps.shift();

  if (tapTimestamps.length >= 2) {
    let totalInterval = 0;
    for (let i = 1; i < tapTimestamps.length; i++) {
      totalInterval += tapTimestamps.at(i) - tapTimestamps.at(i - 1);
    }
    const avgMs = totalInterval / (tapTimestamps.length - 1);
    const tappedBpm = Math.round(60000 / avgMs);
    metroBpmInput.value = Math.max(20, Math.min(300, tappedBpm));
    await saveAndSyncMetronome();
  }
});
function updateLoopCountBadge() {
  loopCountEl.textContent = savedLoops.length;
}

async function persistSavedLoops() {
  await browser.storage.local.set({ savedLoops });
  updateLoopCountBadge();
  renderLoopsList();
}

async function saveCurrentActiveLoop() {
  if (activeLoopState.state !== "looping" || activeLoopState.a === null || activeLoopState.b === null) return;

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const pageUrl = normalizePageUrl(tab?.url || currentPageKey);
  const existingForPage = savedLoops.filter((l) => l.url === pageUrl).length;

  const newLoop = {
    id: String(Date.now()),
    url: pageUrl,
    name: `Loop ${existingForPage + 1} (${formatTime(activeLoopState.a, true)}–${formatTime(activeLoopState.b, true)})`,
    a: activeLoopState.a,
    b: activeLoopState.b
  };

  savedLoops.unshift(newLoop);
  await persistSavedLoops();
  switchTab("loops");
}

saveLoopBtn.addEventListener("click", saveCurrentActiveLoop);
saveLoopBtn2.addEventListener("click", saveCurrentActiveLoop);

async function activateSavedLoop(loopItem) {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;

  const tabUrl = normalizePageUrl(tab.url);
  if (loopItem.url && tabUrl !== loopItem.url) {
    await browser.tabs.update(tab.id, { url: loopItem.url });
    return;
  }

  await browser.scripting.executeScript({
    target: { tabId: tab.id },
    func: (a, b) => {
      const nextLoop = { state: "looping", a, b };
      window.__mediaMidiLoop = nextLoop;
      document.documentElement.dataset.mediaMidiLoop = JSON.stringify(nextLoop);

      document.querySelectorAll("video, audio").forEach((media) => {
        if (!media.__midiLoopAttached) {
          media.__midiLoopAttached = true;
          media.addEventListener("timeupdate", () => {
            try {
              const raw = document.documentElement.dataset.mediaMidiLoop;
              const current = raw ? JSON.parse(raw) : { state: "off" };
              if (current.state === "looping" && current.a !== null && current.b !== null) {
                if (media.currentTime >= current.b || media.currentTime < current.a - 0.5) {
                  media.currentTime = current.a;
                }
              }
            } catch { }
          });
        }
        media.currentTime = a;
        media.play().catch(() => { });
      });
    },
    args: [loopItem.a, loopItem.b]
  });

  await refreshLoopStatus();
  switchTab("controls");
}
function renderLoopsList() {
  updateLoopCountBadge();
  const baseLoops =
    loopFilter === "page"
      ? savedLoops.filter((item) => item.url === currentPageKey)
      : savedLoops;

  const visibleLoops = loopSearchQuery
    ? baseLoops.filter((item) => (item.name || "").toLowerCase().includes(loopSearchQuery))
    : baseLoops;

  loopsListEl.replaceChildren();

  if (visibleLoops.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    if (loopSearchQuery) {
      empty.textContent = `No loops matching "${loopSearchInput.value.trim()}".`;
    } else {
      empty.textContent =
        loopFilter === "page"
          ? "No saved loops for this page."
          : "No saved loops yet.";
    }
    loopsListEl.appendChild(empty);
    return;
  }

  visibleLoops.forEach((item) => {
    const row = document.createElement("div");
    row.className = "loop-item";

    const info = document.createElement("div");
    info.className = "loop-item-info";

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.size = 1;
    nameInput.className = "loop-name-input";
    nameInput.value = item.name;
    nameInput.title = "Click to rename loop";
    nameInput.addEventListener("change", async () => {
      const trimmed = nameInput.value.trim();
      if (trimmed) {
        item.name = trimmed;
        await browser.storage.local.set({ savedLoops });
      } else {
        nameInput.value = item.name;
      }
    });

    const meta = document.createElement("div");
    meta.className = "loop-meta";
    const rangeStr = `${formatTime(item.a, true)} → ${formatTime(item.b, true)}`;
    meta.textContent =
      loopFilter === "all" && item.url
        ? `${rangeStr} · ${item.url}`
        : rangeStr;
    meta.title = `${item.a}s → ${item.b}s\n${item.url}`;

    info.appendChild(nameInput);
    info.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "loop-actions";

    const playBtn = document.createElement("button");
    playBtn.className = "icon-action-btn";
    playBtn.title = "Load & play this loop";
    playBtn.appendChild(createSvgIcon([["polygon", { points: "3,2 14,8 3,14" }]]));
    playBtn.addEventListener("click", () => activateSavedLoop(item));

    const delBtn = document.createElement("button");
    delBtn.className = "icon-action-btn";
    delBtn.title = "Delete loop";
    delBtn.appendChild(
      createSvgIcon(
        [
          ["line", { x1: "4", y1: "4", x2: "12", y2: "12" }],
          ["line", { x1: "12", y1: "4", x2: "4", y2: "12" }]
        ],
        {
          viewBox: "0 0 16 16",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.6",
          "stroke-linecap": "square"
        }
      )
    );
    delBtn.addEventListener("click", async () => {
      savedLoops = savedLoops.filter((l) => l.id !== item.id);
      await persistSavedLoops();
    });

    actions.appendChild(playBtn);
    actions.appendChild(delBtn);

    row.appendChild(info);
    row.appendChild(actions);
    loopsListEl.appendChild(row);
  });
}

filterPageBtn.addEventListener("click", () => {
  loopFilter = "page";
  filterPageBtn.classList.add("active");
  filterAllBtn.classList.remove("active");
  renderLoopsList();
});

filterAllBtn.addEventListener("click", () => {
  loopFilter = "all";
  filterAllBtn.classList.add("active");
  filterPageBtn.classList.remove("active");
  renderLoopsList();
});

loopSearchInput.addEventListener("input", (e) => {
  loopSearchQuery = e.target.value.trim().toLowerCase();
  renderLoopsList();
});

document.getElementById("export-loops-btn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(savedLoops, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `media-midi-loops-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

document.getElementById("import-loops-btn").addEventListener("click", () => {
  browser.tabs.create({ url: browser.runtime.getURL("import.html") });
  window.close();
});
const buttons = ["rewind", "play-pause", "forward", "loop", "mute"];
buttons.forEach((id) => {
  document.getElementById(id).addEventListener("click", async () => {
    await browser.runtime.sendMessage({ command: id });
    if (id === "loop") {
      await refreshLoopStatus();
      setTimeout(refreshLoopStatus, 100);
    }
  });
});

async function sendToTab(tabId, message) {
  try {
    return await browser.tabs.sendMessage(tabId, message);
  } catch (err) {
    await browser.scripting.executeScript({
      target: { tabId },
      files: ["midi-bridge.js"]
    });
    return await browser.tabs.sendMessage(tabId, message);
  }
}

function normalizeMappings(rawMappings) {
  if (!rawMappings || typeof rawMappings !== "object") {
    return JSON.parse(JSON.stringify(DEFAULT_MAPPINGS));
  }
  const clean = {};
  Object.keys(DEFAULT_MAPPINGS).forEach((action) => {
    const entry = rawMappings[action];
    if (entry && typeof entry === "object" && typeof entry.status === "number") {
      clean[action] = {
        status: entry.status,
        data1: Number(entry.data1) || 0,
        data2: Number(entry.data2) || 0
      };
    } else {
      clean[action] = { unmapped: true };
    }
  });
  return clean;
}

function getActiveProfileKey() {
  return selectedDeviceName || "__default__";
}

async function saveActiveProfile() {
  currentMappings = normalizeMappings(currentMappings);
  const key = getActiveProfileKey();
  deviceProfiles[key] = {
    channel: selectedChannel,
    mappings: normalizeMappings(currentMappings)
  };

  await browser.storage.local.set({
    deviceProfiles,
    selectedDeviceName,
    midiChannel: selectedChannel,
    midiMappings: currentMappings
  });
}

async function applyProfileForDevice(deviceName) {
  selectedDeviceName = deviceName || "";
  const profile = deviceProfiles[getActiveProfileKey()] || deviceProfiles["__default__"];

  if (profile) {
    selectedChannel = profile.channel || "any";
    currentMappings = normalizeMappings(profile.mappings);
  } else {
    selectedChannel = "any";
    currentMappings = JSON.parse(JSON.stringify(DEFAULT_MAPPINGS));
  }

  midiChannelSelect.value = selectedChannel;
  renderMappings();

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    await sendToTab(tab.id, { type: "SET_MIDI_CHANNEL", channel: selectedChannel });
    await sendToTab(tab.id, { type: "SET_MIDI_MAPPINGS", mappings: currentMappings });
  }
}

function formatMidiBinding(binding) {
  if (!binding || binding.unmapped || typeof binding.status !== "number") return "Unmapped";
  const typeNibble = binding.status & 0xF0;
  const chLabel = selectedChannel === "any" ? "" : ` Ch${selectedChannel}`;

  if (typeNibble === 0xB0) {
    return `CC${chLabel} #${binding.data1} (${binding.data2})`;
  } else if (typeNibble === 0x90) {
    return `Note${chLabel} #${binding.data1}`;
  }
  return `0x${typeNibble.toString(16)}${chLabel} #${binding.data1} (${binding.data2})`;
}

function renderMappings() {
  Object.keys(DEFAULT_MAPPINGS).forEach((action) => {
    const el = document.getElementById(`val-${action}`);
    if (el) el.textContent = formatMidiBinding(currentMappings[action]);
  });
}

async function saveAndPushMappings() {
  await saveActiveProfile();
  renderMappings();

  const tabs = await browser.tabs.query({});
  for (const t of tabs) {
    if (t.id && t.url && t.url.startsWith("http")) {
      sendToTab(t.id, { type: "SET_MIDI_MAPPINGS", mappings: currentMappings }).catch(() => { });
    }
  }
}

midiChannelSelect.addEventListener("change", async (e) => {
  selectedChannel = e.target.value;
  await saveActiveProfile();
  renderMappings();

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    await sendToTab(tab.id, { type: "SET_MIDI_CHANNEL", channel: selectedChannel });
  }
});

skipSecondsInput.addEventListener("change", async () => {
  const val = Math.max(1, parseInt(skipSecondsInput.value, 10) || 5);
  skipSecondsInput.value = val;
  await browser.storage.local.set({ skipSeconds: val });

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    await sendToTab(tab.id, { type: "SET_SKIP_SECONDS", skipSeconds: val });
  }
});

logMidiToggle.addEventListener("change", async () => {
  const enabled = logMidiToggle.checked;
  await browser.storage.local.set({ logMidi: enabled });

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    await sendToTab(tab.id, { type: "SET_LOG_MIDI", logMidi: enabled });
  }
});

document.querySelectorAll(".learn-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const action = btn.dataset.learn;
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) return;

    if (learningAction === action) {
      learningAction = null;
      btn.title = "Press to learn";
      btn.classList.remove("listening");
      await sendToTab(tab.id, { type: "CANCEL_MIDI_LEARN" });
      return;
    }

    document.querySelectorAll(".learn-btn").forEach((b) => {
      b.title = "Press to learn";
      b.classList.remove("listening");
    });

    learningAction = action;
    btn.title = "Listening... (press MIDI control or click to cancel)";
    btn.classList.add("listening");
    await sendToTab(tab.id, { type: "START_MIDI_LEARN" });
  });
});

document.querySelectorAll(".unlearn-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const action = btn.dataset.unlearn;
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });

    if (learningAction === action) {
      learningAction = null;
      const learnBtn = document.querySelector(`.learn-btn[data-learn="${action}"]`);
      if (learnBtn) {
        learnBtn.title = "Press to learn";
        learnBtn.classList.remove("listening");
      }
      if (tab && tab.id) {
        await sendToTab(tab.id, { type: "CANCEL_MIDI_LEARN" });
      }
    }

    currentMappings[action] = { unmapped: true };
    await saveAndPushMappings();
  });
});

browser.runtime.onMessage.addListener((message) => {
  if (message.type === "MIDI_LEARN_CAPTURED" && learningAction) {
    currentMappings[learningAction] = message.binding;

    const btn = document.querySelector(`.learn-btn[data-learn="${learningAction}"]`);
    if (btn) {
      btn.title = "Press to learn";
      btn.classList.remove("listening");
    }
    learningAction = null;
    saveAndPushMappings();
  } else if (message.type === "METRO_STATE_CHANGED") {
    if (typeof message.running === "boolean") {
      updateMetroButtonUI(message.running);
    }
    if (message.config && typeof message.config.bpm === "number") {
      metroBpmInput.value = message.config.bpm;
    }
  }
});

document.getElementById("reset-mappings").addEventListener("click", () => {
  currentMappings = JSON.parse(JSON.stringify(DEFAULT_MAPPINGS));
  saveAndPushMappings();
});

document.getElementById("export-mappings-btn").addEventListener("click", () => {
  const payload = {
    type: "media-midi-profiles",
    version: 1,
    deviceProfiles
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `media-midi-mappings-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

document.getElementById("import-mappings-btn").addEventListener("click", () => {
  browser.tabs.create({ url: browser.runtime.getURL("import.html?mode=mappings") });
  window.close();
});
async function loadInitialState() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  currentPageKey = normalizePageUrl(tab?.url || "");

  const stored = await browser.storage.local.get([
    "deviceProfiles",
    "selectedDeviceName",
    "midiMappings",
    "skipSeconds",
    "logMidi",
    "midiChannel",
    "savedLoops",
    "activePopupTab",
    "metroConfig"
  ]);

  if (stored.activePopupTab) {
    switchTab(stored.activePopupTab, false);
  }

  if (stored.deviceProfiles && typeof stored.deviceProfiles === "object") {
    deviceProfiles = stored.deviceProfiles;
  } else if (stored.midiMappings) {
    deviceProfiles["__default__"] = {
      channel: stored.midiChannel || "any",
      mappings: normalizeMappings(stored.midiMappings)
    };
  }

  selectedDeviceName = stored.selectedDeviceName || "";
  const initialProfile = deviceProfiles[getActiveProfileKey()] || deviceProfiles["__default__"];
  if (initialProfile) {
    selectedChannel = initialProfile.channel || "any";
    currentMappings = normalizeMappings(initialProfile.mappings);
  } else {
    selectedChannel = stored.midiChannel || "any";
    currentMappings = JSON.parse(JSON.stringify(DEFAULT_MAPPINGS));
  }
  midiChannelSelect.value = selectedChannel;

  if (Array.isArray(stored.savedLoops)) {
    savedLoops = stored.savedLoops;
  }

  if (stored.metroConfig) {
    metroBpmInput.value = stored.metroConfig.bpm || 120;
    metroPolyAInput.value = stored.metroConfig.beatsA || 4;
    metroPolyBInput.value = stored.metroConfig.beatsB || 4;
    if (typeof stored.metroConfig.volume === "number") {
      metroVolInput.value = Math.round(stored.metroConfig.volume * 100);
    }
    updateMetroVolTooltip();
  }

  try {
    const metroStatus = await browser.runtime.sendMessage({ type: "METRO_STATUS" });
    if (metroStatus) {
      updateMetroButtonUI(metroStatus.running);
    }
  } catch { }

  renderMappings();
  updateLoopCountBadge();
  await refreshLoopStatus();

  skipSecondsInput.value = Number(stored.skipSeconds) > 0 ? Number(stored.skipSeconds) : 5;
  logMidiToggle.checked = Boolean(stored.logMidi);

  if (!tab || !tab.id) return;

  try {
    const response = await sendToTab(tab.id, { type: "GET_MIDI_DEVICES" });
    midiSelect.replaceChildren();

    if (response && response.deviceDisconnected) {
      midiBtnMode = "reload";
      requestMidiBtnText.replaceChildren(
        document.createTextNode("Device disconnected"),
        document.createElement("br"),
        document.createTextNode("refresh the page")
      );
      requestMidiBtn.style.display = "block";
    } else if (response && response.hasMidiAccess) {
      midiBtnMode = "request";
      requestMidiBtn.style.display = "none";
    } else {
      midiBtnMode = "request";
      requestMidiBtnText.textContent = "Request Page MIDI Access";
      requestMidiBtn.style.display = "block";
    }

    if (!response || !response.devices || response.devices.length === 0) {
      setSingleSelectOption(midiSelect, "", "No MIDI devices found");
      midiSelect.disabled = true;
      return;
    }

    midiSelect.disabled = false;
    setSingleSelectOption(midiSelect, "none", "None (Disabled)");

    response.devices.forEach((device) => {
      const option = document.createElement("option");
      option.value = device.id;
      option.textContent = device.name;
      midiSelect.appendChild(option);
    });

    if (response.selectedDeviceId) {
      midiSelect.value = response.selectedDeviceId;
      const matched = response.devices.find((d) => d.id === response.selectedDeviceId);
      if (matched) {
        if (!selectedDeviceName) {
          selectedDeviceName = matched.name;
          await saveActiveProfile();
        } else if (matched.name !== selectedDeviceName) {
          await applyProfileForDevice(matched.name);
        }
      }
    }
  } catch (err) {
    midiBtnMode = "request";
    requestMidiBtnText.textContent = "Request Page MIDI Access";
    requestMidiBtn.style.display = "block";
    setSingleSelectOption(midiSelect, "", `Error: ${ err.message }`)
    midiSelect.disabled = true;
  }
}

function setSingleSelectOption(selectEl, value, label) {
  const opt = document.createElement("option");
  opt.value = value;
  opt.textContent = label;
  selectEl.replaceChildren(opt);
}

requestMidiBtn.addEventListener("click", async () => {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;

  if (midiBtnMode === "reload") {
    await browser.tabs.reload(tab.id);
    window.close();
  } else {
    await sendToTab(tab.id, { type: "SHOW_MIDI_PROMPT_BUTTON" });
    window.close();
  }
});

midiSelect.addEventListener("change", async (e) => {
  const newId = e.target.value;
  const chosenOption = midiSelect.options[midiSelect.selectedIndex];
  const newName = newId && newId !== "none" ? chosenOption.textContent : "";

  await applyProfileForDevice(newName);
  await saveActiveProfile();

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    await sendToTab(tab.id, {
      type: "SET_MIDI_DEVICE",
      deviceId: newId,
      deviceName: newName
    });
  }
});

loadInitialState();

setInterval(() => {
  if (document.visibilityState === "visible") {
    refreshLoopStatus();
  }
}, 250);
