// Work in progress, on a side branch only: checks candidate governments before any is proposed for the registry.
// Reads only the fixed list in registry/candidates.json. Never merged.
const { getJSON, getText } = require("./_shared");
const { parseCivicClerkEvents } = require("./_local");
const LIST = require("../registry/candidates.json");
const UA = { "User-Agent": "CivicAccord/1.0 (+https://civicaccord.org)" };
const day = (n, tz) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA", { timeZone: tz });
const M = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
async function text(u, ms = 9000) { const r = await fetch(u, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(String(r.status)); return { url: r.url, t: (await r.text()).slice(0, 1.5e6) }; }
async function portal(c) {
  const base = `https://${c.client}.api.civicclerk.com/v1/`, all = [];
  let url = `${base}Events?$filter=${encodeURIComponent(`startDateTime ge ${day(-30, c.tz)}T00:00:00Z and startDateTime le ${day(30, c.tz)}T23:59:59Z`)}&$orderby=${encodeURIComponent("startDateTime asc, eventName asc")}`;
  for (let i = 0; url && i < 12; i++) { const p = await getJSON(url); all.push(...p.value); const n = p["@odata.nextLink"]; url = n && n.startsWith(base) ? n : null; }
  const up = parseCivicClerkEvents(all, { ...c, name: c.cn }).sort((a, b) => a.meets.localeCompare(b.meets));
  const today = day(0, c.tz), withAg = all.filter(e => (e.publishedFiles || []).some(f => /^agenda$/i.test(f.type || "")));
  const main = e => /council|commission|supervis|board of|court|select|trustee|alder/i.test(e.eventName + " " + e.categoryName) ? 0 : 1;
  const pick = [...withAg.filter(e => e.startDateTime.slice(0, 10) >= today).sort((a, b) => main(a) - main(b)).slice(0, 1), ...withAg.filter(e => e.startDateTime.slice(0, 10) < today).sort((a, b) => main(a) - main(b) || b.startDateTime.localeCompare(a.startDateTime)).slice(0, 3)];
  const docs = [];
  for (const e of pick) {
    const f = e.publishedFiles.find(f => /^agenda$/i.test(f.type || "")), iso = e.startDateTime.slice(0, 10), [y, m, d] = iso.split("-").map(Number), hh = Number(e.startDateTime.slice(11, 13)), mm = e.startDateTime.slice(14, 16);
    try {
      let { t } = await text(`${base}Meetings/GetMeetingFileStream(fileId=${f.fileId},plainText=true)`, 12000);
      t = t.slice(0, 2e5).replace(/\\[rn]/g, " ").replace(/\s+/g, " ");
      const head = t.slice(0, 6000), who = head.toLowerCase().includes(c.cn.toLowerCase().replace(/ county$/, ""));
      const dateOk = new RegExp(`${M[m - 1].slice(0, 3)}[a-z]*\\.?\\s+0?${d}(st|nd|rd|th)?,?\\s+${y}|\\b0?${m}[/.-]0?${d}[/.-](${y}|${y % 100})\\b`, "i").test(head);
      const h12 = hh % 12 || 12, ap = hh < 12 ? "a" : "p";
      const timeOk = new RegExp(`\\b0?${h12}(:${mm}${mm === "00" ? "|" : ""})(:00)?\\s*${ap}\\.?\\s*m|\\b${String(hh).padStart(2, "0")}:${mm}\\b${hh === 12 && mm === "00" ? "|\\bnoon\\b" : ""}`, "i").test(head);
      const times = [...new Set((head.match(/\b\d{1,2}(:\d{2})?\s*[ap]\.?\s?m\b/gi) || []))].slice(0, 5);
      docs.push({ iso, at: e.startDateTime.slice(11, 16), name: String(e.eventName).slice(0, 50), id: e.id, dateOk, timeOk, who, times: timeOk ? undefined : times, len: t.length });
    } catch (x) { docs.push({ iso, name: String(e.eventName).slice(0, 50), err: x.message }); }
  }
  const best = docs.find(d => d.dateOk && d.timeOk && d.who) || null;
  return { n: all.length, up: up.length, first: up.slice(0, 3).map(i => i.title.replace(/, (\w{3})\w* (\d+), 20\d\d$/, " $1 $2") + " " + i.summary.replace(/^Meets at | local time/g, "")), best: best && `${best.name} ${best.iso} ${best.at} #${best.id}`, docs: best ? undefined : docs.map(d => d.err ? `${d.iso} ${d.err}` : `${d.name} ${d.iso} ${d.at} d${+d.dateOk}t${+d.timeOk}w${+d.who} len${d.len} ${(d.times || []).join("/")}`) };
}
const score = x => (/agenda/i.test(x) ? 4 : 0) + (/minutes/i.test(x) ? 2 : 0) + (/meeting/i.test(x) ? 2 : 0) + (/council|commissioners|board.of|supervisors|trustees|select.?board|clerk/i.test(x) ? 1 : 0);
async function site(c, start) {
  const seen = new Map(), want = new RegExp("\\b" + c.client + "\\.(portal\\.)?civicclerk\\.com", "i"), queue = [{ u: start, s: 9, d: 0 }];
  let host = null;
  while (queue.length && seen.size < 24) {
    queue.sort((a, b) => b.s - a.s || a.d - b.d);
    const batch = queue.splice(0, host ? 3 : 1);
    const got = await Promise.all(batch.map(async l => { seen.set(l.u, 1); try { return { l, p: await text(l.u) }; } catch (e) { seen.set(l.u, String(e.message).slice(0, 30)); if (!host) throw e; return null; } }));
    for (const g of got) {
      if (!g) continue;
      const { l, p } = g; host = host || new URL(p.url).hostname.replace(/^www\./, "");
      if (want.test(p.t) || want.test(p.url)) return { ok: p.url.split("#")[0], ...(want.test(p.url) ? { via: l.u, home: start } : {}) };
      if (l.d >= 3) continue;
      for (const m of p.t.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi)) {
        let u; try { u = new URL(m[1].replace(/&amp;/g, "&"), p.url); } catch (e) { continue; }
        u.hash = ""; const k = score(m[2].replace(/<[^>]+>/g, " ") + " " + u.pathname);
        if (!k || !/^https?:$/.test(u.protocol) || !u.hostname.endsWith(host) || /\.(pdf|docx?|jpg|png)$|calendar|news|DocumentCenter|ViewFile/i.test(u.pathname) || seen.has(u.href) || queue.some(q => q.u === u.href)) continue;
        queue.push({ u: u.href, s: k, d: l.d + 1 });
      }
    }
  }
  return { tried: [...seen.keys()].slice(0, 3) };
}
// The domains come from the federal registry of .gov names, or were found by search; www and bare forms are both tried.
let WD; async function sites(c) {
  const tried = []; WD = WD || wikidata(LIST).catch(() => ({})); c = { ...c, sites: [...new Set([...(c.sites || []), ...((await WD)[c.client] || [])])] };
  for (const s of c.sites || []) for (const u of s.includes("://www.") ? [s, s.replace("://www.", "://")] : [s]) {
    try { const r = await site(c, u); if (r.ok) return r; tried.push(...r.tried); break; } catch (e) { tried.push(u + " " + String(e.message).slice(0, 60)); }
  }
  return { tried };
}
// Reads every upcoming posted agenda (up to 7) and up to 4 recent ones, and reports each one whose date or start time differs.
async function deep(c) {
  const base = `https://${c.client}.api.civicclerk.com/v1/`, all = [];
  let url = `${base}Events?$filter=${encodeURIComponent(`startDateTime ge ${day(-30, c.tz)}T00:00:00Z and startDateTime le ${day(30, c.tz)}T23:59:59Z`)}&$orderby=${encodeURIComponent("startDateTime asc, eventName asc")}`;
  for (let i = 0; url && i < 12; i++) { const p = await getJSON(url); all.push(...p.value); const n = p["@odata.nextLink"]; url = n && n.startsWith(base) ? n : null; }
  const up = parseCivicClerkEvents(all, { ...c, name: c.cn }), ids = new Set(up.map(i => Number(i.id.split("-").pop()))), today = day(0, c.tz);
  const ag = all.filter(e => (e.publishedFiles || []).some(f => /^agenda$/i.test(f.type || "")));
  const pick = [...ag.filter(e => ids.has(e.id)).slice(0, 7), ...ag.filter(e => e.startDateTime.slice(0, 10) < today && !/cancel/i.test(e.eventName)).reverse().slice(0, 4)];
  let ok = 0, okUp = 0, blank = 0; const bad = [];
  for (const e of pick) {
    const f = e.publishedFiles.find(f => /^agenda$/i.test(f.type || "")), iso = e.startDateTime.slice(0, 10), [y, m, d] = iso.split("-").map(Number), hh = Number(e.startDateTime.slice(11, 13)), mm = e.startDateTime.slice(14, 16);
    try {
      let { t } = await text(`${base}Meetings/GetMeetingFileStream(fileId=${f.fileId},plainText=true)`, 12000);
      t = t.slice(0, 2e5).replace(/\\[rn]/g, " ").replace(/\s+/g, " "); if (t.length < 80) { blank++; continue; }
      const h12 = hh % 12 || 12, ap = hh < 12 ? "a" : "p", head = t.slice(0, 8000);
      const dateOk = new RegExp(`${M[m - 1].slice(0, 3)}[a-z]*\\.?\\s*0?${d}(st|nd|rd|th)?\\b|\\b0?${m}[/.-]0?${d}[/.-](${y}|${y % 100})\\b|\\b0?${d}(st|nd|rd|th)? (day )?(of )?${M[m - 1]}`, "i").test(head);
      const timeOk = new RegExp(`\\b0?${h12}\\s*(:\\s*${mm}${mm === "00" ? "|" : ""})(:00)?\\s*(\\(?${ap}\\.?\\s*m|o.clock)|\\b${String(hh).padStart(2, "0")}:?${mm}\\b${hh === 12 && mm === "00" ? "|\\bnoon\\b" : ""}`, "i").test(head);
      if (dateOk && timeOk) { ok++; if (ids.has(e.id)) okUp++; continue; }
      const times = [...new Set(head.match(/\b\d{1,2}(:\d{2})?\s*[ap]\.?\s?m\b/gi) || [])].slice(0, 4), dates = [...new Set(head.match(/\b(Jan|Feb|Nov|Dec)[a-z]*\.? \d{1,2},? 20\d\d/gi) || [])].slice(0, 3);
      bad.push(`${ids.has(e.id) ? "UP " : ""}${String(e.eventName).slice(0, 45)} ${iso} ${e.startDateTime.slice(11, 16)} #${e.id}: ${dateOk ? "" : "DATE " + dates.join("/")} ${timeOk ? "" : "TIME " + times.join("/")}`);
    } catch (x) { blank++; }
  }
  const odd = up.filter(i => /(11:59 PM|at 1[12](:00)? ?AM? midnight|at 12:\d\d AM|at [1-5]:\d\d AM|at 1[01]:\d\d PM)|gives a different/.test(i.summary) || /\btest\b|FY ?\d|project|template|placeholder|\bfiles?\b|office closed|holiday|party|training|event\b/i.test(i.title)).slice(0, 6).map(i => i.title + " " + i.summary.slice(0, 26));
  return { up: up.length, withAg: ag.filter(e => ids.has(e.id)).length, ok, okUp, blank, bad: bad.length ? bad : undefined, odd: odd.length ? odd : undefined };
}
async function peek(pair) {
  const [client, id] = pair.split(":"); if (!LIST.some(c => c.client === client) || !/^\d+$/.test(id)) return null;
  const base = `https://${client}.api.civicclerk.com/v1/`, e = await getJSON(`${base}Events/${id}`), f = (e.publishedFiles || []).find(f => /^agenda$/i.test(f.type || ""));
  let { t } = await text(`${base}Meetings/GetMeetingFileStream(fileId=${f.fileId},plainText=true)`, 12000);
  t = t.replace(/\\[rn]/g, " ").replace(/\s+/g, " ").slice(0, 30000);
  const bits = [...t.matchAll(/.{0,60}\b\d{1,2}(:\d\d)?\s*([ap]\.?\s?m\b).{0,40}|.{0,60}\b\d{1,2}:\d\d\b.{0,40}/gi)].slice(0, 5).map(m => m[0]);
  return { at: e.startDateTime.slice(0, 16), name: e.eventName, head: t.slice(0, 260), bits };
}
async function titles(c) {
  const { localMeetings } = require("./_local"), items = await localMeetings(c, getJSON, null), by = new Map();
  for (const i of items) { const [, body, d] = /^(.*), \w+ (\d+), \d{4}$/.exec(i.title), h = (/at (.*?) local/.exec(i.summary) || [])[1] || "?", k = body.slice(0, 70); const note = /different|holiday/.test(i.summary) ? "!" : ""; by.set(k, (by.get(k) || "") + ` ${d}${note}@${h.replace(":00", "").replace(" ", "")}`); }
  return [...by].map(([k, v]) => k + v);
}
// Official websites as Wikidata lists them (open data), by Census code. A lead only: the site itself must link to the portal.
async function wikidata(list) {
  const code = c => c.countyId || (c.placeId ? c.placeId.slice(0, 2) + "-" + c.placeId.slice(2) : c.townId.slice(0, 2) + "-" + c.townId.slice(5)), out = {};
  for (const [prop, part] of [["P882", list.filter(c => c.countyId)], ["P774", list.filter(c => !c.countyId)]]) for (let i = 0; i < part.length; i += 80) {
    const q = `SELECT ?c ?w WHERE { VALUES ?c { ${part.slice(i, i + 80).map(c => JSON.stringify(code(c))).join(" ")} } ?x wdt:${prop} ?c ; wdt:P856 ?w }`;
    const r = await fetch("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(q), { headers: { ...UA, Accept: "application/sparql-results+json" }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error("wikidata " + r.status);
    for (const b of (await r.json()).results.bindings) { const c = part.find(c => code(c) === b.c.value); (out[c.client] = out[c.client] || []).push(b.w.value); }
  }
  return out;
}
// CivicPlus: opens each survey address, follows it to the government's own site, and keeps only sites on a .gov name the
// federal registry lists for a city or county.
const GOVS = () => require("../registry/gov.json");
async function agendaCenter([slug, dom]) {
  let r, err; for (const h of dom.split(".").length === 2 ? ["www." + dom, dom] : [dom]) { try { r = await text(`https://${h}/AgendaCenter`, 12000); break; } catch (e) { err = e; if (/^\d{3}$/.test(e.message)) break; } }
  if (!r) throw err;
  const host = new URL(r.url).hostname.toLowerCase();
  if (!/\/AgendaCenter/i.test(r.url) || !/civicplus|civicengage/i.test(r.t)) return { why: "not CivicPlus" };
  return { host, g: GOVS()[dom], ...readCenter(r.t) };
}
function readCenter(t) {
  const now = new Date().toISOString().slice(0, 10), lo = new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10), hi = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), up = [], past = []; let bad = 0, same = 0;
  for (const sec of t.split(/<div[^>]+class="[^"]*\blisting\b[^"]*"/).slice(1)) {
    const body = ((sec.match(/<h2[^>]*>([\s\S]*?)<\/h2>/) || [])[1] || "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
    for (const r of sec.matchAll(/<a[^>]+id="(\d{8})-(\d+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const iso = `${r[1].slice(4)}-${r[1].slice(0, 2)}-${r[1].slice(2, 4)}`; if (iso < lo || iso > hi) continue;
      const ti = r[3].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), dm = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2}),? (20\d\d)/i.exec(ti) || null, nm = /\b(\d{1,2})[-\/.](\d{1,2})[-\/.](20)?(\d\d)\b/.exec(ti);
      const p = n => String(n).padStart(2, "0"), own = dm ? `${dm[3]}-${p(M.findIndex(x => x.slice(0, 3).toLowerCase() === dm[1].toLowerCase()) + 1)}-${p(dm[2])}` : nm ? `20${nm[4]}-${p(nm[1])}-${p(nm[2])}` : null;
      const x = { iso, id: `${r[1]}-${r[2]}`, body, ti, own }; if (own) own === iso ? same++ : bad++;
      (iso >= now ? up : past).push(x);
    }
  }
  return { up, past, same, bad };
}
// CivicPlus, in full: the list as the site would show it, checked against each posted agenda's own words.
const { parseCivicPlusPage, datesIn } = require("./_local"), { pdfText } = require("../lib/pdftext");
const plain = h => h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'");
async function agendaText(u) {
  const r = await fetch(u, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(String(r.status));
  const b = Buffer.from(await r.arrayBuffer()), isPdf = b.slice(0, 5).toString("latin1") === "%PDF-";
  return { t: (isPdf ? pdfText(b) : b.slice(0, 4).toString("latin1") === "PK\x03\x04" ? docx(b) : /html/i.test(r.headers.get("content-type") || "") ? plain(b.toString("utf8")) : "").replace(/\s+/g, " ").trim().slice(0, 6000), kind: isPdf ? "pdf" : (r.headers.get("content-type") || "?").slice(0, 20) };
}
const zlib = require("zlib");
function docx(b) { // the words of a Word file: the document.xml entry of the zip
  for (let i = b.indexOf("PK\x01\x02", 0, "latin1"); i >= 0; i = b.indexOf("PK\x01\x02", i + 4, "latin1")) {
    const n = b.readUInt16LE(i + 28), name = b.slice(i + 46, i + 46 + n).toString("latin1"); if (name !== "word/document.xml") continue;
    const size = b.readUInt32LE(i + 20), at = b.readUInt32LE(i + 42), st = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), d = b.slice(st, st + size), x = (b.readUInt16LE(i + 10) === 8 ? zlib.inflateRawSync(d) : d).toString("utf8");
    return x.replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");
  } return "";
}
async function robots(host) { // may a program with no rule of its own read /AgendaCenter?
  let t; try { t = (await text(`https://${host}/robots.txt`, 8000)).t; } catch (e) { return /^4\d\d$/.test(e.message) ? "none" : "?" + String(e.message).slice(0, 8); }
  if (/<html/i.test(t.slice(0, 500))) return "none"; const groups = []; let cur = null, last = "";
  for (const l of t.split(/\r?\n/)) { const m = /^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*(#.*)?$/.exec(l); if (!m) continue; const k = m[1].toLowerCase(); if (k === "user-agent") { if (last !== "user-agent") groups.push(cur = { ua: [], r: [] }); cur.ua.push(m[2].toLowerCase()); } else if (cur && (k === "disallow" || k === "allow") && m[2]) cur.r.push([k, m[2]]); last = k; }
  const g = groups.filter(g => g.ua.some(u => u === "*" || u === "civicaccord")); let best = ["allow", ""];
  for (const x of g) for (const [k, p] of x.r) { const re = new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"), "i"); if (["/AgendaCenter", "/AgendaCenter/ViewFile/Agenda/_01042027-1"].some(q => re.test(q)) && p.length > best[1].length) best = [k, p]; }
  return best[0] === "allow" ? "ok" : "NO " + best[1];
}
const FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function allDates(t) { // dates in running text, spaces inside words forgiven
  const out = datesIn(t); const s = t.replace(/\s+/g, "");
  for (const m of s.matchAll(/(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Dec|Nov)\.?(\d{1,2})(?:st|nd|rd|th)?,?(20\d\d)/gi)) out.push(`${m[3]}-${String(FULL.findIndex(x => x.slice(0, 3).toLowerCase() === m[1].slice(0, 3).toLowerCase()) + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`);
  return [...new Set(out)];
}
async function cpDeep([slug, dom]) {
  let r, err; for (const h of dom.split(".").length === 2 ? ["www." + dom, dom] : [dom]) { try { r = await text(`https://${h}/AgendaCenter`, 12000); break; } catch (e) { err = e; if (/^\d{3}$/.test(e.message)) break; } }
  if (!r) return { why: String(err.message).slice(0, 24) };
  const host = new URL(r.url).hostname.toLowerCase(); if (!/\/AgendaCenter/i.test(r.url) || !/civicplus|civicengage/i.test(r.t)) return { why: "not CivicPlus" };
  const items = parseCivicPlusPage(r.t, { id: "x", host, tz: "America/New_York" }); if (!items.length) return { why: "none upcoming" };
  const main = x => /council|commissioners|board of|supervisors|trustees|select|alder|commission meeting|court/i.test(x.title) && !/zoning|adjust|appeal|review|planning/i.test(x.title) ? 0 : 1;
  let doc = 0, title = 0, sys = 0, unread = 0, times = 0; const bad = [], samp = [], shown = [...items].sort((a, b) => main(a) - main(b) || a.meets.localeCompare(b.meets)), kinds = {};
  await Promise.all([0, 1, 2].map(async k => { for (let i = k; i < Math.min(shown.length, 6); i += 3) { const x = shown[i], td = datesIn(x.title.replace(/, \w+ \d+, \d{4}$/, "")); let a = null; try { a = await agendaText(x.read); } catch (e) { a = { t: "", kind: "err " + String(e.message).slice(0, 12) }; }
    const ds = allDates(a.t), named = x.title.replace(/, \w+ \d+, \d{4}$/, "").slice(0, 60), tm = [...new Set((a.t.slice(0, 1500).match(/\b\d{1,2}(:\s?\d\d)?\s*[ap]\.?\s?m\b/gi) || []))].slice(0, 2).join("/");
    if (a.t.length < 60) { unread++; kinds[a.kind] = 1; } if (ds.includes(x.meets)) { doc++; if (tm) times++; if (!samp.length || main(x) === 0 && !samp[0].m) samp.unshift({ m: main(x) === 0, s: `${named} ${x.meets.slice(5)} ${tm}` }); }
    else if (td.includes(x.meets)) title++; else sys++;
    if (/different date/.test(x.summary)) bad.push(`TITLE ${named} listed ${x.meets.slice(5)}`); if (ds.length && !ds.includes(x.meets)) bad.push(`DOC ${named} listed ${x.meets.slice(5)} doc ${ds.slice(0, 3).join(",")}`); } }));
  for (const x of shown.slice(6)) if (/different date/.test(x.summary)) bad.push(`TITLE ${x.title.slice(0, 60)} listed ${x.meets.slice(5)}`);
  const c = readCenter(r.t), isMain = x => /council|commissioners|board of (the )?(alder|select|supervis|trustee|mayor)|supervisors|trustees|select ?board|alder|(city|town|county|village|borough|township) (commission|board)|commissioners. court|legislature/i.test(x.body + " " + x.ti) && !/zoning|adjust|appeal|review|planning|library|school|aging|arts|cultur|youth/i.test(x.body), mainN = [...c.up, ...c.past].filter(isMain);
  return { row: [slug, host, (mainN.length ? "M" + mainN.length : "M0"), await robots(host), items.length, `d${doc}t${title}s${sys}u${unread}`, Object.keys(kinds).join("+"), (samp[0] || {}).s || shown[0].title.slice(0, 50)].join("|"), bad: bad.length ? bad : undefined };
}
module.exports = async (req, res) => {
  if (req.query.b3) { // every new entry, read exactly as the site reads it
    const { localMeetings } = require("./_local"), { getText } = require("./_shared"), a = Number(req.query.b3) - 1, F = require("../registry/local-feeds.json").feeds.slice(138).slice(a, a + 70), r = { ok: 0, items: 0, zero: [], err: {}, odd: [], n: {}, slow: [] }; let i = 0;
    await Promise.all(Array.from({ length: 10 }, async () => { while (i < F.length) { const f = F[i++], t0 = Date.now(); try {
      const its = await localMeetings(f, getJSON, u => getText(u, 15000)); r.ok++; r.items += its.length; r.n[f.id] = its.length; if (!its.length) r.zero.push(f.id); if (Date.now() - t0 > 6000) r.slow.push(f.id + " " + (Date.now() - t0));
      const ids = new Set(its.map(x => x.id)); if (ids.size !== its.length) r.odd.push(f.id + " DUP IDS");
      for (const x of its) if (/different|wrong|holiday/.test(x.summary) || /\b(TEST|cancel|schedule|quorum|closed|draft|template|notice of|minutes|tentative)\b/i.test(x.title) || x.title.length > 170) r.odd.push(f.id + ": " + x.title.slice(0, 130) + (/(different|wrong|holiday)/.test(x.summary) ? " ##" + RegExp.$1 : ""));
    } catch (e) { r.err[f.id] = String(e.message).slice(0, 60); } } }));
    res.setHeader("Cache-Control", "no-store"); return res.status(200).json(r);
  }
  if (req.query.sub) { // county subdivisions from the Census Bureau's own map service: ST:Name,ST:Name
    const base = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer", out = {}, L = (await getJSON(base + "?f=json")).layers, id = (L.find(l => /^County Subdivisions$/i.test(l.name)) || {}).id; out.layer = [id, L.slice(0, 6).map(l => l.id + l.name).join("|")];
    for (const q of String(req.query.sub).split(",")) { const [st, n] = q.split(":"); try { const j = await getJSON(`${base}/${id}/query?f=json&returnGeometry=false&outFields=GEOID,NAME,FUNCSTAT&where=${encodeURIComponent(`STATE='${st}' AND BASENAME='${n.replace(/_/g, " ")}'`)}`); out[q] = (j.features || []).map(f => Object.values(f.attributes).join(" ")); } catch (e) { out[q] = e.message; } }
    return res.status(200).json(out);
  }
  if (req.query.ev) { // for named governments: which governing-body agendas are posted, and the full wording of any clash
    const N = require("../registry/cp.json"), out = {}, want = String(req.query.ev).split(","); let i = 0;
    await Promise.all([0, 1, 2, 3, 4, 5].map(async () => { while (i < want.length) { const w = want[i++], n = N.find(x => x[0] === w); if (!n) continue; try {
      const r = await text(`https://${n[1].split(".").length === 2 ? "www." : ""}${n[1]}/AgendaCenter`, 12000), host = new URL(r.url).hostname, c = readCenter(r.t), items = parseCivicPlusPage(r.t, { id: "x", host, tz: "America/New_York" });
      const isMain = x => /council|commissioners|board of (the )?(alder|select|supervis|trustee|mayor|director|manager)|supervisors|trustees|select ?board|alder|(city|town|county|village|borough|township) (commission|board)|commissioners. court|legislature|commission meeting/i.test(x.body + " " + x.ti) && !/zoning|adjust|appeal|review|planning|library|school|aging|arts|cultur|youth/i.test(x.body);
      const e = { gov: [...c.up, ...c.past].filter(isMain).slice(0, 4).map(x => `${x.iso.slice(5)} ${x.body.slice(0, 40)}: ${x.ti.slice(0, 50)}`), clash: [] };
      for (const x of items) { let ds = []; if (/different date/.test(x.summary)) e.clash.push("T " + x.title.slice(0, 160) + " [" + x.meets + "]"); if (items.indexOf(x) < 14) { try { const a = await agendaText(x.read); ds = allDates(a.t); if (ds.length && !ds.includes(x.meets)) e.clash.push(`D ${x.title.slice(0, 70)} [${x.meets}] ` + a.t.slice(0, 260)); } catch (err) {} } }
      out[w] = e; } catch (e) { out[w] = e.message; } } }));
    res.setHeader("Cache-Control", "no-store"); return res.status(200).json(out);
  }
  if (req.query.cpd) {
    const N = require("../registry/cp.json"), a = Number(req.query.cpd) - 1, part = req.query.only ? N.filter(x => String(req.query.only).split(",").includes(x[0])) : N.slice(a, a + 100), why = {}, rows = [], bad = {}; let i = 0;
    await Promise.all(Array.from({ length: 12 }, async () => { while (i < part.length) { const n = part[i++]; let r; try { r = await cpDeep(n); } catch (e) { r = { why: "ERR " + String(e.message).slice(0, 40) }; } if (r.why) { why[r.why] = (why[r.why] || 0) + 1; continue; } rows.push(r.row); if (r.bad) bad[n[0]] = r.bad; } }));
    res.setHeader("Cache-Control", "no-store"); return res.status(200).json({ why, rows, bad });
  }
  if (process.env.VERCEL_ENV === "production") return res.status(404).json({});
  if (req.query.peek) { const r = {}; for (const p of String(req.query.peek).split(",").slice(0, 14)) try { r[p] = await peek(p); } catch (e) { r[p] = e.message; } res.setHeader("Cache-Control", "no-store"); return res.status(200).json(r); }
  if (req.query.skips) {
    const F = require("../registry/local-feeds.json").feeds.slice(0, 38).filter(f => f.system === "civicclerk").concat(require("../registry/local-feeds.json").feeds.filter(f => f.client === "dewittny")), r = {}; let i = 0;
    await Promise.all([0, 1, 2].map(async () => { while (i < F.length) { const f = F[i++]; try {
      const all = []; let url = `https://${f.client}.api.civicclerk.com/v1/Events?$filter=${encodeURIComponent(`startDateTime ge ${day(0, f.tz)}T00:00:00Z and startDateTime le ${day(30, f.tz)}T23:59:59Z`)}&$orderby=${encodeURIComponent("startDateTime asc, eventName asc")}`;
      for (let k = 0; url && k < 8; k++) { const p = await getJSON(url); all.push(...p.value); url = p["@odata.nextLink"]; }
      const kept = parseCivicClerkEvents(all, f), ids = new Set(kept.map(x => Number(x.id.split("-").pop())));
      r[f.id] = [all.length, kept.length, ...all.filter(e => !ids.has(e.id)).map(e => JSON.stringify(e.eventName) + " " + e.startDateTime.slice(5, 16) + (e.isDeleted ? " deleted" : ""))];
      if (f.client === "dewittny") r.dw = all.filter(e => /department/i.test(e.eventName)).map(e => [...String(e.eventName)].map(c => c.charCodeAt(0)).join(" "));
    } catch (e) { r[f.id] = e.message; } } }));
    return res.status(200).json(r);
  }
  if (req.query.text) { // the words of a fixed public page, to read its terms in full; or the parts of a portal page around a word
    const U = { cp: "https://www.nevadamo.gov/AgendaCenter", cc: "https://mauicounty.api.civicclerk.com/v1/Events?$top=1", terms: "https://www.escribemeetings.com/terms-of-use/", privacy: "https://www.escribemeetings.com/privacy-policy/", cape: "https://pub-capecoral.escribemeetings.com/", clark: "https://pub-clarkcounty.escribemeetings.com/", ottawa: "https://pub-ottawa.escribemeetings.com/", demo: "https://epublishing.escribemeetings.com/" }[req.query.text];
    const r = await fetch(U, { headers: UA, signal: AbortSignal.timeout(20000) }), t = await r.text(), w = t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&#8217;/g, "'").replace(/\s+/g, " ");
    res.setHeader("Cache-Control", "no-store");
    if (req.query.q) return res.status(200).json([r.status, t.length, ...t.matchAll(new RegExp(req.query.q, "gi"))].slice(0, +req.query.n || 6).map(m => typeof m === "number" ? m : t.slice(Math.max(0, m.index - 200), m.index + (+req.query.len || 600))));
    const at = +req.query.at || Math.max(0, w.search(/THIS PAGE OUTLINES|Effective|robots|scrap/i) - 200); return res.status(200).send(w.length + " " + w.slice(at, at + 9000));
  }
  if (req.query.iq) { // IQM2: what each site's robots.txt says; then, one request per site, its legal notice or its calendar feed
    const T = { robots: ["reynoldsburgcityoh", "atlantacityga", "brookhavencityga", "columbiacitysc", "hobokennj"].map(h => `https://${h}.iqm2.com/robots.txt`), legal: ["https://reynoldsburgcityoh.iqm2.com/Citizens/LegalNotice.aspx"], rss: ["https://reynoldsburgcityoh.iqm2.com/Services/RSS.aspx?Feed=Calendar"] }[req.query.iq], out = {};
    await Promise.all(T.map(async u => { try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) }), t = await r.text(); out[u] = { s: r.status, url: r.url, type: r.headers.get("content-type"), len: t.length, text: (/html/i.test(r.headers.get("content-type") || "") ? t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") : t).slice(0, 5000) }; } catch (e) { out[u] = String(e.message).slice(0, 90); } }));
    res.setHeader("Cache-Control", "no-store"); return res.status(200).json(out);
  }
  if (req.query.rey === "site") { // where the city's own pages send people for agendas
    const out = {}; await Promise.all(["https://www.reynoldsburg.gov/", "https://www.reynoldsburg.gov/307/Agendas-Meetings", "https://www.reynoldsburg.gov/256/City-Council", "https://www.reynoldsburg.gov/Faq.aspx?QID=143", "https://www.reynoldsburg.gov/sitemap", "https://www.reynoldsburg.gov/AgendaCenter"].map(async u => { try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(15000) }), t = await r.text(); out[u] = { s: r.status, url: r.url, hits: [...new Set([...t.matchAll(/[\s\S]{0,500}(civicclerk|iqm2)[\s\S]{0,120}/gi)].map(m => m[0].replace(/\s+/g, " ").trim()))].slice(0, 6) }; } catch (e) { out[u] = e.message; } }));
    res.setHeader("Cache-Control", "no-store"); return res.status(200).json(out);
  }
  if (req.query.rey === "deep") { const c = { client: "reynoldsburgoh", cn: "City of Reynoldsburg", name: "City of Reynoldsburg", state: "OH", id: "oh-reynoldsburg", level: "city", placeId: "3966390", system: "civicclerk", tz: "America/New_York", calendar: "https://reynoldsburgoh.portal.civicclerk.com/" }, r = { deep: await deep(c), titles: await titles(c), heads: {} };
    for (const id of [5793, 5813, 5803]) { const { t } = await text(`https://reynoldsburgoh.api.civicclerk.com/v1/Meetings/GetMeetingFileStream(fileId=${id},plainText=true)`, 12000); r.heads[id] = t.replace(/\\[rn]/g, " ").replace(/\s+/g, " ").slice(0, 350); }
    res.setHeader("Cache-Control", "no-store"); return res.status(200).json(r); }
  if (req.query.rey) { // one CivicClerk government not connected yet: every entry in a window, as its public list gives it
    const c = { rey: "reynoldsburgoh" }[req.query.rey]; if (!c) return res.status(400).end();
    const u = `https://${c}.api.civicclerk.com/v1/Events?$filter=startDateTime ge 2026-11-20T00:00:00Z and startDateTime le 2027-03-01T00:00:00Z&$orderby=startDateTime`.replace(/ /g, "%20"), all = []; let n = u;
    try { for (let k = 0; n && k < 8; k++) { const j = await getJSON(n); all.push(...(j.value || [])); n = j["@odata.nextLink"]; } } catch (e) { return res.status(200).json({ error: e.message, got: all.length }); }
    res.setHeader("Cache-Control", "no-store"); return res.status(200).json({ n: all.length, first: all[0], list: all.map(e => [e.id, e.eventDate || e.startDateTime, e.eventName, e.eventCategoryName || e.categoryName, e.isPublished, (e.publishedFiles || []).map(f => f.type + ":" + f.fileId).join(" ")]) });
  }
  if (req.query.see) { // one state's local lists on the public site: which load, and a government's meetings
    const r = await fetch(`https://civicaccord.org/api/open?state=${String(req.query.see).slice(0, 2)}`, { headers: UA, signal: AbortSignal.timeout(50000) }), d = await r.json(), g = String(req.query.g || "");
    res.setHeader("Cache-Control", "no-store"); return res.status(200).json({ cache: r.headers.get("x-vercel-cache"), age: r.headers.get("age"), at: new Date().toISOString(), unavailable: d.unavailable.map(x => x.id), errors: d.errors, listed: d.local.map ? d.local.map(x => x.id).filter(i => !g || i === g) : null, src: d.sources.filter(x => /public meetings/.test(x.label)).map(x => [x.label.split(":")[0], x.count, x.at]), items: d.items.filter(x => x.localId === g).map(x => [x.title, x.summary, x.url]) });
  }
  if (req.query.look) { // status, headers and start of a few fixed public pages, to learn what a system allows
    const H = ["pub-orinda", "pub-capecoral", "pub-clarkcounty", "pub-abilene", "pub-ottawa", "pub-hamilton", "pub-london", "epublishing"].map(h => h + ".escribemeetings.com"), P = { robots: "/robots.txt", home: "/" }, out = {};
    const T = req.query.look === "vendor" ? ["https://www.escribemeetings.com/robots.txt", "https://www.escribemeetings.com/", "https://www.escribemeetings.com/terms-of-use/", "https://www.escribemeetings.com/terms-of-service/", "https://www.escribemeetings.com/privacy-policy/"] : H.map(h => `https://${h}${P[req.query.look] || "/"}`);
    await Promise.all(T.map(async u => { try { const r = await fetch(u, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(12000) }), t = await r.text(); const words = t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      out[u] = { s: r.status, url: r.url === u ? undefined : r.url, server: r.headers.get("server"), type: r.headers.get("content-type"), len: t.length, start: (/robots/.test(u) ? t : words).slice(0, req.query.look === "robots" ? 500 : 350), legal: [...t.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi)].map(m => [m[2].replace(/<[^>]+>/g, " ").trim(), m[1]]).filter(x => /term|condition|legal|privacy|policy|disclaim|copyright|api|open data|rss|ical|subscribe/i.test(x.join(" "))).slice(0, 8) }; } catch (e) { out[u] = String(e.message).slice(0, 80); } }));
    res.setHeader("Cache-Control", "no-store"); return res.status(200).json(out);
  }
  if (req.query.live2) { // counts on the public site, by government: a = the first 138, b = the 207 added
    const F = require("../registry/local-feeds.json").feeds, S = [...new Set(F.map(f => f.state))], r = { a: {}, b: {}, aMeet: 0, bMeet: 0, missing: [], unavailable: [], errors: [], slow: [], oldest: null, dewitt: [], gone: [] }; let i = 0;
    await Promise.all([0, 1, 2].map(async () => { while (i < S.length) { const st = S[i++], t0 = Date.now(); try {
      const d = await (await fetch("https://civicaccord.org/api/open?state=" + st, { headers: UA, signal: AbortSignal.timeout(40000) })).json(); if (Date.now() - t0 > 5000) r.slow.push(st + (Date.now() - t0));
      const un = (d.unavailable || []).map(x => x.id), here = new Set((d.local || []).map(l => l.id)); r.unavailable.push(...un); r.errors.push(...(d.errors || []).map(e => st + ": " + String(e.label || JSON.stringify(e)).slice(0, 80)));
      F.forEach((f, k) => { if (f.state !== st) return; if (!here.has(f.id)) return void r.missing.push(f.id); const n = d.items.filter(x => x.localId === f.id).length, g = k < 138 ? "a" : "b", src = (d.sources || []).find(x => x.label.startsWith(f.name + ":")); if (!un.includes(f.id)) { r[g][f.id] = n; r[g + "Meet"] += n; if (src && (!r.oldest || src.at < r.oldest)) r.oldest = src.at; if (src) { const h = String(src.at).slice(11, 16); (r.when = r.when || {})[h] = (r.when[h] || 0) + 1; if (f.id === 'ny-de-witt') r.dewittAt = src.at; } } });
      if (st === "NY") r.dewitt = d.items.filter(x => x.localId === "ny-de-witt").map(x => x.title);
    } catch (e) { r.errors.push(st + " " + e.message); } } }));
    r.aLoaded = Object.keys(r.a).length; r.bLoaded = Object.keys(r.b).length; r.bZero = Object.keys(r.b).filter(k => !r.b[k]); r.missingN = r.missing.length; if (r.missing.length > 20) r.missing = r.missing.slice(0, 5); if (!req.query.full) delete r.b; r.at = new Date().toISOString();
    res.setHeader("Cache-Control", "no-store"); return res.status(200).json(r);
  }
  if (req.query.live) {
    const F = require("../registry/local-feeds.json").feeds, S = [...new Set(F.map(f => f.state))], r = { ok: 0, zero: [], missing: [], errors: [], unavailable: [], items: 0, odd: [], ages: {} }, by = {}; let i = 0;
    await Promise.all([0, 1, 2].map(async () => { while (i < S.length) { const st = S[i++]; try {
      const d = await (await fetch("https://civicaccord.org/api/open?state=" + st, { headers: UA, signal: AbortSignal.timeout(30000) })).json();
      const un = (d.unavailable || []).map(x => x.id); r.unavailable.push(...un); r.errors.push(...(d.errors || []).map(e => st + ": " + String(e.label || JSON.stringify(e)).slice(0, 90)));
      for (const f of F.filter(f => f.state === st)) { if (un.includes(f.id)) continue; const its = d.items.filter(x => x.localId === f.id), src = (d.sources || []).find(x => x.label.startsWith(f.name + ":")); r.items += its.length; by[f.id] = its.length;
        if (!(d.local || []).some(l => l.id === f.id) || !src) r.missing.push(f.id); else { r.ok++; if (!its.length) r.zero.push(f.id); const h = String(src.at).slice(11, 15) + "x"; r.ages[h] = (r.ages[h] || 0) + 1; }
        for (const x of its) if (/\bTEST\b|^(audit )?FY ?\d|holiday|11:59 PM|not public|executive session|closed|\bno (meeting|session)|resched|project/i.test(x.title + x.summary.replace("federal holiday",""))) r.odd.push(f.id + " " + x.title + " | " + x.summary.slice(-70)); }
    } catch (e) { r.errors.push(st + " " + e.message); } } }));
    r.odd = r.odd.length > 12 ? [r.odd.length, ...r.odd.slice(0, 12)] : r.odd; r.first38 = Object.fromEntries(F.slice(0, 38).map(f => [f.id, by[f.id]])); res.setHeader("Cache-Control", "no-store"); return res.status(200).json(r);
  }
  if (req.query.wd) { res.setHeader("Cache-Control", "no-store"); try { return res.status(200).json(await wikidata(LIST)); } catch (e) { return res.status(200).json({ err: e.message }); } }
  if (req.query.cp) {
    const N = require("../registry/cp.json"), a = Number(req.query.cp) - 1, part = N.slice(a, a + 100), why = {}, rows = []; let i = 0;
    await Promise.all(Array.from({ length: 14 }, async () => { while (i < part.length) { const n = part[i++]; let r; try { r = await agendaCenter(n); } catch (e) { r = { why: String(e.message).slice(0, 24) }; }
      if (r.why) { why[r.why] = (why[r.why] || 0) + 1; continue; }
      const main = x => /council|commissioners|board of|supervisors|trustees|select|alder|city commission|county commission|court/i.test(x.body) && !/zoning|adjust|appeal|review|planning/i.test(x.body), mu = r.up.filter(main);
      if (!r.up.length) { why["none upcoming"] = (why["none upcoming"] || 0) + 1; continue; }
      rows.push([n[0], r.host, r.g[0], r.g[1], r.up.length, mu.length, r.past.length, `${r.same}/${r.bad}`, (mu[0] || r.up[0]).iso.slice(5) + " " + (mu[0] || r.up[0]).ti.slice(0, 50)].join("|")); } }));
    res.setHeader("Cache-Control", "no-store"); return res.status(200).json({ why, rows });
  }
  if (req.query.titles) { const F = require("../registry/local-feeds.json").feeds.slice(38), a = Number(req.query.titles) - 1, part = F.slice(a, a + 25), r = {}; let i = 0; await Promise.all([0, 1, 2].map(async () => { while (i < part.length) { const c = part[i++]; try { r[c.client] = await titles(c); } catch (e) { r[c.client] = e.message; } } })); return res.status(200).json(r); }
  const q = req.query, from = Number(q.from) || 0, n = Math.min(Number(q.n) || 12, 30), part = q.only ? LIST.filter(c => String(q.only).split(",").includes(c.client)) : LIST.slice(from, from + n), out = {};
  let i = 0; await Promise.all(Array.from({ length: q.mode === "site" ? 6 : 3 }, async () => { while (i < part.length) { const c = part[i++]; try { out[c.client] = q.mode === "site" ? await sites(c) : q.mode === "deep" ? await deep(c) : await portal(c); } catch (e) { out[c.client] = { err: String(e.message).slice(0, 120) }; } } }));
  res.setHeader("Cache-Control", "no-store"); res.status(200).json(out);
};
