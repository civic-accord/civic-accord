// Civic Accord "Open now" feed. Pulls items that are open for public input straight from official sources.
// No AI touches this data. Every item carries its source and when it was fetched.
// Federal Register needs no key. Congress.gov and Open States activate when their free keys are set as
// environment variables (CONGRESS_API_KEY, OPENSTATES_API_KEY). Responses are cached at the edge and refreshed every few hours.
const FR = "https://www.federalregister.gov/api/v1/documents.json";

const { canonical, memo, asOf, isStale, onlyRead, publicError, getJSON: get, getText } = require("./_shared");
const { STATE_NAMES, stateBills } = require("./_states");
const { CONGRESS_ENDED, currentCongress } = require("./_final");
const store = require("./_store");
const { localMeetings: readLocal, LOCAL_EVERY, SYSTEMS: LOCAL_SYSTEMS, isPaused, pausedNotice, unreachableNotice, savedPath } = require("./_local");
// Open States' free tier allows 10 requests a minute. Each server copy stays at 8 or fewer.
const LIMITS = { "v3.openstates.org": 8 };
const getJSON = (url, headers) => get(url, headers, LIMITS);
const LOCAL = require("../registry/local-feeds.json").feeds;
const localMeetings = feed => readLocal(feed, getJSON, getText);
const LIVE_MAX = 12;
const https = u => { const v = String(u || "").replace(/^http:\/\//i, "https://"); return /^https:\/\/[^\s"<>]+$/.test(v) ? v : null; };

async function federalRules() {
  // Federal comment deadlines are normally end of day Eastern time, so "today" is counted in Eastern time.
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const fields = ["title","abstract","agencies","comments_close_on","html_url","comment_url","regulations_dot_gov_url","document_number","publication_date"];
  const items = [];
  for (let page = 1; page <= 5; page++) {
    const q = new URLSearchParams({ "conditions[type][]": "PRORULE", "conditions[comment_date][gte]": today, per_page: "200", order: "newest", page: String(page) });
    fields.forEach(f => q.append("fields[]", f));
    const j = await getJSON(`${FR}?${q}`);
    (j.results || []).forEach(d => {
      // An online comment form exists only when the Federal Register links one. Otherwise the notice itself explains
      // how to comment (often by email or mail), and the button says so instead of promising a form.
      // The Federal Register often lists these links as http://; they're upgraded to https:// here, because pages
      // only show https links.
      const form = https(d.comment_url) || https(d.regulations_dot_gov_url) || null;
      items.push({
        id: "fr-" + d.document_number, level: "federal", kind: "Proposed rule", title: d.title,
        who: (d.agencies || []).map(a => a.name).filter(Boolean).join(", "),
        summary: d.abstract || "", opened: d.publication_date, closes: d.comments_close_on,
        read: https(d.html_url), act: form || https(d.html_url), commentForm: !!form,
        actLabel: form ? "Comment officially" : "How to comment (in the notice)", source: "Federal Register"
      });
    });
    if (!j.next_page_url) break;
  }
  // A correction (document number "C1-…") repeats a rule that's already listed. Keep one card per rule.
  const have = new Set(items.map(i => i.id));
  return items.filter(i => { const m = /^fr-C\d+-(.+)$/.exec(i.id); return !(m && have.has("fr-" + m[1])); });
}

const BILL_PATH = { HR: "house-bill", S: "senate-bill", HRES: "house-resolution", SRES: "senate-resolution", HJRES: "house-joint-resolution", SJRES: "senate-joint-resolution", HCONRES: "house-concurrent-resolution", SCONRES: "senate-concurrent-resolution" };
const ordinal = n => { n = Number(n); const t = n % 100, o = n % 10; return n + (t >= 11 && t <= 13 ? "th" : o === 1 ? "st" : o === 2 ? "nd" : o === 3 ? "rd" : "th"); };
async function congressBills(key) {
  const j = await getJSON(`https://api.congress.gov/v3/bill?format=json&sort=updateDate+desc&limit=100&api_key=${encodeURIComponent(key)}`);
  // Leave out bills that are finished: law, vetoed, failed, or a one-chamber resolution already agreed to.
  const ENDED = CONGRESS_ENDED;
  const AGREED = { test: t => (/agreed to/i.test(t) && !/motion to (refer|table|recommit|reconsider)|with an amendment|with amendments/i.test(t)) || /motion to reconsider laid on the table agreed to/i.test(t) }, SIMPLE = /^(HRES|SRES)$/i, CONCURRENT = /^(HCONRES|SCONRES)$/i;
  // A concurrent resolution is finished once the second chamber agrees to it. Its latest action then names that chamber
  // (for example, "Received in the Senate, considered, and agreed to" for a House concurrent resolution).
  const secondChamberAgreed = b => { const t = (b.latestAction && b.latestAction.text) || "", type = String(b.type).toUpperCase();
    return CONCURRENT.test(type) && AGREED.test(t) && (type === "HCONRES" ? /Senate/i.test(t) : /House/i.test(t)) && !/message on/i.test(t); };
  // Only bills of the Congress sitting now: a bill left over from an earlier Congress died when that Congress ended,
  // even when an old record of it was updated recently (for example, HR 5447 of the 115th Congress).
  const now = currentCongress();
  return (j.bills || []).filter(b => Number(b.congress) === now).filter(b => { const t = (b.latestAction && b.latestAction.text) || "";
    return !(ENDED.test(t) || (SIMPLE.test(String(b.type)) && AGREED.test(t)) || secondChamberAgreed(b)); }).map(b => ({
    id: `us-${b.type}${b.number}-${b.congress}`.toLowerCase(), level: "federal", kind: "Bill in Congress",
    title: `${b.type} ${b.number}: ${b.title}`, who: b.originChamber ? `${b.originChamber}` : "Congress",
    summary: b.latestAction ? `Latest action (${b.latestAction.actionDate}): ${b.latestAction.text}` : "",
    opened: b.introducedDate || null, closes: null,
    read: `https://www.congress.gov/bill/${ordinal(b.congress)}-congress/${BILL_PATH[String(b.type).toUpperCase()] || "house-bill"}/${b.number}`,
    act: null, actLabel: null, source: "Congress.gov"
  }));
}

module.exports = async (req, res) => {
  if (onlyRead(req, res)) return;
  let st = String((req.query && req.query.state) || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(st)) st = "";
  if (!STATE_NAMES[st]) st = "";
  if (canonical(req, res, "/api/open", { state: st })) return;
  const out = { fetchedAt: new Date().toISOString(), items: [], sources: [], notConnected: [], unavailable: [], local: [], errors: [] };
  let savedAt = null, maxAge = 21600;
  // Each source reports when its list was really fetched, and whether a refresh just failed (so an older list is shown).
  // meta lets a source report its own download time (saved copies of state lists carry theirs).
  const run = async (label, short, url, fn, key, meta, onFail) => { try { const it = await fn(); out.items.push(...it); out.sources.push({ label, url, count: it.length, at: meta && meta.at ? meta.at : key && asOf(key) ? new Date(asOf(key)).toISOString() : null, stale: meta && "stale" in meta ? meta.stale : !!(key && isStale(key)) }); } catch (e) { const said = publicError(short, e); if (onFail) onFail(); else out.errors.push(said); } };
  await run("Federal Register: proposed rules open for public comment", "Federal rules", "https://www.federalregister.gov/", () => memo("fr", 3 * 3600e3, federalRules), "fr");
  if (process.env.CONGRESS_API_KEY) await run("Congress.gov: the 100 most recently updated bills, leaving out finished ones", "Bills in Congress", "https://www.congress.gov/", () => memo("congress", 3 * 3600e3, () => congressBills(process.env.CONGRESS_API_KEY)), "congress");
  else out.notConnected.push({ label: "Bills in Congress", how: "Needs a free Congress.gov API key", url: "https://api.congress.gov/sign-up/" });
  if (st) {
    // With a saved-copy store connected, state lists come from the scheduled download (api/refresh.js). Visits call
    // Open States for a list only if it hasn't been downloaded yet or the store can't be read, and then only within
    // the shared limit.
    if (process.env.OPENSTATES_API_KEY && store.on()) { const meta = {}; await run(`Open States: bills still moving in the ${STATE_NAMES[st]} legislature`, "State bills", "https://openstates.org/", async () => {
      const r = await memo("saved-st-" + st, 5 * 60e3, () => store.read(`states/${st}.json`)).catch(() => null);
      // Not downloaded yet (for example, right after the store is connected): fetch it now, taking turns from the same
      // shared limit as everything else, and remember it in this copy for 6 hours.
      if (!r) { const live = await memo("st-" + st, 6 * 3600e3, async () => { const o = {}; const items = await stateBills(process.env.OPENSTATES_API_KEY, st, o, (u, h) => get(u, h, LIMITS, "items")); return { items, quiet: o.quiet, partial: o.partial, shortLife: !!o.cut }; });
        meta.at = asOf("st-" + st) ? new Date(asOf("st-" + st)).toISOString() : null; meta.stale = isStale("st-" + st);
        if (live.quiet) out.quiet = live.quiet; if (live.partial) out.partial = live.partial; out.shortLife = true; return live.items; }
      const d = r.data, age = Date.now() - Date.parse(d.at);
      // A list more than 36 hours old isn't shown: bills on it may have been signed or vetoed since.
      if (!(age <= 36 * 3600e3)) { out.quiet = "This list is out of date, so it isn't shown. It's being downloaded again; check back in a few hours."; out.shortLife = true; return []; }
      meta.at = d.at;
      // Lists in session are refreshed every few hours; others about daily. Older than that means downloads are behind.
      const staleIn = (d.items.length ? 12 : 30) * 3600e3 - age;
      meta.stale = staleIn <= 0;
      // This answer is cached only until the list would become out of date.
      if (!meta.stale) maxAge = Math.min(maxAge, Math.max(120, Math.floor(staleIn / 1000)));
      if (d.quiet) out.quiet = d.quiet; if (d.partial) out.partial = d.partial; if (d.cut) out.shortLife = true;
      return d.items; }, null, meta);
      if (meta.at) savedAt = Date.parse(meta.at); }
    else if (process.env.OPENSTATES_API_KEY) await run(`Open States: bills still moving in the ${STATE_NAMES[st]} legislature`, "State bills", "https://openstates.org/", async () => { const r = await memo("st-" + st, 6 * 3600e3, async () => { const o = {}; const items = await stateBills(process.env.OPENSTATES_API_KEY, st, o, getJSON); return { items, quiet: o.quiet, partial: o.partial, shortLife: !!o.cut }; }); if (r.shortLife) out.shortLife = true; if (r.quiet) out.quiet = r.quiet; if (r.partial) out.partial = r.partial; return r.items; }, "st-" + st);
    else out.notConnected.push({ label: `Bills in the ${STATE_NAMES[st]} legislature`, how: "Needs a free Open States API key", url: "https://open.pluralpolicy.com/accounts/profile/" });
  }
  // Keep the feed light on phones: summaries are cut at a word near 700 characters. The full summary is on each item's
  // own page (talk it through) and the official page.
  out.items = out.items.map(i => i.summary && i.summary.length > 700 ? { ...i, summary: i.summary.slice(0, 700).replace(/\s+\S*$/, "") + "…", summaryCut: true } : i);
  // Show when the oldest list here was really fetched, in case a saved copy is being used while a source is down.
  // Local meetings come from the scheduled download (api/refresh.js) when a saved-copy store is connected, so adding
  // more governments never slows a visit. A feed not downloaded yet is fetched live, as before.
  // "local" names every connected government in this state, so a resident can find theirs, or see that it isn't there.
  const localTimes = [], localHere = LOCAL.filter(f => st && f.state === st && LOCAL_SYSTEMS.includes(f.system));
  out.local = localHere.map(f => ({ id: f.id, name: f.name, level: f.level, countyId: f.countyId || null, placeId: f.placeId || null, townId: f.townId || null }));
  const savedLists = store.on() && localHere.some(f => !isPaused(f)) ? await memo("saved-local-" + st, 5 * 60e3, () => store.read(savedPath(st))).catch(() => null) : null;
  const savedFeeds = (savedLists && savedLists.data && savedLists.data.feeds) || {};
  // Without a saved copy, a visit asks the agenda systems itself, but only a few of them: the scheduled download fills
  // in the rest within minutes.
  let live = 0;
  const readFeed = async feed => {
    if (isPaused(feed)) { out.unavailable.push(pausedNotice(feed)); return; }
    const meta = {};
    await run(`${feed.name}: public meetings in the next 30 days`, "Local meetings", feed.calendar, async () => {
      const r = savedFeeds[feed.id];
      if (r && Array.isArray(r.items)) {
        const age = Date.now() - Date.parse(r.at);
        // A copy more than a day and a half old isn't shown: meetings on it may have passed or moved.
        if (age <= 36 * 3600e3) { meta.at = r.at; meta.stale = age > 4 * LOCAL_EVERY; localTimes.push(Date.parse(r.at)); return r.items; }
      }
      if (++live > LIVE_MAX) throw new Error(`${feed.id} not downloaded yet`);
      return memo("lg-" + feed.id, 3 * 3600e3, () => localMeetings(feed));
    }, "lg-" + feed.id, meta,
      // Instead of an error: a plain notice with the government's official calendar. Kept only briefly, so the real
      // meetings replace it soon after the feed works again.
      () => { out.unavailable.push(unreachableNotice(feed)); out.shortLife = true; });
  };
  for (let i = 0; i < localHere.length; i += 6) await Promise.all(localHere.slice(i, i + 6).map(readFeed));
  const times = ["fr", "congress", st && !savedAt && "st-" + st, ...LOCAL.filter(f => st && f.state === st && !isPaused(f)).map(f => "lg-" + f.id)].filter(Boolean).map(asOf).concat(savedAt ? [savedAt] : [], localTimes).filter(Boolean);
  if (times.length) out.fetchedAt = new Date(Math.min(...times)).toISOString();
  // A list kept only because a refresh failed is cached briefly, so the next visit tries again soon.
  const shortLife = out.shortLife || out.sources.some(x => x.stale); delete out.shortLife;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", out.errors.length || shortLife ? "public, s-maxage=120" : `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge >= 21600 ? 3600 : 60}`);
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.status(200).send(JSON.stringify(out));
};
