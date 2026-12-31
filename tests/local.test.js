// Scheduled downloads of local meeting lists.
const test = require("node:test"), assert = require("node:assert");
const { dueLocal, LOCAL_EVERY, LOCAL_RETRY } = require("../api/_local.js");
const feeds = [{ id: "a", system: "legistar" }, { id: "b", system: "legistar" }, { id: "c", system: "other" }];
const H = 3600e3, now = 100 * H;

test("a feed never downloaded is due; only systems with a reader are considered", () => {
  assert.deepStrictEqual(dueLocal({}, now, feeds).map(f => f.id), ["a", "b"]);
});
test("a feed refreshed within 3 hours is not due; the most out of date comes first", () => {
  const index = { a: { at: now - LOCAL_EVERY + 1 }, b: { at: now - 2 * LOCAL_EVERY } };
  assert.deepStrictEqual(dueLocal(index, now, feeds).map(f => f.id), ["b"]);
  const both = { a: { at: now - 5 * H }, b: { at: now - 4 * H } };
  assert.deepStrictEqual(dueLocal(both, now, feeds).map(f => f.id), ["a", "b"]);
});
test("a feed that just failed waits 30 minutes before another try", () => {
  assert.deepStrictEqual(dueLocal({ a: { errAt: now - LOCAL_RETRY + 1 } }, now, feeds).map(f => f.id), ["b"]);
  assert.deepStrictEqual(dueLocal({ a: { errAt: now - LOCAL_RETRY } }, now, feeds).map(f => f.id), ["a", "b"]);
});

// Readers for other agenda systems, on captured samples. Dates are chosen relative to "now" so the 30-day window holds.
const { parseGranicusFeed, parseCivicPlusPage, datesIn } = require("../api/_local.js");
const soon = n => { const d = new Date(Date.now() + n * 864e5); return d; };
const mon = d => d.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
const iso = d => d.toISOString().slice(0, 10);
const mmddyyyy = d => iso(d).slice(5, 7) + iso(d).slice(8, 10) + iso(d).slice(0, 4);

test("Granicus agenda feed: title carries the body and date; link is kept; past and far-off items are dropped", () => {
  const a = soon(6), b = soon(45), c = soon(-3);
  const xml = `<rss><channel><title>City of Eagle, ID: City Council View (Agenda Feed)</title>
    <item><title>City Council - ${mon(a)} ${a.getUTCDate()}, ${a.getUTCFullYear()}</title><link>https://eagle-id.granicus.com/AgendaViewer.php?view_id=10&amp;event_id=1</link><pubDate>x</pubDate></item>
    <item><title>Planning &amp; Zoning - ${mon(b)} ${b.getUTCDate()}, ${b.getUTCFullYear()}</title><link>https://eagle-id.granicus.com/AgendaViewer.php?view_id=10&amp;event_id=2</link></item>
    <item><title>City Council - ${mon(c)} ${c.getUTCDate()}, ${c.getUTCFullYear()}</title><link>https://eagle-id.granicus.com/AgendaViewer.php?view_id=10&amp;event_id=3</link></item>
    <item><title>No date here</title><link>https://eagle-id.granicus.com/x</link></item></channel></rss>`;
  const feed = { id: "id-eagle", name: "Eagle City Council", state: "ID", placeId: "1623410", system: "granicus", host: "eagle-id.granicus.com", viewId: "10", calendar: "https://eagle-id.granicus.com/ViewPublisher.php?view_id=10", tz: "UTC" };
  const out = parseGranicusFeed(xml, feed);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].meets, iso(a));
  assert.ok(out[0].title.startsWith("City Council, "));
  assert.strictEqual(out[0].read, "https://eagle-id.granicus.com/AgendaViewer.php?view_id=10&event_id=1");
  assert.strictEqual(out[0].placeId, "1623410");
});

