const express = require("express");
const puppeteer = require("puppeteer");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Store active scraping sessions so we can stream progress via SSE
const scrapeSessions = new Map();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomDelay(min = 2000, max = 3500) {
  return delay(min + Math.random() * (max - min));
}

/** Try to extract text from an element; return empty string on failure. */
async function safeText(el, selector) {
  try {
    const node = await el.$(selector);
    if (!node) return "";
    return (await node.evaluate((n) => n.textContent.trim())) || "";
  } catch {
    return "";
  }
}

/** Extract an href attribute from an anchor matching `selector`. */
async function safeHref(el, selector) {
  try {
    const node = await el.$(selector);
    if (!node) return "";
    return (await node.evaluate((n) => n.href || n.getAttribute("href") || "")) || "";
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------
// Core scraper
// ---------------------------------------------------------------------------

async function scrapeWealthManagers(zipCode, onProgress) {
  const results = [];

  const launchOptions = {
    headless: "new",
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-blink-features=AutomationControlled",
      "--disable-features=IsolateOrigins,site-per-process",
      "--lang=en-US",
    ],
  };

  // Use system Chromium on Railway / Docker (set via PUPPETEER_EXECUTABLE_PATH)
  if (process.env.PUPPETEER_EXECUTABLE_PATH) {
    launchOptions.executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
  }

  const browser = await puppeteer.launch(launchOptions);

  try {
    const page = await browser.newPage();

    // Mimic a real browser
    await page.setUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) " +
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    );
    await page.setViewport({ width: 1280, height: 900 });
    await page.setExtraHTTPHeaders({ "Accept-Language": "en-US,en;q=0.9" });

    // Navigate directly to search results URL (bypasses search box entirely)
    const searchQuery = `wealth managers near ${zipCode}`;
    const searchUrl = `https://www.google.com/maps/search/${encodeURIComponent(searchQuery)}/`;

    onProgress({ stage: "navigating", message: "Opening Google Maps..." });

    await page.goto(searchUrl, {
      waitUntil: "networkidle2",
      timeout: 45000,
    });

    onProgress({ stage: "searching", message: `Searching: "${searchQuery}"` });

    // Handle Google consent dialog if it appears
    await delay(2000);
    try {
      const consentBtn = await page.evaluate(() => {
        // Look for common consent button text
        const buttons = document.querySelectorAll("button, [role='button']");
        for (const btn of buttons) {
          const text = btn.textContent.toLowerCase();
          if (
            text.includes("accept all") ||
            text.includes("accept") ||
            text.includes("agree") ||
            text.includes("consent") ||
            text.includes("i agree")
          ) {
            btn.click();
            return true;
          }
        }
        // Also check for form-based consent
        const form = document.querySelector('form[action*="consent"]');
        if (form) {
          const submit = form.querySelector('button, input[type="submit"]');
          if (submit) {
            submit.click();
            return true;
          }
        }
        return false;
      });
      if (consentBtn) {
        console.log("Dismissed consent dialog");
        await delay(3000);
      }
    } catch {
      // No consent dialog — continue
    }

    // Wait for results to load
    await delay(3000);

    // Check if we got a results feed
    const feedSelector = 'div[role="feed"]';
    const hasFeed = await page.$(feedSelector);

    if (!hasFeed) {
      onProgress({ stage: "error", message: "No results panel found. Google may have changed its layout or returned no results." });
      return results;
    }

    // Scroll the results panel to load more entries
    onProgress({ stage: "scrolling", message: "Loading all results..." });

    let previousCount = 0;
    let scrollAttempts = 0;
    const maxScrollAttempts = 15;

    while (scrollAttempts < maxScrollAttempts) {
      const currentCount = await page.$$eval(
        `${feedSelector} > div > div > a`,
        (els) => els.length
      ).catch(() => 0);

      // Also check for the "end of list" marker
      const endOfList = await page.$('p.fontBodyMedium span:has-text("end of list")').catch(() => null) ||
        await page.evaluate(() => {
          const spans = document.querySelectorAll("span");
          return Array.from(spans).some(
            (s) =>
              s.textContent.toLowerCase().includes("end of list") ||
              s.textContent.toLowerCase().includes("you've reached the end")
          );
        }).catch(() => false);

      if (endOfList || (currentCount === previousCount && scrollAttempts > 3)) {
        break;
      }

      previousCount = currentCount;

      await page.evaluate((sel) => {
        const feed = document.querySelector(sel);
        if (feed) feed.scrollBy(0, 800);
      }, feedSelector);

      await delay(1500);
      scrollAttempts++;
    }

    // Gather all result links
    const resultLinks = await page.$$(`${feedSelector} > div > div > a`);
    const totalResults = resultLinks.length;

    onProgress({
      stage: "scraping",
      message: `Found ${totalResults} results. Scraping details...`,
      total: totalResults,
      completed: 0,
    });

    if (totalResults === 0) {
      onProgress({ stage: "done", message: "No results found for this zip code." });
      return results;
    }

    // Click each result and pull detail info
    for (let i = 0; i < totalResults; i++) {
      try {
        // Re-query links because the DOM may have mutated
        const links = await page.$$(`${feedSelector} > div > div > a`);
        if (i >= links.length) break;

        await links[i].click();
        await delay(2500);

        const entry = await extractPlaceDetails(page);
        if (entry.name) {
          results.push(entry);
        }

        onProgress({
          stage: "scraping",
          message: `Scraped ${i + 1} of ${totalResults}: ${entry.name || "(unknown)"}`,
          total: totalResults,
          completed: i + 1,
          latestResult: entry,
        });

        // Navigate back to the list
        const backBtn = await page.$('button[aria-label="Back"]');
        if (backBtn) {
          await backBtn.click();
          await delay(1500);
        }

        // Polite delay between requests
        await randomDelay(2000, 3500);
      } catch (err) {
        console.error(`Error scraping result ${i + 1}:`, err.message);
        // Try to recover by going back
        const backBtn = await page.$('button[aria-label="Back"]');
        if (backBtn) {
          await backBtn.click();
          await delay(2000);
        }
      }
    }

    onProgress({
      stage: "done",
      message: `Scraping complete. Found ${results.length} wealth managers.`,
      total: totalResults,
      completed: totalResults,
    });
  } catch (err) {
    console.error("Scraper error:", err);
    onProgress({ stage: "error", message: `Scraping failed: ${err.message}` });
  } finally {
    await browser.close();
  }

  return results;
}

