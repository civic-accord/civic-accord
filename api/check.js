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
  const pick = [...withAg.filter(e => e.startDateTime.slice(0, 10) >= today).sort((a, b) => main(a) - main(b)).slice(0, 2), ...withAg.filter(e => e.startDateTime.slice(0, 10) < today).sort((a, b) => main(a) - main(b) || b.startDateTime.localeCompare(a.startDateTime)).slice(0, 2)].slice(0, 3);
  const docs = [];
  for (const e of pick) {
    const f = e.publishedFiles.find(f => /^agenda$/i.test(f.type || "")), iso = e.startDateTime.slice(0, 10), [y, m, d] = iso.split("-").map(Number), hh = Number(e.startDateTime.slice(11, 13)), mm = e.startDateTime.slice(14, 16);
    try {
      let { t } = await text(`${base}Meetings/GetMeetingFileStream(fileId=${f.fileId},plainText=true)`, 12000);
      t = t.slice(0, 2e5).replace(/\\[rn]/g, " ").replace(/\s+/g, " ");
      const head = t.slice(0, 6000);
      const dateOk = new RegExp(`${M[m - 1].slice(0, 3)}[a-z]*\\.?\\s+0?${d}(st|nd|rd|th)?,?\\s+${y}|\\b0?${m}[/.-]0?${d}[/.-](${y}|${y % 100})\\b`, "i").test(head);
      const h12 = hh % 12 || 12, ap = hh < 12 ? "a" : "p";
      const timeOk = new RegExp(`\\b0?${h12}(:${mm}${mm === "00" ? "|" : ""})(:00)?\\s*${ap}\\.?\\s*m|\\b${String(hh).padStart(2, "0")}:${mm}\\b${hh === 12 && mm === "00" ? "|\\bnoon\\b" : ""}`, "i").test(head);
      const times = [...new Set((head.match(/\b\d{1,2}(:\d{2})?\s*[ap]\.?\s?m\b/gi) || []))].slice(0, 5);
      docs.push({ iso, at: e.startDateTime.slice(11, 16), name: String(e.eventName).slice(0, 50), id: e.id, dateOk, timeOk, times: timeOk ? undefined : times, len: t.length });
    } catch (x) { docs.push({ iso, name: String(e.eventName).slice(0, 50), err: x.message }); }
  }
  return { n: all.length, up: up.length, first: up.slice(0, 4).map(i => i.title + " | " + i.summary), docs };
}
async function site(c, start) {
  const seen = [], want = c.client.toLowerCase() + ".portal.civicclerk.com", has = t => t.toLowerCase().includes(want) || t.toLowerCase().includes(c.client.toLowerCase() + ".civicclerk.com");
  const home = await text(start); seen.push(home.url); if (has(home.t)) return { ok: home.url };
  const host = new URL(home.url).hostname.replace(/^www\./, ""), links = [];
  for (const m of home.t.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi)) {
    let u; try { u = new URL(m[1].replace(/&amp;/g, "&"), home.url); } catch (e) { continue; }
    if (!/^https?:$/.test(u.protocol) || !u.hostname.endsWith(host)) continue;
    const label = m[2].replace(/<[^>]+>/g, " "), s = (/agenda/i.test(label + u.pathname) ? 3 : 0) + (/minutes/i.test(label + u.pathname) ? 2 : 0) + (/meeting/i.test(label + u.pathname) ? 2 : 0) + (/council|commissioners|board-of|supervisors|clerk/i.test(label + u.pathname) ? 1 : 0);
    if (s && !/\.(pdf|docx?)$/i.test(u.pathname)) links.push({ u: u.href, s });
  }
  const uniq = [...new Map(links.sort((a, b) => b.s - a.s).map(l => [l.u, l])).values()].slice(0, 5);
  for (const l of uniq) { try { const p = await text(l.u); seen.push(p.url); if (has(p.t)) return { ok: p.url }; } catch (e) { seen.push(l.u + " " + e.message); } }
  return { tried: seen };
}
// The domains come from the federal registry of .gov names, or were found by search; www and bare forms are both tried.
async function sites(c) {
  const tried = [];
  for (const s of c.sites || []) for (const u of s.includes("://www.") ? [s, s.replace("://www.", "://")] : [s]) {
    try { const r = await site(c, u); if (r.ok) return r; tried.push(...r.tried); break; } catch (e) { tried.push(u + " " + String(e.message).slice(0, 60)); }
  }
  return { tried };
}
module.exports = async (req, res) => {
  if (process.env.VERCEL_ENV === "production") return res.status(404).json({});
  const q = req.query, from = Number(q.from) || 0, n = Math.min(Number(q.n) || 12, 30), part = q.only ? LIST.filter(c => String(q.only).split(",").includes(c.client)) : LIST.slice(from, from + n), out = {};
  let i = 0; await Promise.all(Array.from({ length: q.mode === "site" ? 6 : 3 }, async () => { while (i < part.length) { const c = part[i++]; try { out[c.client] = q.mode === "site" ? await sites(c) : await portal(c); } catch (e) { out[c.client] = { err: String(e.message).slice(0, 120) }; } } }));
  res.setHeader("Cache-Control", "no-store"); res.status(200).json(out);
};
