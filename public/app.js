// ---------------------------------------------------------------------------
// DOM references
// ---------------------------------------------------------------------------
const searchForm = document.getElementById("searchForm");
const zipInput = document.getElementById("zipInput");
const searchBtn = document.getElementById("searchBtn");
const validationMsg = document.getElementById("validationMsg");

const progressSection = document.getElementById("progressSection");
const progressBar = document.getElementById("progressBar");
const progressText = document.getElementById("progressText");
const progressCount = document.getElementById("progressCount");

const controlsSection = document.getElementById("controlsSection");
const resultSummary = document.getElementById("resultSummary");
const filterInput = document.getElementById("filterInput");
const downloadBtn = document.getElementById("downloadBtn");

const resultsSection = document.getElementById("resultsSection");
const resultsBody = document.getElementById("resultsBody");

const errorSection = document.getElementById("errorSection");
const errorText = document.getElementById("errorText");

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let allResults = [];
let sortColumn = null;
let sortAsc = true;
let activeEventSource = null;

// ---------------------------------------------------------------------------
// Zip code validation
// ---------------------------------------------------------------------------
zipInput.addEventListener("input", () => {
  zipInput.value = zipInput.value.replace(/\D/g, "").slice(0, 5);
  validationMsg.textContent = "";
});

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
searchForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const zip = zipInput.value.trim();

  if (!/^\d{5}$/.test(zip)) {
    validationMsg.textContent = "Please enter a valid 5-digit zip code.";
    return;
  }

  startScrape(zip);
});

function startScrape(zip) {
  // Reset UI
  allResults = [];
  sortColumn = null;
  sortAsc = true;

  hideError();
  controlsSection.classList.add("hidden");
  resultsSection.classList.add("hidden");
  resultsBody.innerHTML = "";
  filterInput.value = "";

  progressSection.classList.remove("hidden");
  progressBar.style.width = "0%";
  progressBar.classList.add("indeterminate");
  progressText.textContent = "Initializing...";
  progressCount.textContent = "";

  searchBtn.disabled = true;
  searchBtn.textContent = "Scraping...";

  // Close any previous SSE connection
  if (activeEventSource) {
    activeEventSource.close();
  }

  const es = new EventSource(`/api/scrape?zipCode=${encodeURIComponent(zip)}`);
  activeEventSource = es;

  es.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      handleProgress(data);
    } catch (err) {
      console.error("Failed to parse SSE data:", err);
    }
  };

  es.onerror = () => {
    es.close();
    activeEventSource = null;
    finishScrape();

    if (allResults.length === 0) {
      showError("Connection lost. The scraper may have encountered an issue. Please try again.");
    }
  };
}

function handleProgress(data) {
  switch (data.stage) {
    case "navigating":
    case "searching":
    case "scrolling":
      progressText.textContent = data.message;
      progressBar.classList.add("indeterminate");
      break;

    case "scraping":
      progressBar.classList.remove("indeterminate");
      progressText.textContent = data.message;
      if (data.total) {
        const pct = Math.round((data.completed / data.total) * 100);
        progressBar.style.width = `${pct}%`;
        progressCount.textContent = `${data.completed} / ${data.total}`;
      }
      // Add result to table in real-time
      if (data.latestResult && data.latestResult.name) {
        allResults.push(data.latestResult);
        renderTable(getFilteredResults());
        showResultsUI();
      }
      break;

    case "results":
      // Final batch of results (backup — we already have real-time results)
      if (data.results && data.results.length > 0) {
        allResults = data.results;
        renderTable(getFilteredResults());
        showResultsUI();
      }
      break;

    case "done":
      progressText.textContent = data.message;
      progressBar.classList.remove("indeterminate");
      progressBar.style.width = "100%";
      finishScrape();
      break;

    case "error":
      showError(data.message);
      finishScrape();
      break;
  }
}

function finishScrape() {
  searchBtn.disabled = false;
  searchBtn.textContent = "Search";

  if (activeEventSource) {
    activeEventSource.close();
    activeEventSource = null;
  }

  if (allResults.length > 0) {
    showResultsUI();
  }

  // Hide progress after a short delay
  setTimeout(() => {
    progressSection.classList.add("hidden");
  }, 1500);
}

function showResultsUI() {
  controlsSection.classList.remove("hidden");
  resultsSection.classList.remove("hidden");
  resultSummary.textContent = `${allResults.length} result${allResults.length !== 1 ? "s" : ""} found`;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function renderTable(data) {
  resultsBody.innerHTML = "";

  if (data.length === 0) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="6" class="no-data" style="text-align:center;padding:2rem;">No matching results.</td>`;
    resultsBody.appendChild(tr);
    return;
  }

  data.forEach((r) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${esc(r.name)}</td>
      <td>${r.contact ? esc(r.contact) : '<span class="no-data">N/A</span>'}</td>
      <td>${r.phone ? esc(r.phone) : '<span class="no-data">N/A</span>'}</td>
      <td>${r.email ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : '<span class="no-data">N/A</span>'}</td>
      <td>${r.address ? esc(r.address) : '<span class="no-data">N/A</span>'}</td>
      <td>${r.website ? `<a href="${esc(r.website)}" target="_blank" rel="noopener">${truncate(esc(r.website), 40)}</a>` : '<span class="no-data">N/A</span>'}</td>
    `;
    resultsBody.appendChild(tr);
  });
}

function esc(str) {
  const div = document.createElement("div");
  div.textContent = str || "";
  return div.innerHTML;
}

function truncate(str, len) {
  return str.length > len ? str.slice(0, len) + "..." : str;
}

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------
document.querySelectorAll("th[data-sort]").forEach((th) => {
  th.addEventListener("click", () => {
    const col = th.dataset.sort;

    if (sortColumn === col) {
      sortAsc = !sortAsc;
    } else {
      sortColumn = col;
      sortAsc = true;
    }

    // Update sort icons
    document.querySelectorAll(".sort-icon").forEach((s) => (s.textContent = ""));
    th.querySelector(".sort-icon").textContent = sortAsc ? "\u25B2" : "\u25BC";

    allResults.sort((a, b) => {
      const va = (a[col] || "").toLowerCase();
      const vb = (b[col] || "").toLowerCase();
      if (va < vb) return sortAsc ? -1 : 1;
      if (va > vb) return sortAsc ? 1 : -1;
      return 0;
    });

    renderTable(getFilteredResults());
  });
});

// ---------------------------------------------------------------------------
// Filtering
// ---------------------------------------------------------------------------
filterInput.addEventListener("input", () => {
  renderTable(getFilteredResults());
});

function getFilteredResults() {
  const q = filterInput.value.trim().toLowerCase();
  if (!q) return allResults;

  return allResults.filter((r) =>
    Object.values(r).some((v) => (v || "").toLowerCase().includes(q))
  );
}

// ---------------------------------------------------------------------------
// CSV Download
// ---------------------------------------------------------------------------
downloadBtn.addEventListener("click", async () => {
  if (allResults.length === 0) return;

  try {
    const resp = await fetch("/api/csv", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ results: allResults }),
    });

    if (!resp.ok) {
      showError("Failed to generate CSV.");
      return;
    }

    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "wealth_managers.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    showError("Failed to download CSV: " + err.message);
  }
});

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------
function showError(msg) {
  errorSection.classList.remove("hidden");
  errorText.textContent = msg;
}

function hideError() {
  errorSection.classList.add("hidden");
  errorText.textContent = "";
}
