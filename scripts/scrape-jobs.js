#!/usr/bin/env node
/**
 * Job scraper: pulls postings from the public job-board APIs of the companies in
 * scripts/companies.json (Greenhouse, Lever, Ashby) and from the latest Hacker News
 * "Who is hiring?" thread, scores them against your keywords, and writes jobs.json
 * for scripts/auto-apply-playwright.js.
 *
 * Usage:
 *   pnpm scrape                                   # all sources -> jobs.json
 *   pnpm scrape -- --source greenhouse,ashby      # some sources
 *   pnpm scrape -- --keywords "llm,rag,pytorch" --location "remote|austin" --min-score 30
 *   pnpm scrape -- --any-role                     # keep non-engineering titles too
 *   pnpm scrape -- --companies my-companies.json --output jobs.json
 */

const fs = require('fs');
const path = require('path');
const { parseArgs } = require('util');

const { BOARD_APIS, PARSERS, pool, htmlToText, parseAshby, parseGreenhouse, parseHnItem, parseLever, rankJobs, scoreJob, DEFAULT_KEYWORDS } = require('./job-sources.cjs');
const ROOT = path.resolve(__dirname, '..');

// ─── HTTP ───────────────────────────────────────────────────────────

async function fetchJson(url, { retries = 3, timeoutMs = 20000 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'apply-pilot-job-scraper' }, signal: controller.signal });
      if (res.ok) return await res.json();
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= retries) throw new Error(`HTTP ${res.status} for ${url}`);
    } catch (error) {
      if (attempt >= retries || /HTTP 4\d\d/.test(error.message)) throw error;
    } finally {
      clearTimeout(timer);
    }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
}

async function scrapeCompanies(companies) {
  const report = [];
  const results = await pool(companies, 6, async (company) => {
    try {
      const jobs = PARSERS[company.platform](await fetchJson(BOARD_APIS[company.platform](company.slug)), company);
      report.push({ source: `${company.platform}:${company.slug}`, ok: true, count: jobs.length });
      return jobs;
    } catch (error) {
      report.push({ source: `${company.platform}:${company.slug}`, ok: false, error: error.message });
      return [];
    }
  });
  return { jobs: results.flat(), report };
}

async function scrapeHn() {
  try {
    const search = await fetchJson('https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=10');
    const thread = (search.hits || []).find((h) => /who is hiring/i.test(h.title));
    if (!thread) return { jobs: [], report: [{ source: 'hn', ok: false, error: 'no "Who is hiring?" thread found' }] };
    const jobs = parseHnItem(await fetchJson(`https://hn.algolia.com/api/v1/items/${thread.objectID}`, { timeoutMs: 60000 }));
    return { jobs, report: [{ source: `hn:${thread.title}`, ok: true, count: jobs.length }] };
  } catch (error) {
    return { jobs: [], report: [{ source: 'hn', ok: false, error: error.message }] };
  }
}

// ─── Filtering ──────────────────────────────────────────────────────

// ─── CLI ────────────────────────────────────────────────────────────

function parseCli(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      source: { type: 'string', default: 'greenhouse,lever,ashby,hn' },
      companies: { type: 'string', default: path.join(__dirname, 'companies.json') },
      output: { type: 'string', default: path.join(ROOT, 'jobs.json') },
      keywords: { type: 'string' },
      location: { type: 'string' },
      'min-score': { type: 'string', default: '20' },
      'any-role': { type: 'boolean', default: false },
    },
  });
  const sources = values.source.split(',').map((s) => s.trim()).filter(Boolean);
  const unknown = sources.filter((s) => !['greenhouse', 'lever', 'ashby', 'hn'].includes(s));
  if (unknown.length) throw new Error(`unknown --source ${unknown.join(', ')} (use greenhouse, lever, ashby, hn)`);
  const minScore = Number(values['min-score']);
  if (!Number.isFinite(minScore)) throw new Error('--min-score must be a number');
  return {
    sources,
    companiesFile: path.resolve(values.companies),
    output: path.resolve(values.output),
    keywords: values.keywords ? values.keywords.split(',').map((k) => k.trim()).filter(Boolean) : DEFAULT_KEYWORDS,
    location: values.location,
    minScore,
    anyRole: values['any-role'],
  };
}

async function main() {
  const opts = parseCli(process.argv.slice(2));
  const companies = JSON.parse(fs.readFileSync(opts.companiesFile, 'utf8')).filter((c) => opts.sources.includes(c.platform));

  const parts = await Promise.all([
    scrapeCompanies(companies),
    opts.sources.includes('hn') ? scrapeHn() : Promise.resolve({ jobs: [], report: [] }),
  ]);
  const all = parts.flatMap((p) => p.jobs);
  const report = parts.flatMap((p) => p.report);
  const ranked = rankJobs(all, opts);

  const failed = report.filter((r) => !r.ok);
  console.log(`[scrape] ${report.length - failed.length}/${report.length} sources ok · ${all.length} postings · ${ranked.length} kept (min score ${opts.minScore})`);
  for (const r of failed) console.warn(`[scrape] FAILED ${r.source}: ${r.error}`);

  fs.writeFileSync(opts.output, JSON.stringify(ranked, null, 2));
  console.log(`[scrape] wrote ${path.relative(process.cwd(), opts.output)}`);
  for (const j of ranked.slice(0, 15)) {
    console.log(`  ${String(j.score).padStart(3)}  ${j.title} @ ${j.company} — ${j.location || (j.remote ? 'Remote' : '?')}`);
  }
  if (report.length > 0 && failed.length === report.length) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[scrape] ${error.message}`);
    process.exit(1);
  });
}

module.exports = { htmlToText, parseAshby, parseGreenhouse, parseHnItem, parseLever, rankJobs, scoreJob, DEFAULT_KEYWORDS };
