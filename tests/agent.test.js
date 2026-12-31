// Which name each request sends. Legistar's Web API gets the name Granicus reportedly requires; everyone else gets
// Civic Accord's own name and web address.
const test = require("node:test"), assert = require("node:assert");
const { getJSON, getText, agentFor } = require("../api/_shared.js");
const { localMeetings } = require("../api/_local.js");
const oakland = require("../registry/local-feeds.json").feeds.find(f => f.id === "ca-oakland");
const OWN = "CivicAccord/1.0 (+https://civicaccord.org)", LEGISTAR = "GovMeetingsLegistarAPI";

async function sent(fn, body) {
  const real = global.fetch, calls = [];
  global.fetch = async (url, o) => { calls.push({ url: String(url), agent: o.headers["User-Agent"] }); return { ok: true, status: 200, json: async () => body, text: async () => "" }; };
  try { const out = await fn(); return { calls, out }; } finally { global.fetch = real; }
}

test("Oakland's meetings are asked for with the name Granicus requires, and still come through", async () => {
  const day = new Date().toLocaleDateString("en-CA", { timeZone: oakland.tz });
  const { calls, out } = await sent(() => localMeetings(oakland, getJSON), [{ EventId: 1, EventBodyName: "City Council", EventDate: day + "T00:00:00", EventInSiteURL: "https://oakland.legistar.com/x" }]);
  assert.strictEqual(calls.length, 1);
  assert.ok(calls[0].url.startsWith("https://webapi.legistar.com/v1/oakland/events?"));
  assert.strictEqual(calls[0].agent, LEGISTAR);
  assert.strictEqual(out.length, 1);
});
test("every other source still gets Civic Accord's own name", async () => {
  for (const u of ["https://api.congress.gov/v3/bill", "https://v3.openstates.org/bills", "https://www.federalregister.gov/api/v1/documents.json"])
    assert.strictEqual((await sent(() => getJSON(u), {})).calls[0].agent, OWN);
  assert.strictEqual((await sent(() => getText("https://eagle-id.granicus.com/ViewPublisherRSS.php?view_id=10&mode=agendas"))).calls[0].agent, OWN);
});
test("the Legistar name goes only to the exact Web API host", () => {
  assert.strictEqual(agentFor("https://webapi.legistar.com/v1/oakland/events"), LEGISTAR);
  for (const u of ["https://oakland.legistar.com/Calendar.aspx", "https://webapi.legistar.com.example.org/"]) assert.strictEqual(agentFor(u), OWN);
});