test("CivicPlus Agenda Center: body from the section heading, date from the agenda id, link to the agenda", () => {
  const a = soon(4), old = soon(-10);
  const html = `<div id="cat2" class="listing listingCollapse noHeader"><h2>City Council</h2><table><tr class="catAgendaRow"><td>
      <h3 class="noMargin" id="h4${mmddyyyy(a)}-602"><strong><abbr>Oct</abbr> 20, 2026</strong></h3>
      <p><a id="${mmddyyyy(a)}-602" href="/AgendaCenter/ViewFile/Agenda/_${mmddyyyy(a)}-602?html=true">City Council Regular Session at 7 p.m.</a></p></td></tr>
      <tr class="catAgendaRow"><td><p><a id="${mmddyyyy(old)}-590" href="/x">City Council Regular Session</a></p></td></tr></table></div>
    <div id="cat9" class="listing listingCollapse"><h2>Planning Commission</h2><table><tr><td><p><a id="${mmddyyyy(a)}-603" href="/y">Regular meeting at 6 p.m.</a></p></td></tr></table></div>`;
  const feed = { id: "mo-nevada", name: "Nevada City Council", state: "MO", placeId: "2951932", system: "civicplus", host: "nevadamo.gov", calendar: "https://nevadamo.gov/AgendaCenter", tz: "UTC" };
  const out = parseCivicPlusPage(html, feed);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].title, `City Council Regular Session at 7 p.m., ${new Date(iso(a) + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}`);
  assert.strictEqual(out[0].read, `https://nevadamo.gov/AgendaCenter/ViewFile/Agenda/_${mmddyyyy(a)}-602`);
  assert.ok(out[1].title.startsWith("Planning Commission: Regular meeting"));
  assert.strictEqual(out[1].summary, "Agenda posted");
});
test("CivicPlus Agenda Center: called-off meetings, quorum notices, closed sessions and yearly schedules are left out; a different date in the title is pointed out", () => {
  const a = soon(4), b = soon(9), us = d => `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`, long = d => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const feed = { id: "xx-town", name: "Town", state: "MO", placeId: "2951932", system: "civicplus", host: "town.gov", calendar: "https://town.gov/AgendaCenter", tz: "UTC" };
  const read = titles => parseCivicPlusPage(`<div class="listing"><h2>Town Council</h2>${titles.map((t, i) => `<a id="${mmddyyyy(a)}-${700 + i}" href="/x">${t}</a>`).join("")}</div>`, feed);
  for (const t of [`Notice of Cancellation of the ${long(a)} Regular Town Council Meeting`, "Regular Meeting Notice of Cancelation", "Notice of Cancelation - City Council Meeting", "Board of Adjustment Cancellation Notice (PDF)", "Regular Meeting - CANCELED", "Notice of Potential Quorum", "Closed Session of the City Council", "City Council 2027 Meeting Schedule", "2027 Annual Meeting Notice", "Notice of 2027 Meeting Schedules", "2027 Annual Notice of Regular Meetings", `Cancelation of the Zoning Board of Appeals ${us(a)}`]) assert.strictEqual(read([t]).length, 0, t);
  for (const t of ["Regular Meeting", "Notice of Cancellation of Taxes", "Annual Meeting of the Town", "Board Meeting to Schedule Hearings"]) assert.strictEqual(read([t]).length, 1, t);
  assert.strictEqual(read([`Regular Meeting ${us(a)}`])[0].summary, "Agenda posted · The start time is in the agenda");
  assert.strictEqual(read([`Select Board - POSTED ${us(b)} @ 11:49 a.m.`])[0].summary, "Agenda posted");
  assert.match(read([`Regular Meeting ${us(b)}`])[0].summary, /gives a different date, so check the agenda/);
  assert.strictEqual(read(["Work Session (PDF)"])[0].title, `Town Council: Work Session, ${long(a)}`);
  for (const [t, want] of [[`Regular Meeting Agenda - ${long(a)}`, "Regular Meeting Agenda"], [`${us(a)} Regular Meeting`, "Regular Meeting"], [`${long(a)}, Regular Meeting`, "Regular Meeting"], [`${long(a)}`, "Town Council"], [`Hearing on ${us(a)} at 6 p.m.`, "Hearing at 6 p.m."]]) assert.strictEqual(read([t])[0].title, `${want === "Town Council" ? want : "Town Council: " + want}, ${long(a)}`);
  assert.ok(read([`Regular Meeting ${us(b)}`])[0].title.includes(us(b)));
  assert.deepStrictEqual(datesIn("Jan. 11, 2027, 1.12.27 and 2027-01-13"), ["2027-01-11", "2027-01-12", "2027-01-13"]);
});