// ---------------------------------------------------------------------------
// Detail extraction from the right-panel of a selected place
// ---------------------------------------------------------------------------

async function extractPlaceDetails(page) {
  const entry = {
    name: "",
    contact: "",
    phone: "",
    email: "",
    address: "",
    website: "",
  };

  try {
    // Business name
    entry.name = await page
      .evaluate(() => {
        const h1 = document.querySelector("h1.DUwDvf");
        if (h1) return h1.textContent.trim();
        const h2 = document.querySelector("h1");
        return h2 ? h2.textContent.trim() : "";
      })
      .catch(() => "");

    // Address — look for the address button/link
    entry.address = await page
      .evaluate(() => {
        // Method 1: data-item-id starting with "address"
        const addrBtn = document.querySelector('button[data-item-id="address"]');
        if (addrBtn) {
          const label = addrBtn.getAttribute("aria-label") || "";
          if (label) return label.replace(/^Address:\s*/i, "");
          return addrBtn.textContent.trim();
        }
        // Method 2: look for the address icon sibling
        const buttons = document.querySelectorAll("button.CsEnBe");
        for (const btn of buttons) {
          const ariaLabel = btn.getAttribute("aria-label") || "";
          if (ariaLabel.toLowerCase().startsWith("address")) {
            return ariaLabel.replace(/^Address:\s*/i, "");
          }
        }
        return "";
      })
      .catch(() => "");

    // Phone
    entry.phone = await page
      .evaluate(() => {
        const phoneBtn =
          document.querySelector('button[data-item-id^="phone:"]') ||
          document.querySelector('button[data-tooltip="Copy phone number"]');
        if (phoneBtn) {
          const ariaLabel = phoneBtn.getAttribute("aria-label") || "";
          if (ariaLabel) return ariaLabel.replace(/^Phone:\s*/i, "");
          return phoneBtn.textContent.trim();
        }
        const buttons = document.querySelectorAll("button.CsEnBe");
        for (const btn of buttons) {
          const ariaLabel = btn.getAttribute("aria-label") || "";
          if (ariaLabel.toLowerCase().startsWith("phone")) {
            return ariaLabel.replace(/^Phone:\s*/i, "");
          }
        }
        return "";
      })
      .catch(() => "");

    // Website
    entry.website = await page
      .evaluate(() => {
        const webLink =
          document.querySelector('a[data-item-id="authority"]') ||
          document.querySelector('a[data-tooltip="Open website"]');
        if (webLink) return webLink.href || "";
        const buttons = document.querySelectorAll("button.CsEnBe, a.CsEnBe");
        for (const btn of buttons) {
          const ariaLabel = btn.getAttribute("aria-label") || "";
          if (ariaLabel.toLowerCase().startsWith("website")) {
            return btn.href || ariaLabel.replace(/^Website:\s*/i, "");
          }
        }
        return "";
      })
      .catch(() => "");

    // Try to find an email on the info panel (rare on Google Maps itself)
    entry.email = await page
      .evaluate(() => {
        const text = document.body.innerText;
        const emailMatch = text.match(
          /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/
        );
        return emailMatch ? emailMatch[0] : "";
      })
      .catch(() => "");

    // Contact name — Google Maps doesn't usually show this, but check reviews/about
    entry.contact = await page
      .evaluate(() => {
        // Sometimes the owner reply section shows a name
        const ownerName = document.querySelector(".owner-name");
        if (ownerName) return ownerName.textContent.trim();
        return "";
      })
      .catch(() => "");
  } catch (err) {
    console.error("Error extracting details:", err.message);
  }

  return entry;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// SSE endpoint for real-time progress
app.get("/api/scrape", async (req, res) => {
  const { zipCode } = req.query;

  if (!zipCode || !/^\d{5}$/.test(zipCode)) {
    return res.status(400).json({ error: "Please provide a valid 5-digit US zip code." });
  }

  // Set up SSE
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  const send = (data) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const results = await scrapeWealthManagers(zipCode, (progress) => {
      send(progress);
    });

    send({ stage: "results", results });
  } catch (err) {
    send({ stage: "error", message: err.message });
  } finally {
    res.end();
  }
});

// CSV download
app.post("/api/csv", express.json(), (req, res) => {
  const { results } = req.body;

  if (!results || !Array.isArray(results) || results.length === 0) {
    return res.status(400).json({ error: "No results to export." });
  }

  const headers = ["Firm Name", "Contact", "Phone", "Email", "Address", "Website"];
  const keys = ["name", "contact", "phone", "email", "address", "website"];

  const escapeCSV = (val) => {
    const str = String(val || "");
    if (str.includes(",") || str.includes('"') || str.includes("\n")) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = [
    headers.join(","),
    ...results.map((r) => keys.map((k) => escapeCSV(r[k])).join(",")),
  ];

  const csv = rows.join("\n");

  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", "attachment; filename=wealth_managers.csv");
  res.send(csv);
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
