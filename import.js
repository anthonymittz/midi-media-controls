const params = new URLSearchParams(window.location.search);
const mode = params.get("mode") === "mappings" ? "mappings" : "loops";

const titleEl = document.getElementById("import-title");
const descEl = document.getElementById("import-desc");
const pickBtn = document.getElementById("pick-btn");
const fileInput = document.getElementById("file-input");
const statusEl = document.getElementById("status");

if (mode === "mappings") {
  titleEl.textContent = "Import MIDI Mappings JSON";
  descEl.innerHTML = "Select an exported <code>media-midi-mappings-*.json</code> backup file.";
}

pickBtn.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", async (e) => {
  const file = e.target.files?.item(0);
  if (!file) return;

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);

    if (mode === "mappings") {
      const incomingProfiles =
        parsed && parsed.type === "media-midi-profiles" && typeof parsed.deviceProfiles === "object"
          ? parsed.deviceProfiles
          : parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed
            : null;

      if (!incomingProfiles) {
        statusEl.style.color = "#f38ba8";
        statusEl.textContent = "Error: Invalid MIDI mappings JSON format.";
        return;
      }

      const stored = await browser.storage.local.get(["deviceProfiles", "selectedDeviceName"]);
      const existingProfiles =
        stored.deviceProfiles && typeof stored.deviceProfiles === "object"
          ? stored.deviceProfiles
          : {};

      const mergedProfiles = { ...existingProfiles, ...incomingProfiles };
      const activeKey = stored.selectedDeviceName || "__default__";
      const activeProfile = mergedProfiles[activeKey] || mergedProfiles["__default__"];

      const updatePayload = { deviceProfiles: mergedProfiles };
      if (activeProfile) {
        if (activeProfile.channel) updatePayload.midiChannel = activeProfile.channel;
        if (activeProfile.mappings) updatePayload.midiMappings = activeProfile.mappings;
      }

      await browser.storage.local.set(updatePayload);

      const count = Object.keys(incomingProfiles).length;
      statusEl.style.color = "#a6e3a1";
      statusEl.textContent = `Imported ${count} controller profile(s)! Closing...`;
      setTimeout(() => window.close(), 1200);
      return;
    }

    // Default: Loops import
    if (!Array.isArray(parsed)) {
      statusEl.style.color = "#f38ba8";
      statusEl.textContent = "Error: Invalid JSON format (expected array).";
      return;
    }

    const stored = await browser.storage.local.get("savedLoops");
    const existing = Array.isArray(stored.savedLoops) ? stored.savedLoops : [];
    const existingIds = new Set(existing.map((l) => String(l.id)));

    const validImported = parsed
      .filter(
        (item) =>
          item &&
          typeof item.a === "number" &&
          typeof item.b === "number" &&
          typeof item.url === "string"
      )
      .map((item, idx) => ({
        id: item.id && !existingIds.has(String(item.id)) ? String(item.id) : `${Date.now()}-${idx}`,
        url: item.url,
        name: item.name || `Imported Loop ${idx + 1}`,
        a: item.a,
        b: item.b
      }));

    const merged = [...validImported, ...existing];
    await browser.storage.local.set({ savedLoops: merged });

    statusEl.style.color = "#a6e3a1";
    statusEl.textContent = `Imported ${validImported.length} loop(s)! Closing...`;
    setTimeout(() => window.close(), 1200);
  } catch (err) {
    statusEl.style.color = "#f38ba8";
    statusEl.textContent = `Error: ${err.message}`;
  }
});

fileInput.click();