// A paused feed: the government changed agenda systems and the new one isn't readable yet. While paused, nothing is
// downloaded, nothing is fetched live, and the page gets a plain notice with the official agendas link, never an error
// and never "no meetings". Maui County was paused this way in December 2026, until the CivicClerk reader was built.
const { onHoliday, isPaused, pausedNotice, localMeetings, parseCivicClerkEvents, downloadAll, calledOff, savedPath } = require("../api/_local.js");
const FEEDS = require("../registry/local-feeds.json").feeds, maui = FEEDS.find(f => f.id === "hi-maui-county");
const paused = { ...maui, paused: true, agendas: "https://mauicounty.portal.civicclerk.com/", pausedNote: "Moved to a system with no reader yet." };

test("a paused feed is never due for download; Maui, un-paused, is", () => {
  assert.strictEqual(isPaused(paused), true);
  assert.deepStrictEqual(dueLocal({}, Date.now(), [paused]).map(f => f.id), []);
  assert.deepStrictEqual(dueLocal({}, Date.now(), [maui]).map(f => f.id), ["hi-maui-county"]);
});
test("the paused notice names the government, links the official agendas, and never implies there are no meetings", () => {
  const n = pausedNotice(paused);
  assert.strictEqual(n.id, "hi-maui-county");
  assert.strictEqual(n.url, "https://mauicounty.portal.civicclerk.com/");
  assert.ok(n.text.startsWith("Maui County Council: automatic meeting updates aren't available"));
  assert.ok(/Meetings are still held/.test(n.text));
  assert.ok(!/no meetings|nothing open|aren't any/i.test(n.text));
});

// CivicClerk. "Now" is fixed so real dates can be used.
const at = (t, iso) => t.mock.timers.enable({ apis: ["Date"], now: Date.parse(iso) });
const ev = (id, start, name, more = {}) => ({ id, startDateTime: start, eventName: name, categoryName: "City Council", isPublished: "Published", publishedFiles: [], ...more });
const city = { id: "xx-test", name: "City of Test", state: "KS", level: "city", placeId: "2000000", system: "civicclerk", client: "testks", calendar: "https://testks.portal.civicclerk.com/", tz: "America/Chicago" };

// From the county's official notice (https://www.mauicounty.gov/ArchiveCenter/ViewFile/Item/34139): a public hearing on
// Bill 183, FD1 (2026), outdoor lighting, on Wednesday, December 23, 2026 at 9:00 a.m. Hawaiʻi time. The portal writes
// that as 09:00 with a "Z"; shifting it as if it were UTC would show 11 p.m. the night before.
test("CivicClerk: Maui's Dec 23, 2026 hearing appears with the right date, time, and official link", async t => {
  at(t, "2026-12-22T20:00:00Z");
  const asked = [];
  const items = await localMeetings(maui, async u => { asked.push(decodeURIComponent(u)); return { value: [ev(501, "2026-12-23T09:00:00Z", "Council Meeting", { categoryName: "County Council", publishedFiles: [{ type: "Agenda" }] })] }; });
  assert.ok(asked[0].startsWith("https://mauicounty.api.civicclerk.com/v1/Events?$filter=startDateTime ge 2026-12-22T"));
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].meets, "2026-12-23");
  assert.ok(items[0].title.endsWith("December 23, 2026"));
  assert.strictEqual(items[0].summary, "Meets at 9:00 AM local time · Agenda posted");
  assert.strictEqual(items[0].read, "https://mauicounty.portal.civicclerk.com/event/501/files");
  assert.strictEqual(items[0].countyId, "15009");
});
test("CivicClerk: today is the government's own today, so tonight's meeting isn't dropped when it's tomorrow in UTC", async t => {
  at(t, "2026-12-24T07:00:00Z"); // 9 p.m. on the 23rd in Hawaiʻi
  const out = parseCivicClerkEvents([ev(1, "2026-12-23T21:30:00Z", "Night meeting"), ev(2, "2026-12-22T09:00:00Z", "Yesterday"), ev(3, "2027-02-20T09:00:00Z", "Far off")], maui);
  assert.deepStrictEqual(out.map(i => i.meets), ["2026-12-23"]);
});
test("CivicClerk: noon, midnight and evening times read right; midnight means no time was given", t => {
  at(t, "2027-01-02T18:00:00Z");
  const s = h => parseCivicClerkEvents([ev(1, `2027-01-05T${h}:00Z`, "Library Board")], city)[0].summary;
  assert.strictEqual(s("12:00"), "Meets at 12:00 PM local time");
  assert.strictEqual(s("18:30"), "Meets at 6:30 PM local time");
  assert.strictEqual(s("00:00"), "");
});
test("CivicClerk: called-off, closed, deleted and unpublished meetings are left out; a meeting about a cancellation stays", t => {
  at(t, "2027-01-02T18:00:00Z");
  const d = "2027-01-05T18:00:00Z";
  const out = parseCivicClerkEvents([
    ev(1, d, "CANCELLED - Planning Board"), ev(2, d, "Zoning Board", { eventNotice: "Meeting Canceled" }), ev(3, d, "Parks Board - Postponed"),
    ev(4, d, "Closed Session"), ev(5, d, "Executive Session"), ev(6, d, "Notice of Possible Quorum"), ev(7, d, "Ethics Board", { isDeleted: true }), ev(8, d, "Draft", { isPublished: "Draft" }),
    ev(9, d, "Hearing on cancellation of taxes"), null, { id: "x" }], city);
  assert.deepStrictEqual(out.map(i => i.id), ["cc-testks-9"]);
  assert.ok(calledOff("Notice of Cancellation") && !calledOff("Requests for cancellation of taxes"));
});
test("CivicClerk: calendar entries that aren't meetings are left out, and real meetings with similar words stay", t => {
  at(t, "2026-12-31T18:00:00Z");
  const seen = (name, h = "18:00") => parseCivicClerkEvents([ev(1, `2027-01-05T${h}:00Z`, name)], city).length;
  for (const name of ["City Commission Meeting TEST", "NO WORK SESSION", "No City Council Meeting", "FY2026", "Audit FY2025", "Martin Luther King Jr. Day Holiday", "City Hall Closed", "Airport Commission *RESCHEDULED TO LATER DATE*", "Department Head (not public)", "Wetlands Commission: Executive Session"]) assert.strictEqual(seen(name), 0, name);
  assert.strictEqual(seen("2026 - Planning Board Projects", "23:59"), 0);
  assert.strictEqual(parseCivicClerkEvents([ev(1, "2027-01-21T09:00:00Z", "One Time Event", { categoryName: "Department Head (not public)" })], city).length, 0);
  assert.match(parseCivicClerkEvents([ev(1, "2027-01-05T18:00:00Z", "One Time Event", { categoryName: "General" })], city)[0].title, /^Meeting, January 5/);
  assert.match(parseCivicClerkEvents([ev(1, "2027-01-05T03:30:00Z", "Improvement Authority")], city)[0].summary, /^The listed start time looks wrong, so check the meeting page/);
  assert.match(parseCivicClerkEvents([ev(1, "2027-01-05T06:30:00Z", "Breakfast Session")], city)[0].summary, /^Meets at 6:30 AM/);
  for (const name of ["Holiday Parade Committee", "Work Session and Executive Session", "FY2027 Budget Hearing", "Water Test Results Hearing", "Northside Council", "Rescheduled Regular Meeting"]) assert.strictEqual(seen(name), 1, name);
});
test("CivicClerk: a meeting on a federal holiday with no agenda says to check; one with an agenda doesn't", t => {
  at(t, "2026-12-31T18:00:00Z");
  const s = (iso, more) => parseCivicClerkEvents([ev(1, `${iso}T18:00:00Z`, "Library Board", more)], city)[0].summary;
  assert.match(s("2027-01-18"), /federal holiday, so check the meeting page/);
  assert.doesNotMatch(s("2027-01-18", { publishedFiles: [{ type: "Agenda" }] }), /holiday/);
  assert.doesNotMatch(s("2027-01-11"), /holiday/);
  for (const d of ["2027-01-01", "2027-02-15", "2027-05-31", "2027-06-19", "2027-07-04", "2027-09-06", "2027-11-11", "2027-11-25", "2027-12-25"]) assert.ok(onHoliday(d), d);
  for (const d of ["2027-01-25", "2027-02-08", "2027-05-24", "2027-09-13", "2027-11-18"]) assert.ok(!onHoliday(d), d);
});
test("CivicClerk names: a plain name gets its group, a repeated date is dropped, and a different date is flagged, not hidden", t => {
  at(t, "2027-01-02T18:00:00Z");
  const one = (name, more) => parseCivicClerkEvents([ev(1, "2027-01-05T18:00:00Z", name, more)], city)[0];
  assert.strictEqual(one("Regular Meeting").title, "City Council: Regular Meeting, January 5, 2027");
  assert.strictEqual(one("Planning Commission").title, "Planning Commission, January 5, 2027");
  assert.strictEqual(one("January 5, 2027 Library Board").title, "Library Board, January 5, 2027");
  assert.strictEqual(one("Library Board 1-5-2027").title, "Library Board, January 5, 2027");
  assert.strictEqual(one("Library Board 1/5/27").title, "Library Board, January 5, 2027");
  const clash = one("Library Board 1/12/2027");
  assert.strictEqual(clash.meets, "2027-01-05");
  assert.ok(/gives a different date, so check the meeting page/.test(clash.summary));
});
test("CivicClerk: the same meeting entered twice is listed once, keeping the one with the agenda; a different time is a different meeting", t => {
  at(t, "2027-01-02T18:00:00Z");
  const out = parseCivicClerkEvents([ev(1, "2027-01-05T18:00:00Z", "Library Board"), ev(2, "2027-01-05T18:00:00Z", "Library Board", { publishedFiles: [{ type: "Agenda Packet" }] }), ev(3, "2027-01-05T09:00:00Z", "Library Board")], city);
  assert.deepStrictEqual(out.map(i => i.id).sort(), ["cc-testks-2", "cc-testks-3"]);
});
test("CivicClerk: every page of the list is read, only from the government's own address, and a strange answer is an error, not 'no meetings'", async t => {
  at(t, "2027-01-02T18:00:00Z");
  const base = "https://testks.api.civicclerk.com/v1/Events", asked = [];
  const pages = next => async u => { asked.push(u); return asked.length === 1 ? { value: [ev(1, "2027-01-05T18:00:00Z", "A Board")], "@odata.nextLink": next } : { value: [ev(2, "2027-01-06T18:00:00Z", "B Board")] }; };
  assert.strictEqual((await localMeetings(city, pages(base + "?$skip=15"))).length, 2);
  asked.length = 0;
  assert.strictEqual((await localMeetings(city, pages("https://elsewhere.example/v1/Events?$skip=15"))).length, 1);
  assert.strictEqual(asked.length, 1);
  await assert.rejects(localMeetings(city, async () => ({ error: "x" })), /unexpected answer/);
  let n = 0; await localMeetings(city, async () => ({ value: [], "@odata.nextLink": base + "?$skip=" + ++n }));
  assert.ok(n <= 8, "a list that never ends is stopped");
});

