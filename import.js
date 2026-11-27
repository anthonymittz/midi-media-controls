const pickBtn = document.getElementById("pick-btn");
const fileInput = document.getElementById("file-input");
const statusEl = document.getElementById("status");

pickBtn.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);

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
        pageTitle: item.pageTitle || item.url,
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
