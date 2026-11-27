const DEFAULT_MAPPINGS = {
  rewind: { status: 0xB0, data1: 43, data2: 127 },
  play: { status: 0xB0, data1: 41, data2: 127 },
  pause: { status: 0xB0, data1: 42, data2: 127 },
  forward: { status: 0xB0, data1: 44, data2: 127 }
};

let currentMappings = JSON.parse(JSON.stringify(DEFAULT_MAPPINGS));
let learningAction = null;

// Toolbar media buttons (4 buttons)
const buttons = ["rewind", "play-pause", "forward", "mute"];
buttons.forEach((id) => {
  document.getElementById(id).addEventListener("click", () => {
    browser.runtime.sendMessage({ command: id });
  });
});

const midiSelect = document.getElementById("midi-select");
const requestMidiBtn = document.getElementById("request-midi-btn");
const skipSecondsInput = document.getElementById("skip-seconds");
const logMidiToggle = document.getElementById("log-midi-toggle");

async function sendToTab(tabId, message) {
  try {
    return await browser.tabs.sendMessage(tabId, message);
  } catch (err) {
    await browser.scripting.executeScript({
      target: { tabId },
      files: ["midi-content.js"]
    });
    return await browser.tabs.sendMessage(tabId, message);
  }
}

function formatMidiBinding(binding) {
  if (!binding) return "Unmapped";
  const typeNibble = binding.status & 0xF0;
  const channel = (binding.status & 0x0F) + 1;
  if (typeNibble === 0xB0) {
    return `CC Ch${channel} #${binding.data1} (${binding.data2})`;
  } else if (typeNibble === 0x90) {
    return `Note Ch${channel} #${binding.data1}`;
  }
  return `0x${binding.status.toString(16)} #${binding.data1} (${binding.data2})`;
}

function renderMappings() {
  Object.keys(DEFAULT_MAPPINGS).forEach((action) => {
    const el = document.getElementById(`val-${action}`);
    if (el) el.textContent = formatMidiBinding(currentMappings[action]);
  });
}

async function saveAndPushMappings() {
  await browser.storage.local.set({ midiMappings: currentMappings });
  renderMappings();

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    await sendToTab(tab.id, { type: "SET_MIDI_MAPPINGS", mappings: currentMappings });
  }
}

// Skip seconds input handler
skipSecondsInput.addEventListener("change", async () => {
  const val = Math.max(1, parseInt(skipSecondsInput.value, 10) || 5);
  skipSecondsInput.value = val;
  await browser.storage.local.set({ skipSeconds: val });

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    await sendToTab(tab.id, { type: "SET_SKIP_SECONDS", skipSeconds: val });
  }
});

// Logger toggle handler
logMidiToggle.addEventListener("change", async () => {
  const enabled = logMidiToggle.checked;
  await browser.storage.local.set({ logMidi: enabled });

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    await sendToTab(tab.id, { type: "SET_LOG_MIDI", logMidi: enabled });
  }
});

// Learn button click handlers
document.querySelectorAll(".learn-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const action = btn.dataset.learn;
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) return;

    if (learningAction === action) {
      learningAction = null;
      btn.textContent = "Learn";
      btn.classList.remove("listening");
      await sendToTab(tab.id, { type: "CANCEL_MIDI_LEARN" });
      return;
    }

    document.querySelectorAll(".learn-btn").forEach((b) => {
      b.textContent = "Learn";
      b.classList.remove("listening");
    });

    learningAction = action;
    btn.textContent = "Press...";
    btn.classList.add("listening");
    await sendToTab(tab.id, { type: "START_MIDI_LEARN" });
  });
});

// Listen for captured MIDI message from midi-content.js while learning
browser.runtime.onMessage.addListener((message) => {
  if (message.type === "MIDI_LEARN_CAPTURED" && learningAction) {
    currentMappings[learningAction] = message.binding;

    const btn = document.querySelector(`.learn-btn[data-learn="${learningAction}"]`);
    if (btn) {
      btn.textContent = "Learn";
      btn.classList.remove("listening");
    }
    learningAction = null;
    saveAndPushMappings();
  }
});

// Reset defaults
document.getElementById("reset-mappings").addEventListener("click", () => {
  currentMappings = JSON.parse(JSON.stringify(DEFAULT_MAPPINGS));
  saveAndPushMappings();
});

async function loadInitialState() {
  const stored = await browser.storage.local.get(["midiMappings", "skipSeconds", "logMidi"]);
  if (stored.midiMappings) {
    currentMappings = stored.midiMappings;
  }
  renderMappings();

  skipSecondsInput.value = Number(stored.skipSeconds) > 0 ? Number(stored.skipSeconds) : 5;
  logMidiToggle.checked = Boolean(stored.logMidi);

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;

  try {
    const response = await sendToTab(tab.id, { type: "GET_MIDI_DEVICES" });
    midiSelect.innerHTML = "";

    // Show "Request Page MIDI Access" only if MIDI access has NOT been granted yet
    if (response && response.hasMidiAccess) {
      requestMidiBtn.style.display = "none";
    } else {
      requestMidiBtn.style.display = "block";
    }

    if (!response || !response.devices || response.devices.length === 0) {
      midiSelect.innerHTML = '<option value="">No MIDI devices found</option>';
      midiSelect.disabled = true;
      return;
    }

    midiSelect.disabled = false;
    midiSelect.innerHTML = '<option value="none">None (Disabled)</option>';

    response.devices.forEach((device) => {
      const option = document.createElement("option");
      option.value = device.id;
      option.textContent = device.name;
      midiSelect.appendChild(option);
    });

    if (response.selectedDeviceId) {
      midiSelect.value = response.selectedDeviceId;
    }
  } catch (err) {
    requestMidiBtn.style.display = "block";
    midiSelect.innerHTML = `<option value="">Error: ${err.message}</option>`;
    midiSelect.disabled = true;
  }
}

requestMidiBtn.addEventListener("click", async () => {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  await sendToTab(tab.id, { type: "SHOW_MIDI_PROMPT_BUTTON" });
  window.close();
});

midiSelect.addEventListener("change", async (e) => {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    await sendToTab(tab.id, { type: "SET_MIDI_DEVICE", deviceId: e.target.value });
  }
});

loadInitialState();