// Many feeds in one run.
test("downloads: at most 2 at once from one agenda system and 6 in all, and every feed gets its turn", async () => {
  const list = Array.from({ length: 30 }, (_, i) => ({ id: "f" + i, system: ["civicclerk", "civicplus", "granicus", "legistar"][i % 4] }));
  const now = {}, seen = []; let all = 0, mostAll = 0, mostOne = 0;
  await downloadAll(list, async f => {
    now[f.system] = (now[f.system] || 0) + 1; all++; mostAll = Math.max(mostAll, all); mostOne = Math.max(mostOne, now[f.system]);
    await new Promise(r => setTimeout(r, 2)); now[f.system]--; all--; seen.push(f.id);
  });
  assert.strictEqual(new Set(seen).size, 30);
  assert.ok(mostAll <= 6 && mostOne <= 2, `${mostAll} in all, ${mostOne} from one system`);
});
test("downloads: a system that says 'too many requests' isn't asked again in that run; the others go on; and nothing starts after time is up", async () => {
  const seen = [], list = [..."abcdef"].map((id, i) => ({ id, system: i < 4 ? "civicclerk" : "granicus" }));
  await downloadAll(list, async f => { seen.push(f.id); return f.system === "civicclerk" ? Object.assign(new Error("429"), { status: 429 }) : undefined; });
  assert.deepStrictEqual(seen.filter(x => "cd".includes(x)), []);
  assert.ok(seen.includes("e") && seen.includes("f"));
  const none = []; await downloadAll(list, async f => { none.push(f.id); }, () => false);
  assert.deepStrictEqual(none, []);
});

test("the registry: one entry per calendar, and each CivicClerk government names an official page that isn't the portal", () => {
  const cc = FEEDS.filter(f => f.system === "civicclerk");
  assert.ok(cc.length >= 30);
  assert.strictEqual(new Set(cc.map(f => f.client)).size, cc.length);
  for (const f of cc) { assert.ok(/^https:\/\//.test(f.source) && !/civicclerk\.com|example/.test(f.source), f.id); assert.strictEqual(f.calendar, `https://${f.client}.portal.civicclerk.com/`); }
  assert.strictEqual(savedPath("HI"), "local/by-state/HI.json");
});
