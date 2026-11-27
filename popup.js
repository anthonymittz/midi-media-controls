const DEFAULT_MAPPINGS = {
  rewind: { status: 0xB0, data1: 43, data2: 127 },
  play: { status: 0xB0, data1: 41, data2: 127 },
  pause: { status: 0xB0, data1: 42, data2: 127 },
  forward: { status: 0xB0, data1: 44, data2: 127 }
};

let currentMappings = JSON.parse(JSON.stringify(DEFAULT_MAPPINGS));
let learningAction = null;

// Toolbar media buttons
const buttons = ["rewind", "rewind-5", "play-pause", "forward-5", "forward", "mute"];
buttons.forEach((id) => {
  document.getElementById(id).addEventListener("click", () => {
    browser.runtime.sendMessage({ command: id });
  });
});

const midiSelect = document.getElementById("midi-select");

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

// Learn button click handlers
document.querySelectorAll(".learn-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const action = btn.dataset.learn;
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) return;

    // Toggle off if already learning this action
    if (learningAction === action) {
      learningAction = null;
      btn.textContent = "Learn";
      btn.classList.remove("listening");
      await sendToTab(tab.id, { type: "CANCEL_MIDI_LEARN" });
      return;
    }

    // Reset any other active Learn buttons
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
  const stored = await browser.storage.local.get("midiMappings");
  if (stored.midiMappings) {
    currentMappings = stored.midiMappings;
  }
  renderMappings();

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;

  try {
    const response = await sendToTab(tab.id, { type: "GET_MIDI_DEVICES" });
    midiSelect.innerHTML = "";

    if (!response || !response.devices || response.devices.length === 0) {
      midiSelect.innerHTML = '<option value="">No MIDI devices (click Request MIDI)</option>';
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
    midiSelect.innerHTML = `<option value="">Error: ${err.message}</option>`;
    midiSelect.disabled = true;
  }
}

document.getElementById("request-midi-btn").addEventListener("click", async () => {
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
