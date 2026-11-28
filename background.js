async function sendMediaCommand(command) {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;

  const stored = await browser.storage.local.get("skipSeconds");
  const skipSec = Number(stored.skipSeconds) > 0 ? Number(stored.skipSeconds) : 5;

  await browser.scripting.executeScript({
    target: { tabId: tab.id },
    func: (cmd, step) => {
      function getLoopState() {
        try {
          const raw = document.documentElement.dataset.mediaMidiLoop;
          if (raw) return JSON.parse(raw);
        } catch { }
        return { state: "off", a: null, b: null };
      }

      function setLoopState(loop) {
        window.__mediaMidiLoop = loop;
        document.documentElement.dataset.mediaMidiLoop = JSON.stringify(loop);
      }

      const loop = getLoopState();

      document.querySelectorAll("video, audio").forEach((media) => {
        if (!media.__midiLoopAttached) {
          media.__midiLoopAttached = true;
          media.addEventListener("timeupdate", () => {
            const current = getLoopState();
            if (current.state === "looping" && current.a !== null && current.b !== null) {
              if (media.currentTime >= current.b || media.currentTime < current.a - 0.5) {
                media.currentTime = current.a;
              }
            }
          });
        }

        if (cmd === "play-pause") {
          media.paused ? media.play() : media.pause();
        } else if (cmd === "rewind") {
          media.currentTime = Math.max(0, media.currentTime - step);
        } else if (cmd === "forward") {
          media.currentTime += step;
        } else if (cmd === "mute") {
          media.muted = !media.muted;
        } else if (cmd === "loop") {
          if (loop.state === "off") {
            loop.a = media.currentTime;
            loop.b = null;
            loop.state = "a-set";
          } else if (loop.state === "a-set") {
            if (media.currentTime > loop.a + 0.1) {
              loop.b = media.currentTime;
              loop.state = "looping";
              media.currentTime = loop.a;
            } else {
              loop.a = null;
              loop.b = null;
              loop.state = "off";
            }
          } else {
            loop.a = null;
            loop.b = null;
            loop.state = "off";
          }
          setLoopState(loop);
        }
      });
    },
    args: [command, skipSec]
  });
}
let baseIconImage = null;

async function updateToolbarMetroBadge(running) {
  if (!browser.action) return;

  browser.action.setBadgeText({ text: "" });

  if (!running) {
    browser.action.setIcon({ path: { 16: "icon.svg", 32: "icon.svg", 48: "icon.svg" } });
    return;
  }

  try {
    if (!baseIconImage) {
      const resp = await fetch(browser.runtime.getURL("icon.svg"));
      const blob = await resp.blob();
      baseIconImage = await createImageBitmap(blob);
    }

    const size = 32;
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext("2d");

    ctx.drawImage(baseIconImage, 0, 0, size, size);

    const radius = 3.5;
    const cx = size - radius - 1.5;
    const cy = size - radius - 1.5;

    ctx.beginPath();
    ctx.arc(cx, cy, radius + 1.2, 0, Math.PI * 2);
    ctx.fillStyle = "#1e1e1e";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, 0.2, 0, Math.PI * 2);
    ctx.fillStyle = "#a6e3a1";
    ctx.fill();

    const imageData = ctx.getImageData(0, 0, size, size);
    browser.action.setIcon({ imageData: { 32: imageData } });
  } catch {
    // TODO
  }
}
let metroCtx = null;
let metroMasterGain = null;
let metroTimer = null;
let metroRunning = false;
let metroConfig = {
  bpm: 120,
  beatsA: 4,
  beatsB: 4,
  volume: 0.8
};
let nextCycleStartTime = 0;
let scheduledUpToTime = 0;

let beat1Buffer = null;
let beat2Buffer = null;
let beatPolyBuffer = null;

async function fetchAndDecodeWav(filename) {
  const res = await fetch(browser.runtime.getURL(filename));
  const arr = await res.arrayBuffer();
  return await metroCtx.decodeAudioData(arr);
}

async function loadMetronomeSamples() {
  if (!metroCtx) return;
  if (!beat1Buffer) beat1Buffer = await fetchAndDecodeWav("beat_1.wav");
  if (!beat2Buffer) beat2Buffer = await fetchAndDecodeWav("beat_2.wav");
  if (!beatPolyBuffer) beatPolyBuffer = await fetchAndDecodeWav("beat_poly.wav");
}

function playSample(time, buffer, gainScale = 1.0) {
  if (!metroCtx || !metroMasterGain || !buffer) return;

  const source = metroCtx.createBufferSource();
  const gain = metroCtx.createGain();

  source.buffer = buffer;
  gain.gain.setValueAtTime(gainScale, time);

  source.connect(gain);
  gain.connect(metroMasterGain);

  source.start(time);
}

