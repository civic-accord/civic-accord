// A connected government whose meeting list can't be loaded (for example, Oakland since December 2026, when Legistar
// began refusing requests): residents get a plain notice with the official calendar, never a bare error, never "no
// meetings", and the real meetings come back by themselves once the feed answers.
const test = require("node:test"), assert = require("node:assert");
const feeds = require("../registry/local-feeds.json").feeds, oakland = feeds.find(f => f.id === "ca-oakland");
const { unreachableNotice } = require("../api/_local.js");

// Ask /api/open for California in a fresh server copy, with Legistar answering as told.
async function openCA(legistar) {
  for (const k of Object.keys(require.cache)) if (/\/api\/[^/]+\.js$/.test(k)) delete require.cache[k];
  for (const k of ["CONGRESS_API_KEY", "OPENSTATES_API_KEY", "BLOB_READ_WRITE_TOKEN", "BLOB_STORE_ID"]) delete process.env[k];
  const realFetch = global.fetch, realError = console.error, logged = [], res = { h: {}, setHeader(k, v) { this.h[k] = v; }, status() { return this; }, send(b) { this.body = b; } };
  global.fetch = async u => String(u).includes("webapi.legistar.com") ? legistar() : { ok: true, status: 200, json: async () => ({ results: [], value: [] }), text: async () => "" };
  console.error = (...a) => logged.push(a.join(" "));
  try { await require("../api/open.js")({ method: "GET", url: "/api/open?state=CA", query: { state: "CA" } }, res); }
  finally { global.fetch = realFetch; console.error = realError; }
  return { out: JSON.parse(res.body), cache: res.h["Cache-Control"], logged };
}
const refused = async () => ({ ok: false, status: 403, json: async () => ({}) });
const day = new Date().toLocaleDateString("en-CA", { timeZone: oakland.tz });
const answers = async () => ({ ok: true, status: 200, json: async () => [{ EventId: 7, EventBodyName: "City Council", EventDate: day + "T00:00:00", EventInSiteURL: "https://oakland.legistar.com/x" }] });

// With no saved lists, as here, a visit asks at most 12 agenda systems itself; the scheduled download fills in the rest.
const LIVE_MAX = 12, waiting = Math.max(0, feeds.filter(f => f.state === "CA" && !f.paused).length - LIVE_MAX);
const oaklandNotices = out => { assert.ok(out.unavailable.filter(u => u.id !== "ca-oakland").length <= waiting, "only lists past the limit wait"); return out.unavailable.filter(u => u.id === "ca-oakland"); };

test("Oakland refused: a notice with the city's calendar instead of an error, and the cause still goes to the server log", async () => {
  const { out, cache, logged } = await openCA(refused);
  assert.deepStrictEqual(out.errors, []);
  assert.deepStrictEqual(oaklandNotices(out).map(u => [u.id, u.url]), [["ca-oakland", "https://oakland.legistar.com/Calendar.aspx"]]);
  assert.strictEqual(cache, "public, s-maxage=120");
  assert.ok(logged.some(l => /403 from webapi\.legistar\.com/.test(l)));
});
test("every connected government in the state is named, so a resident can find theirs or see that it isn't there", async () => {
  const { out } = await openCA(refused);
  assert.deepStrictEqual(out.local.map(g => g.id).sort(), feeds.filter(f => f.state === "CA").map(f => f.id).sort());
  assert.deepStrictEqual(out.local.find(g => g.id === "ca-oakland"), { id: "ca-oakland", name: "Oakland City Council", level: "city", countyId: null, placeId: "0653000", townId: null });
});
test("Oakland answering again: the meetings are listed and the notice is gone, with nothing to switch off", async () => {
  const { out } = await openCA(answers);
  assert.deepStrictEqual(oaklandNotices(out), []);
  assert.ok(out.items.some(i => i.localId === "ca-oakland" && i.title.startsWith("City Council")));
});
test("the notice is true for every connected government, whatever its level", () => {
  const t = unreachableNotice(oakland).text;
  assert.strictEqual(t, "Oakland City Council: we can't load this meeting list right now. That doesn't mean there are no meetings. The city posts them on its official calendar.");
  assert.ok(!/county|moved/i.test(t));
  assert.ok(/The county posts/.test(unreachableNotice({ ...oakland, level: "county" }).text));
  for (const f of feeds) assert.ok(/^https:\/\//.test(unreachableNotice(f).url), f.id);
});
