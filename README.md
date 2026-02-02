# Wealth Manager Finder

A web application that scrapes wealth manager information from Google Maps by zip code and exports results to CSV.

## Features

- Search for wealth managers by US zip code
- Real-time scraping progress with SSE (Server-Sent Events)
- Results displayed in a sortable, filterable table
- CSV export of all scraped data
- Rate-limited requests to avoid being blocked (2-3s delays)
- Resilient error handling and recovery

## Data Collected

| Field        | Description                          |
| ------------ | ------------------------------------ |
| Firm Name    | Business name from Google Maps       |
| Contact      | Main point of contact (when listed)  |
| Phone        | Business phone number                |
| Email        | Email address (when available)       |
| Address      | Physical street address              |
| Website      | Business website URL                 |

## Setup

### Prerequisites

- **Node.js** 18 or higher
- **npm**

### Install

```bash
npm install
```

This installs Express and Puppeteer. Puppeteer downloads a bundled Chromium browser automatically (~170 MB on first install).

### Run

```bash
npm start
```

The server starts at **http://localhost:3000**.

### Development (auto-reload)

```bash
npm run dev
```

Requires Node.js 18.11+ for the `--watch` flag.

## Usage

1. Open http://localhost:3000 in your browser
2. Enter a 5-digit US zip code (e.g., `10001`)
3. Click **Search**
4. Watch the progress bar as results stream in
5. Click column headers to sort results
6. Use the filter box to narrow results
7. Click **Download CSV** to export

## Architecture

```
.
├── server.js          # Express server + Puppeteer scraper
├── package.json
├── public/
│   ├── index.html     # Main page
│   ├── style.css      # Styles
│   └── app.js         # Frontend logic (SSE, table, CSV)
└── README.md
```

- **Backend**: Express serves the static frontend and two API endpoints:
  - `GET /api/scrape?zipCode=XXXXX` — SSE stream of scraping progress
  - `POST /api/csv` — generates and returns a CSV file from result data
- **Scraping**: Puppeteer launches headless Chromium, navigates Google Maps, scrolls through results, and clicks into each listing to extract details.
- **Frontend**: Vanilla HTML/CSS/JS with EventSource for real-time updates.

## Notes

- Google Maps does not typically display email addresses or contact names directly. These fields are scraped on a best-effort basis.
- Google may occasionally show CAPTCHAs or change their page structure, which can affect scraping reliability.
- The scraper adds 2-3 second random delays between requests to reduce the chance of being blocked.
- Each search launches a fresh browser instance and closes it when done.