function scheduleMetronomeLookahead() {
  if (!metroRunning || !metroCtx || !beat1Buffer || !beat2Buffer || !beatPolyBuffer) return;

  const lookaheadSec = 0.12;
  const horizon = metroCtx.currentTime + lookaheadSec;

  const beatDurA = 60 / Math.max(20, Math.min(300, metroConfig.bpm));
  const countA = Math.max(1, Math.min(32, metroConfig.beatsA));
  const countB = Math.max(1, Math.min(32, metroConfig.beatsB));
  const cycleDuration = beatDurA * countA;
  const beatDurB = cycleDuration / countB;
  const volScale = Math.pow(Math.max(0, Math.min(1, metroConfig.volume ?? 0.8)), 1.6);

  while (nextCycleStartTime < horizon) {
    for (let i = 0; i < countA; i++) {
      const t = nextCycleStartTime + i * beatDurA;
      if (t >= scheduledUpToTime - 0.0001) {
        if (i === 0) {
          playSample(t, beat1Buffer, 1.0 * volScale);
        } else {
          playSample(t, beat2Buffer, 0.9 * volScale);
        }
      }
    }

    if (countB !== countA) {
      for (let j = 0; j < countB; j++) {
        const t = nextCycleStartTime + j * beatDurB;
        if (t >= scheduledUpToTime - 0.0001) {
          if (j === 0) {
            playSample(t, beatPolyBuffer, 0.65 * volScale);
          } else {
            playSample(t, beatPolyBuffer, 0.85 * volScale);
          }
        }
      }
    }

    scheduledUpToTime = nextCycleStartTime + cycleDuration;
    nextCycleStartTime += cycleDuration;
  }
}

async function startMetronome(config) {
  if (config) {
    metroConfig = { ...metroConfig, ...config };
  }
  if (!metroCtx) {
    metroCtx = new AudioContext();
  }
  if (metroCtx.state === "suspended") {
    await Promise.race([
      metroCtx.resume(),
      new Promise((resolve) => setTimeout(resolve, 100))
    ]);
  }

  await loadMetronomeSamples();
  stopMetronome();

  metroMasterGain = metroCtx.createGain();
  metroMasterGain.gain.setValueAtTime(1.0, metroCtx.currentTime);
  metroMasterGain.connect(metroCtx.destination);

  metroRunning = true;
  updateToolbarMetroBadge(true);
  nextCycleStartTime = metroCtx.currentTime + 0.02;
  scheduledUpToTime = nextCycleStartTime;
  scheduleMetronomeLookahead();
  metroTimer = setInterval(scheduleMetronomeLookahead, 25);
}


function stopMetronome() {
  metroRunning = false;
  updateToolbarMetroBadge(false);
  if (metroTimer) {
    clearInterval(metroTimer);
    metroTimer = null;
  }
  if (metroMasterGain) {
    try {
      metroMasterGain.disconnect();
    } catch { }
    metroMasterGain = null;
  }
}

let bgTapTimestamps = [];

async function handleMidiMetroAction(action) {
  const stored = await browser.storage.local.get("metroConfig");
  if (stored.metroConfig) {
    metroConfig = { ...metroConfig, ...stored.metroConfig };
  }

  if (action === "metro-toggle") {
    if (metroRunning) {
      stopMetronome();
    } else {
      await startMetronome(metroConfig);
    }
    browser.runtime.sendMessage({
      type: "METRO_STATE_CHANGED",
      running: metroRunning,
      config: metroConfig
    }).catch(() => { });
    return;
  }

  if (action === "metro-tap") {
    const now = performance.now();
    if (bgTapTimestamps.length > 0 && now - bgTapTimestamps.at(-1) > 2500) {
      bgTapTimestamps = [];
    }
    bgTapTimestamps.push(now);
    if (bgTapTimestamps.length > 5) bgTapTimestamps.shift();

    if (bgTapTimestamps.length >= 2) {
      let totalInterval = 0;
      for (let i = 1; i < bgTapTimestamps.length; i++) {
        totalInterval += bgTapTimestamps.at(i) - bgTapTimestamps.at(i - 1);
      }
      const avgMs = totalInterval / (bgTapTimestamps.length - 1);
      const tappedBpm = Math.max(20, Math.min(300, Math.round(60000 / avgMs)));
      metroConfig.bpm = tappedBpm;

      await browser.storage.local.set({ metroConfig });
      if (metroRunning) {
        await startMetronome(metroConfig);
      }
      browser.runtime.sendMessage({
        type: "METRO_STATE_CHANGED",
        running: metroRunning,
        config: metroConfig
      }).catch(() => { });
    }
  }
}

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.command) {
    sendMediaCommand(message.command);
  } else if (message.type === "METRO_START") {
    startMetronome(message.config).then(() => sendResponse({ running: true }));
    return true;
  } else if (message.type === "METRO_STOP") {
    stopMetronome();
    sendResponse({ running: false });
    return true;
  } else if (message.type === "METRO_UPDATE") {
    const prev = metroConfig;
    metroConfig = { ...metroConfig, ...message.config };
    const timingChanged =
      prev.bpm !== metroConfig.bpm ||
      prev.beatsA !== metroConfig.beatsA ||
      prev.beatsB !== metroConfig.beatsB;

    if (metroRunning && timingChanged) {
      startMetronome(metroConfig).then(() => sendResponse({ running: true }));
      return true;
    }
    sendResponse({ running: metroRunning });
    return true;
  } else if (message.type === "METRO_STATUS") {
    sendResponse({ running: metroRunning, config: metroConfig });
    return true;
  } else if (message.type === "MIDI_METRO_ACTION") {
    handleMidiMetroAction(message.action).then(() => sendResponse({ ok: true }));
    return true;
  }
});
