// Current state legislators for a whole state, from Open States' nightly public CSV files (no key, no rate limit).
// The browser filters to its own districts, so no district or address is ever sent here. Party is never returned.
const { canonical, memo, onlyRead, fetchWithTimeout, publicError } = require("./_shared");
const TTL = 12 * 3600 * 1000;
const STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));
function parseCSV(text) {
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f.length || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift() || [];
  return rows.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] || ""])));
}
// Strict: an address with ?, &, = or % could add recipients or a body to a mailto link.
const okEmail = e => /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(e || "") ? e : null;
const okPhone = p => { const s = String(p || "").trim(); return /^[0-9()+.\- x]{7,30}$/i.test(s) && (s.match(/\d/g) || []).length >= 7 ? s : null; };
const okUrl = u => /^https:\/\/\S+$/.test(u || "") ? u : null;
const load = st => memo("people-" + st, TTL, () => fetchState(st));
async function fetchState(st) {
  const r = await fetchWithTimeout(`https://data.openstates.org/people/current/${st.toLowerCase()}.csv`, { headers: { "User-Agent": "CivicAccord/1.0 (+https://civicaccord.org)" } });
  if (!r.ok) throw new Error(String(r.status));
  const data = parseCSV(await r.text()).map(p => ({
    name: p.name, chamber: p.current_chamber, district: p.current_district,
    title: p.current_chamber === "upper" ? "Senator" : p.current_chamber === "lower" ? "Representative" : "Member",
    email: okEmail(p.email), phone: okPhone(p.capitol_voice) || okPhone(p.district_voice),
    url: okUrl((p.links || "").split(";")[0].trim()) || okUrl((p.sources || "").split(";")[0].trim())
  })).filter(p => p.name && p.district);
  // An empty or tiny list means the file changed shape or came back broken: don't cache it as the truth.
  if (data.length < (st === "DC" ? 8 : 20)) throw new Error("legislator list looks incomplete");
  return data;
}
module.exports = async (req, res) => {
  if (onlyRead(req, res)) return;
  const raw = String((req.query && req.query.state) || "").trim().toUpperCase();
  const st = /^[A-Z]{2}$/.test(raw) ? raw : "";
  const out = { state: st, legislators: [], errors: [], fetchedAt: new Date().toISOString(),
    source: { label: "Open States, current legislators (published nightly)", url: "https://open.pluralpolicy.com/data/legislator-csv/" } };
  if (canonical(req, res, "/api/people", { state: STATES.has(st) ? st : "" })) return;
  if (!STATES.has(st)) out.errors.push("Unknown state");
  else { try { out.legislators = await load(st); } catch (e) { out.errors.push(publicError("State legislators", e)); } }
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", out.errors.length ? "public, s-maxage=300" : "public, s-maxage=86400, stale-while-revalidate=604800");
  res.status(200).send(JSON.stringify(out));
};
