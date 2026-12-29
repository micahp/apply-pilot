import catalog from "../../../../scripts/companies.json";
import shared from "../../../../scripts/job-sources.cjs";

const { BOARD_APIS, PARSERS, parseHnItem, htmlToText, pool } = shared;
const providers = {
  "Remote OK": "https://remoteok.com/api",
  Remotive: "https://remotive.com/api/remote-jobs",
  Arbeitnow: "https://www.arbeitnow.com/api/job-board-api",
  Jobicy: "https://jobicy.com/api/v2/remote-jobs?count=50",
  Himalayas: "https://himalayas.app/jobs/api?limit=20",
  "Hacker News":
    "https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=10",
};
const labels = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  hn: "Hacker News",
};
export const names = [
  ...new Set([...Object.values(labels), ...Object.keys(providers), "Imported"]),
];
export const defaults = [
  ...catalog,
  ...["coinbase", "ripple", "blockchain", "okx", "binance"].map((slug, i) => ({
    slug,
    name: ["Coinbase", "Ripple", "Blockchain.com", "OKX", "Binance"][i],
    platform: i === 4 ? "lever" : "greenhouse",
  })),
];
export function parseBoard(text) {
  const u = new URL(text.trim());
  const platform = {
    "job-boards.greenhouse.io": "greenhouse",
    "boards.greenhouse.io": "greenhouse",
    "jobs.ashbyhq.com": "ashby",
    "jobs.lever.co": "lever",
  }[u.hostname];
  const slug = u.pathname.split("/")[1];
  if (
    !platform ||
    u.protocol !== "https:" ||
    !/^[-a-z0-9_.]+$/i.test(slug) ||
    slug === "embed"
  )
    throw Error("Enter a hosted Greenhouse, Lever or Ashby company board URL.");
  return { platform, slug, name: slug };
}
async function get(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(25000),
    credentials: "omit",
  });
  if (!response.ok) throw Error("HTTP " + response.status);
  return response.json();
}
async function aggregate(source) {
  const data = await get(providers[source]);
  if (source === "Hacker News") {
    const id = data.hits.find((h) => /who is hiring/i.test(h.title))?.objectID;
    if (!id) throw Error("Missing monthly thread");
    return parseHnItem(await get("https://hn.algolia.com/api/v1/items/" + id));
  }
  const rows = Array.isArray(data) ? data : data.jobs || data.data;
  if (!Array.isArray(rows)) throw Error("Unknown response");
  return rows
    .filter((r) => r.title || r.jobTitle || r.position)
    .map((r) => ({
      company: r.company || r.companyName || r.company_name,
      title: r.title || r.jobTitle || r.position,
      location:
        r.location ||
        r.jobGeo ||
        r.candidate_required_location ||
        r.locationRestrictions?.join(", "),
      remote: source !== "Arbeitnow" || r.remote,
      postedAt: r.publication_date || r.date || r.pubDate || r.created_at,
      url: r.url || r.applicationLink,
      description: htmlToText(
        r.description || r.jobDescription || r.excerpt || "",
      ),
      department: [r.category, ...(r.tags || []), ...(r.categories || [])]
        .filter(Boolean)
        .join(" "),
    }));
}
function normalize(row, source, board) {
  if (!row.company?.trim() || !row.title?.trim()) return;
  const u = new URL(row.url);
  if (u.protocol !== "https:" || u.username || u.password) return;
  for (const key of [...u.searchParams.keys()])
    if (/^utm_/i.test(key)) u.searchParams.delete(key);
  let url = u.href,
    review = false;
  // Only canonical hosted forms go through the verified submission adapter.
  if (board?.platform === "greenhouse" && /:\d+$/.test(row.id)) {
    url =
      "https://job-boards.greenhouse.io/embed/job_app?for=" +
      encodeURIComponent(board.slug) +
      "&token=" +
      row.id.split(":").pop();
    review = true;
  } else if (
    u.hostname === "jobs.lever.co" &&
    /^\/[\w.-]+\/[\w-]+(\/apply)?\/?$/.test(u.pathname)
  ) {
    url = u.origin + u.pathname.replace(/(\/apply)?\/?$/, "") + "/apply";
    review = true;
  }
  if (
    u.hostname === "jobs.ashbyhq.com" &&
    /^\/[\w.-]+\/[\w-]+$/.test(u.pathname)
  )
    u.pathname += "/application";
  const date = /^\d{10}$/.test(row.postedAt)
    ? Number(row.postedAt) * 1000
    : Date.parse(row.postedAt);
  const name = row.company.trim(),
    company = name.toLowerCase().replace(/\s+/g, " ");
  const location =
    [row.location, row.remote && !/remote/i.test(row.location) ? "Remote" : ""]
      .filter(Boolean)
      .join(" · ") || "Location unspecified";
  return {
    id: url,
    name,
    company,
    source,
    url,
    review,
    original: u.href,
    title: row.title.trim(),
    location,
    date: date || 0,
    description: String(row.description || "").slice(0, 30000),
    department: row.department || "",
  };
}
export async function discover({
  extra = [],
  imports = [],
  refresh = false,
  progress,
}) {
  const tasks = [
    ...Object.keys(providers).map((source) => ({ source })),
    ...[...defaults, ...extra].map((board) => ({
      source: labels[board.platform],
      board,
    })),
  ];
  if (imports.length) tasks.unshift({ source: "Imported" });
  const cache = await globalThis.caches
    ?.open("apply-pilot-jobs-v1")
    .catch(() => null);
  let completed = 0;
  await pool(tasks, 6, async ({ board, source }) => {
    const name = board?.name || source;
    const endpoint = board
      ? BOARD_APIS[board.platform](board.slug)
      : providers[source];
    const key = endpoint && new Request(endpoint);
    const cached =
      key &&
      (await cache
        ?.match(key)
        .then((r) => r?.json())
        .catch(() => null));
    const age = Date.now() - (cached?.time || 0);
    // Reuse each source independently. A failed refresh never erases other boards.
    if (cached && age < (!board ? 6 : refresh ? 0 : 1) * 3600000) {
      progress({
        name,
        rows: cached.rows,
        cached: true,
        completed: ++completed,
        total: tasks.length,
      });
      return;
    }
    let rows = [],
      error = "";
    try {
      const raw = board
        ? PARSERS[board.platform](await get(endpoint), board)
        : endpoint
          ? await aggregate(source)
          : imports;
      for (const item of raw) {
        try {
          const job = normalize(item, source, board);
          if (job) rows.push(job);
        } catch {
          /* skip malformed rows individually */
        }
      }
      if (key && cache)
        await cache
          .put(key, new Response(JSON.stringify({ time: Date.now(), rows })))
          .catch(() => {});
    } catch (e) {
      error = e.message;
      if (cached && age < 86400000) rows = cached.rows;
    }
    progress({
      name,
      rows,
      error,
      cached: !!error && rows.length > 0,
      completed: ++completed,
      total: tasks.length,
    });
  });
}

// Discover employer board identifiers from public listing links. Do not fan out
// to every employer or copy the index into the extension.
export async function directory() {
  const repos = ["New-Grad-Positions", "Summer2026-Internships"];
  const results = await Promise.allSettled(
    repos.map((repo) =>
      get(
        "https://raw.githubusercontent.com/SimplifyJobs/" +
          repo +
          "/dev/.github/scripts/listings.json",
      ),
    ),
  );
  const found = new Map();
  for (const result of results) {
    if (result.status !== "fulfilled" || !Array.isArray(result.value)) continue;
    for (const item of result.value) {
      if (!item.active || !item.is_visible || !item.company_name) continue;
      try {
        const board = parseBoard(item.url);
        found.set(board.platform + ":" + board.slug, {
          ...board,
          name: item.company_name,
        });
      } catch {
        /* Other ATS links are not supported as board identifiers. */
      }
    }
  }
  if (!found.size)
    throw Error(
      "No boards found. You can still add a company board link directly.",
    );
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
