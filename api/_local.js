// Local meetings from a government's own public agenda system. Shared by the scheduled download (api/refresh.js) and
// Open Now (api/open.js). Nothing here is written or reworded; titles and links come straight from the agenda system.
const https = u => { const v = String(u || "").replace(/^http:\/\//i, "https://"); return /^https:\/\/[^\s"<>]+$/.test(v) ? v : null; };
// How often each government's list is refreshed by the schedule.
const LOCAL_EVERY = 3 * 3600e3, LOCAL_RETRY = 30 * 60e3;

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = n => String(n).padStart(2, "0");
const dayIn = (d, tz) => d.toLocaleDateString("en-CA", { timeZone: tz || "UTC" });
const longDate = iso => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const decode = s => String(s || "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
// Keep only meetings from today through 30 days out, in the government's own time zone.
const DAYS = 30;
const inWindow = (iso, tz) => { const now = new Date(); return iso >= dayIn(now, tz) && iso <= dayIn(new Date(now.getTime() + DAYS * 864e5), tz); };
// A meeting the government itself marks as called off isn't listed: nobody should travel to it. This looks for the
// government's own words in the meeting's name or notice ("CANCELLED - City Council", "Notice of Cancellation"), not for
// a meeting that is about a cancellation ("Requests for cancellation of taxes").
const calledOff = t => /\bcancell?ed\b|\bpostponed\b|\brescheduled (to|for)\b|^\W*(notice of )?((special|regular) )?(meeting )?cancell?ation\b(?! of (?!(the|this) meeting|(the|this|our) [^:]*\b(meeting|board|commission|council|committee)\b))|\bmeeting cancell?ation\b|\bnotice of (meeting )?cancell?ation\b(?! of (?!([\w,]+ ){0,7}(meeting|session|hearing)))|\bcancell?ation notice\b/i.test(String(t || ""));
const meeting = (feed, id, body, iso, read, act, summary) => ({
  id, level: "local", kind: "Local meeting", title: `${body}, ${longDate(iso)}`, who: feed.name, summary: summary || "",
  opened: null, closes: null, meets: iso, read: read || feed.calendar, act: act || read || feed.calendar, actLabel: "Meeting page and agenda",
  source: `${feed.name} agendas`, localId: feed.id, countyId: feed.countyId || null, placeId: feed.placeId || null, townId: feed.townId || null, state: feed.state
});

// Granicus: the "agenda feed" the system publishes for subscribers (ViewPublisherRSS.php?view_id=N&mode=agendas).
// Item titles read "City Council - Oct 27, 2026". Only the feed is read; the system's pages ask not to be crawled.
function parseGranicusFeed(xml, feed) {
  const out = [];
  for (const m of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const item = m[1];
    const title = decode((item.match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
    const link = https(decode((item.match(/<link>([\s\S]*?)<\/link>/) || [])[1]));
    const dm = title.match(/^(.*?)\s+-\s+([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s+(\d{4})\s*$/);
    if (!dm || !MONTHS[dm[2].toLowerCase().slice(0, 4)] && !MONTHS[dm[2].toLowerCase().slice(0, 3)]) continue;
    const mo = MONTHS[dm[2].toLowerCase().slice(0, 4)] || MONTHS[dm[2].toLowerCase().slice(0, 3)];
    const iso = `${dm[4]}-${pad(mo)}-${pad(dm[3])}`;
    if (!inWindow(iso, feed.tz) || calledOff(title)) continue;
    const key = (link || title).replace(/[^a-z0-9]/gi, "").slice(-24);
    out.push(meeting(feed, `gr-${feed.id}-${iso}-${key}`, dm[1].trim(), iso, link, link));
  }
  return out.sort((a, b) => a.meets.localeCompare(b.meets)).slice(0, 50);
}

// CivicPlus (CivicEngage) Agenda Center: the public page lists each body's agendas, with the meeting date in each
// agenda's id ("10202026-602" is October 20, 2026). The list has no start times, so residents are sent to the agenda for
// that. A date typed in the agenda's title that differs from the listed date is pointed out, not corrected.
const isSchedule = t => /\b(meeting|meetings|annual) (schedules?|calendars?|dates)\b|\bannual notice\b|\bschedule of (\w+ ){0,2}meetings\b|\bannual meeting notice\b|\bmay attend\b/i.test(t);
function parseCivicPlusPage(html, feed) {
  const out = [], host = `https://${feed.host}`, seen = new Set();
  const sections = String(html).split(/<div[^>]+class="[^"]*\blisting\b[^"]*"/).slice(1);
  for (const sec of sections) {
    const body = decode((sec.match(/<h2[^>]*>([\s\S]*?)<\/h2>/) || [])[1]).replace(/^[\W_]+(?=\w)/, "") || "Meeting";
    for (const r of sec.matchAll(/<a[^>]+id="(\d{8})-(\d+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const d = r[1], id = r[2], iso = `${d.slice(4, 8)}-${d.slice(0, 2)}-${d.slice(2, 4)}`;
      if (!inWindow(iso, feed.tz) || seen.has(id)) continue;
      const title = decode(r[3]).replace(/\s*\((PDF|DOCX?)\)\s*$/i, "") || body, plain = withoutDate(title, iso) || body, shown = plain.toLowerCase().startsWith(body.toLowerCase()) ? plain : `${body}: ${plain}`;
      if ([title, shown].some(t => calledOff(t) || notOpen(t) || notMeeting(t, null) || isSchedule(t))) continue;
      seen.add(id);
      const read = `${host}/AgendaCenter/ViewFile/Agenda/_${d}-${id}`, said = datesIn(title.replace(/\b(posted|amended|revised|updated|added)\b[^A-Za-z0-9]*(on )?[\d\/.-]+/gi, " ")), clash = said.length && !said.includes(iso);
      out.push(meeting(feed, `cp-${feed.id}-${d}-${id}`, shown, iso, read, `${host}/AgendaCenter`, ["Agenda posted", clash ? "The agenda's title gives a different date, so check the agenda" : /\d ?[ap]\.?m\b/i.test(title) ? "" : "The start time is in the agenda"].filter(Boolean).join(" · ")));
    }
  }
  return out.sort((a, b) => a.meets.localeCompare(b.meets)).slice(0, 50);
}
// The date is shown after each title already, so the same date typed inside the title is dropped. A different one stays.
const withoutDate = (t, iso) => t.replace(/[\s,|(-]*(?:\b(?:on|for|of|for the) )?(?:(?:sun|mon|tues|wednes|thurs|fri|satur)day,? )?(\b[A-Za-z]{3,9}\.? \d{1,2}(?:st|nd|rd|th)?,? 20\d\d\b|(?<![\d.\/-])\d{1,2}([\/.-])\d{1,2}\2(?:20)?\d\d(?!\d)|(?<!\d)20\d\d([.\/-])\d{1,2}\3\d{1,2}(?!\d))\)?/gi, (all, d) => datesIn(d)[0] === iso ? " " : all).replace(/\s+/g, " ").replace(/\s+([,.;:])/g, "$1").replace(/^[\s,:|-]+|[\s,:|-]+$/g, "");
// Every date written in a title, as YYYY-MM-DD: "January 5, 2027", "1/5/27", "01-05-2027", "2027.01.04".
function datesIn(t) {
  const out = [], add = (y, m, d) => { if (m >= 1 && m <= 12 && d >= 1 && d <= 31) out.push(`${String(y).length === 2 ? "20" + y : y}-${pad(Number(m))}-${pad(Number(d))}`); };
  for (const m of String(t).matchAll(/\b([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (20\d\d)\b/g)) add(m[3], MONTHS[m[1].toLowerCase().slice(0, 3)] || 0, m[2]);
  for (const m of String(t).matchAll(/(?<![\d.\/-])(\d{1,2})([\/.-])(\d{1,2})\2((?:20)?\d\d)(?!\d)/g)) add(m[4], m[1], m[3]);
  for (const m of String(t).matchAll(/(?<!\d)(20\d\d)([.\/-])(\d{1,2})\2(\d{1,2})(?!\d)/g)) add(m[1], m[3], m[4]);
  return [...new Set(out)];
}

// CivicClerk: the public list behind each government's own portal page (<client>.portal.civicclerk.com), as JSON, with no
// key and no sign-in. Its robots.txt lets programs read it. Two things about its times, checked against Maui County's
// official notice for December 23, 2026, 9:00 a.m.: "startDateTime" is written with a "Z" but is the government's own
// local time, so it is read as written and never shifted; and midnight means no time was entered, so none is shown.
const clock = t => { const m = /T(\d{2}):(\d{2})/.exec(String(t || "")); if (!m || (m[1] === "00" && m[2] === "00")) return null; const h = Number(m[1]); return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`; };
const squash = t => decode(t).replace(/^[\s*]+/, "");
// Not a chance to take part: a session closed to the public, or a notice that members may be at the same event.
const notOpen = t => /\bclosed\b.*\bsession\b|\bexecutive session only\b|\bnot (open to the )?public\b|(^|:|-)\W*(special |closed )?executive session\W*$|\bquorum\b/i.test(String(t || ""));
// Entries clerks keep on the calendar that aren't meetings: a test, a note that there's no meeting, a holiday closure, or a
// folder for a year's files ("FY2026"). An entry at 11:59 PM is a folder too: it's set to the last minute so it sorts last.
const notMeeting = (name, at) => /\bTEST\b/.test(name) || /^\W*no (\w+ ){0,3}(meeting|session)s?\b/i.test(name) || /^\W*(audit )?FY ?\d{2,4}\W*$/i.test(name) || at === "11:59 PM" ||
  (/\bholiday\b|\b(offices?|city hall|town hall|courthouse) closed\b/i.test(name) && !/\b(meeting|council|committee|commission|board|hearing|authority)\b/i.test(name));
// Portals repeat a regular meeting through the year, so one can land on a holiday the government won't meet on.
const nth = (y, mo, dow, n) => { const first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay(); return 1 + (dow - first + 7) % 7 + (n - 1) * 7; };
function onHoliday(iso) {
  const [y, mo, d] = iso.split("-").map(Number), md = `${mo}/${d}`;
  if (["1/1", "6/19", "7/4", "11/11", "12/25"].includes(md)) return true;
  if (mo === 5) return new Date(Date.UTC(y, 4, d)).getUTCDay() === 1 && d > 24;
  return (mo === 1 && d === nth(y, 1, 1, 3)) || (mo === 2 && d === nth(y, 2, 1, 3)) || (mo === 9 && d === nth(y, 9, 1, 1)) || (mo === 11 && d === nth(y, 11, 4, 4));
}
// A date written into the meeting's name ("January 5, 2027 City Council", "1/11/27 Regular Meeting"), as YYYY-MM-DD.
const NAMED_DATE = /\b(?:(\d{1,2})[\/-](\d{1,2})[\/-](\d{4}|\d{2})|(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4}))\b/i;
function dateInName(name) {
  const m = NAMED_DATE.exec(name); if (!m) return null;
  const y = m[3] ? (m[3].length === 2 ? "20" + m[3] : m[3]) : m[6], mo = m[1] || MONTHS[m[4].toLowerCase()], d = m[2] || m[5];
  return { iso: `${y}-${pad(mo)}-${pad(d)}`, text: m[0] };
}
// Words that say what sort of meeting it is but not whose. A name made only of these gets its group from the portal's
// own category: "Organizational Meeting" becomes "County Council: Organizational Meeting".
const PLAIN = /\b(regular|special|called|annual|emergency|organizational|reorganizational|work|study|working|executive|joint|public|budget|session|meeting|workshop|hearing|retreat|event|agenda|one|time|am|pm|the|of|and|a)s?\b|[\d\W_]+/gi;
function parseCivicClerkEvents(list, feed) {
  const out = new Map();
  for (const e of Array.isArray(list) ? list : []) {
    if (!e || !Number.isInteger(e.id) || e.isDeleted || (e.isPublished && e.isPublished !== "Published")) continue;
    const iso = String(e.startDateTime || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !inWindow(iso, feed.tz)) continue;
    let name = squash(e.eventName);
    const group = squash(e.categoryName || e.eventCategoryName);
    if ([name, e.eventNotice, e.agendaName].some(calledOff) || notOpen(name) || notMeeting(name, clock(e.startDateTime))) continue;
    // The date is shown after every name, so one that's already in the name is dropped if it's the same date. If it's a
    // different date, the name stays as written and the card says to check, because one of the two is a mistake.
    const said = dateInName(name), clash = said && said.iso !== iso;
    if (said && !clash) name = name.replace(said.text, " ").replace(/\s+/g, " ").replace(/^[\s,:-]+|[\s,:-]+$/g, "");
    if (/^one time event$/i.test(name)) name = "";
    const body = !name ? (/^general$/i.test(group) ? "" : group) || "Meeting" : group && !name.replace(PLAIN, "") && !/^general$/i.test(group) ? `${group}: ${name}` : name;
    // The group can carry the same words as a name ("Department Head (not public)"), so what's shown is checked too.
    if (notOpen(body) || notMeeting(body, null)) continue;
    const posted = (Array.isArray(e.publishedFiles) ? e.publishedFiles : []).some(f => /^agenda/i.test(String((f && f.type) || "")));
    // A start between midnight and 6 AM is a slip in the portal (3:30 AM for 3:30 PM), so the time isn't passed on.
    const listed = clock(e.startDateTime), slip = /^(12|[1-5]):\d\d AM$/.test(listed || ""), at = slip ? null : listed, page = `https://${feed.client}.portal.civicclerk.com/event/${e.id}/${posted ? "files" : "overview"}`;
    const m = meeting(feed, `cc-${feed.client}-${e.id}`, body, iso, page, page, [at ? `Meets at ${at} local time` : slip ? "The listed start time looks wrong, so check the meeting page" : "", posted ? "Agenda posted" : "", clash ? "The meeting's name gives a different date, so check the meeting page" : "", !posted && onHoliday(iso) ? "This date is a federal holiday, so check the meeting page" : ""].filter(Boolean).join(" · "));
    // Some portals carry the same meeting twice. One is enough, and the one with the agenda is the useful one.
    const same = `${body}|${iso}|${at}`.toLowerCase(), had = out.get(same);
    if (!had || (posted && !had.posted)) out.set(same, { m, posted });
  }
  return [...out.values()].map(x => x.m);
}
const CIVICCLERK_PAGES = 8;
async function civicClerk(feed, getJSON) {
  const base = `https://${feed.client}.api.civicclerk.com/`, now = new Date();
  const from = dayIn(now, feed.tz), until = dayIn(new Date(now.getTime() + DAYS * 864e5), feed.tz);
  let url = `${base}v1/Events?$filter=${encodeURIComponent(`startDateTime ge ${from}T00:00:00Z and startDateTime le ${until}T23:59:59Z`)}&$orderby=${encodeURIComponent("startDateTime asc, eventName asc")}`;
  const all = [], ids = new Set();
  // The list comes 15 meetings at a time, each page naming the next. Only this government's own address is followed.
  for (let i = 0; url && i < CIVICCLERK_PAGES; i++) {
    const page = await getJSON(url);
    if (!page || !Array.isArray(page.value)) throw new Error(`unexpected answer from ${feed.client}.api.civicclerk.com`);
    for (const e of page.value) if (e && !ids.has(e.id)) { ids.add(e.id); all.push(e); }
    const next = https(page["@odata.nextLink"]);
    url = next && next.startsWith(base) && next !== url ? next : null;
  }
  return parseCivicClerkEvents(all, feed).sort((a, b) => a.meets.localeCompare(b.meets));
}

// Upcoming public meetings from a local government's own agenda system, next 30 days. getJSON fetches JSON;
// getText (optional) fetches a page or feed as text, needed for Granicus and CivicPlus.
async function localMeetings(feed, getJSON, getText) {
  if (feed.system === "granicus") {
    if (!getText) throw new Error("granicus needs a text fetcher");
    return parseGranicusFeed(await getText(`https://${feed.host}/ViewPublisherRSS.php?view_id=${encodeURIComponent(feed.viewId)}&mode=agendas`), feed);
  }
  if (feed.system === "civicplus") {
    if (!getText) throw new Error("civicplus needs a text fetcher");
    return parseCivicPlusPage(await getText(`https://${feed.host}/AgendaCenter`), feed);
  }
  if (feed.system === "civicclerk") return civicClerk(feed, getJSON);
  // Dates are counted in the government's own time zone, so tonight's meetings aren't dropped early.
  const day = d => d.toLocaleDateString("en-CA", { timeZone: feed.tz || "UTC" });
  const now = new Date(), until = new Date(now.getTime() + 30 * 864e5);
  const q = `$filter=EventDate+ge+datetime'${day(now)}'+and+EventDate+le+datetime'${day(until)}'&$orderby=EventDate&$top=50`;
  const list = await getJSON(`https://webapi.legistar.com/v1/${feed.client}/events?${q}`);
  return (Array.isArray(list) ? list : []).map(e => {
    const body = String(e.EventBodyName || "Meeting").replace(/^[\s*]+/, "").replace(/\s+/g, " ").trim();
    const date = String(e.EventDate || "").slice(0, 10);
    return {
      id: `lg-${feed.client}-${e.EventId}`, level: "local", kind: "Local meeting",
      title: `${body}, ${new Date(date + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}`,
      who: feed.name, summary: [e.EventTime ? `Meets at ${e.EventTime}` : "", e.EventAgendaStatusName ? `Agenda: ${String(e.EventAgendaStatusName).toLowerCase()}` : ""].filter(Boolean).join(" · "),
      opened: null, closes: null, meets: date, read: https(e.EventAgendaFile) || https(e.EventInSiteURL) || feed.calendar,
      act: https(e.EventInSiteURL) || feed.calendar, actLabel: "Meeting page and agenda", source: `${feed.name} agendas`,
      localId: feed.id, countyId: feed.countyId || null, placeId: feed.placeId || null, townId: feed.townId || null, state: feed.state
    };
  });
}


// Which local feeds are due for a download, most out of date first. index: { feedId: { at, errAt } }.
const SYSTEMS = ["legistar", "granicus", "civicplus", "civicclerk"];
// A paused feed (its agenda system changed and the new one isn't readable yet) is never downloaded or fetched live.
// Residents are pointed to the government's official agendas instead. Pausing says nothing about whether meetings
// are happening; they are. It says only that Civic Accord can't list them automatically right now.
const isPaused = f => !!f.paused;
function pausedNotice(feed) {
  return { id: feed.id, name: feed.name, state: feed.state, url: https(feed.agendas) || https(feed.calendar) || null,
    text: `${feed.name}: automatic meeting updates aren't available right now. Meetings are still held; the county posts agendas on its official site.` };
}
// A connected feed that can't be loaded just now (its system is down or refusing requests). Nobody has to add or remove
// this: it's made fresh on each request that fails, and the meetings themselves take its place once the feed works.
// It says only what this site knows: its own list is missing, not whether meetings are scheduled.
const GOV = { county: "county", city: "city", town: "town", township: "township", school: "district" };
function unreachableNotice(feed) {
  return { id: feed.id, name: feed.name, state: feed.state, url: https(feed.agendas) || https(feed.calendar) || null,
    text: `${feed.name}: we can't load this meeting list right now. That doesn't mean there are no meetings. The ${GOV[feed.level] || "government"} posts them on its official calendar.` };
}
function dueLocal(index, now, feeds) {
  return feeds.filter(f => SYSTEMS.includes(f.system) && !isPaused(f))
    .map(f => ({ f, e: index[f.id] || {} }))
    .filter(({ e }) => !(e.errAt && now - e.errAt < LOCAL_RETRY))
    .filter(({ e }) => !e.at || now - e.at >= LOCAL_EVERY)
    .sort((a, b) => (a.e.at || 0) - (b.e.at || 0))
    .map(x => x.f);
}

// Download many feeds politely and quickly: a few at a time in all, and no more than two at a time from one agenda
// system, since one company runs each system for all its governments. If a system says "too many requests", nothing more
// is asked of it in this run. Nothing new is started once keepGoing() says stop; what's left goes first next time.
// one(feed) does the work and must not throw; it returns the error, if any.
const AT_ONCE = 6, PER_SYSTEM = 2;
async function downloadAll(feeds, one, keepGoing = () => true) {
  const waiting = [...feeds], running = {}, stopped = new Set();
  const next = () => { const i = waiting.findIndex(f => !stopped.has(f.system) && (running[f.system] || 0) < PER_SYSTEM); return i < 0 ? null : waiting.splice(i, 1)[0]; };
  await new Promise(resolve => {
    let active = 0;
    const fill = () => {
      while (active < AT_ONCE && keepGoing()) {
        const f = next(); if (!f) break;
        active++; running[f.system] = (running[f.system] || 0) + 1;
        Promise.resolve().then(() => one(f)).catch(e => e).then(e => { if (e && (e.status === 429 || e.busy)) stopped.add(f.system); active--; running[f.system]--; fill(); });
      }
      if (!active) resolve();
    };
    fill();
  });
}
// Saved lists are kept in one file per state, so a visit reads one file however many governments are connected.
const savedPath = st => `local/by-state/${st}.json`, INDEX = "local/index-2.json";
module.exports = { onHoliday, localMeetings, dueLocal, downloadAll, savedPath, INDEX, calledOff, parseCivicClerkEvents, isPaused, pausedNotice, unreachableNotice, parseGranicusFeed, parseCivicPlusPage, datesIn, SYSTEMS, LOCAL_EVERY, LOCAL_RETRY };
