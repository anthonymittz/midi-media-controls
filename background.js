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

browser.runtime.onMessage.addListener((message) => {
  if (message.command) {
    sendMediaCommand(message.command);
  }
});
