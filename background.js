let metroCtx = null;
let metroTimer = null;
let metroRunning = false;
let metroMasterGain = null;
let metroConfig = {
  bpm: 120,
  beatsA: 4,
  beatsB: 4,
  volume: 0.8
};
let nextCycleStartTime = 0;
let scheduledUpToTime = 0;

async function sendMediaCommand(command) {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;

  const stored = await browser.storage.local.get("skipSeconds");
  const skipSeconds = Number(stored.skipSeconds) > 0 ? Number(stored.skipSeconds) : 5;

  try {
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
          document.documentElement.dataset.mediaMidiLoop = JSON.stringify(loop);
        }

        const loop = getLoopState();
        const mediaElements = document.querySelectorAll("video, audio");

        mediaElements.forEach((media) => {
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

          if (cmd === "play") {
            media.play();
          } else if (cmd === "pause") {
            media.pause();
          } else if (cmd === "play-pause") {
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
      args: [command, skipSeconds]
    });
  } catch (err) {
    console.warn("Cannot inject script into this tab:", err);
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
  }
});

function playTick(time, startFreq, endFreq, gainPeak) {
  if (!metroCtx || !metroMasterGain) return;
  const osc = metroCtx.createOscillator();
  const gain = metroCtx.createGain();

  osc.type = "sine";
  osc.frequency.setValueAtTime(startFreq, time);
  osc.frequency.exponentialRampToValueAtTime(endFreq, time + 0.014);

  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.linearRampToValueAtTime(gainPeak, time + 0.0015);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.024);

  osc.connect(gain);
  gain.connect(metroMasterGain);

  osc.start(time);
  osc.stop(time + 0.028);
}

function scheduleMetronomeLookahead() {
  if (!metroRunning || !metroCtx) return;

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
          playTick(t, 1760, 880, Math.max(0.0001, 0.48 * volScale));
        } else {
          playTick(t, 1175, 587, Math.max(0.0001, 0.30 * volScale));
        }
      }
    }

    if (countB !== countA) {
      for (let j = 0; j < countB; j++) {
        const t = nextCycleStartTime + j * beatDurB;
        if (t >= scheduledUpToTime - 0.0001) {
          if (j === 0) {
            playTick(t, 1318, 659, Math.max(0.0001, 0.24 * volScale));
          } else {
            playTick(t, 880, 440, Math.max(0.0001, 0.22 * volScale));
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
    await metroCtx.resume();
  }

  stopMetronome();

  metroMasterGain = metroCtx.createGain();
  metroMasterGain.gain.setValueAtTime(1.0, metroCtx.currentTime);
  metroMasterGain.connect(metroCtx.destination);

  metroRunning = true;
  nextCycleStartTime = metroCtx.currentTime + 0.02;
  scheduledUpToTime = nextCycleStartTime;
  scheduleMetronomeLookahead();
  metroTimer = setInterval(scheduleMetronomeLookahead, 25);
}

function stopMetronome() {
  metroRunning = false;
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