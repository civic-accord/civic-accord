// Side branch only: a small reader for the words on a PDF's first pages. If it can't read a file it returns "".
const zlib = require("zlib");
function objects(raw) {
  const o = new Map();
  for (const m of raw.matchAll(/(?:^|[\r\n\s])(\d+) (\d+) obj\b([\s\S]*?)(?=\bendobj\b)/g)) {
    const b = m[3], i = b.search(/stream\r?\n/); let dict = b, data = null;
    if (i >= 0 && /^\s*<</.test(b)) { dict = b.slice(0, i); const st = i + (b.slice(i).match(/^stream\r?\n/)[0].length); data = b.slice(st).replace(/\r?\n?endstream\s*$/, ""); }
    o.set(Number(m[1]), { dict, data });
  }
  for (const [, x] of [...o]) if (x.data && /\/Type\s*\/ObjStm/.test(x.dict)) {
    const t = inflate(x), n = num(x.dict, "N"), f = num(x.dict, "First"), h = t.slice(0, f).trim().split(/\s+/).map(Number);
    for (let k = 0; k < n; k++) { const s = f + h[2 * k + 1], e = k + 1 < n ? f + h[2 * k + 3] : t.length; if (!o.has(h[2 * k])) o.set(h[2 * k], { dict: t.slice(s, e), data: null }); }
  }
  return o;
}
function a85(t) { t = t.replace(/\s|~>[\s\S]*$/g, "").replace(/z/g, "!!!!!"); const out = []; for (let i = 0; i < t.length; i += 5) { const g = t.slice(i, i + 5), p = g.padEnd(5, "u"); let v = 0; for (const c of p) v = v * 85 + c.charCodeAt(0) - 33; const b = [v / 2 ** 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255]; out.push(...b.slice(0, g.length - 1)); } return Buffer.from(out).toString("latin1"); }
const num = (d, k) => Number((new RegExp(`/${k}\\s+(\\d+)`).exec(d) || [])[1]);
function inflate(x) { if (!x || x.data == null) return ""; if (/ASCII85/.test(x.dict)) x = { dict: x.dict.replace(/ASCII85/, ""), data: a85(x.data) }; if (!/FlateDecode/.test(x.dict)) return x.data; try { return zlib.inflateSync(Buffer.from(x.data, "latin1"), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString("latin1"); } catch (e) { return ""; } }
function sub(d, key) { // the value of /key: a dictionary's text, or a reference's number
  const m = new RegExp(`/${key}\\s*(?=<<|\\d+ \\d+ R|\\[)`).exec(d); if (!m) return null; const r = d.slice(m.index + m[0].length), ref = /^(\d+) \d+ R/.exec(r); if (ref) return { ref: Number(ref[1]) };
  if (r[0] === "[") return { text: r.slice(0, r.indexOf("]") + 1) };
  let n = 0; for (let i = 0; i < r.length - 1; i++) { if (r[i] === "<" && r[i + 1] === "<") { n++; i++; } else if (r[i] === ">" && r[i + 1] === ">") { n--; i++; if (!n) return { text: r.slice(0, i + 1) }; } } return { text: r };
}
const hex = h => (h.match(/.{4}/g) || []).map(c => String.fromCharCode(parseInt(c, 16))).join("");
function cmap(t) {
  const m = new Map(); let w = 4; const cs = /begincodespacerange\s*<([0-9A-Fa-f]+)>/.exec(t); if (cs) w = cs[1].length;
  for (const b of t.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const p of b[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f ]+)>/g)) m.set(parseInt(p[1], 16), hex(p[2].replace(/ /g, "")));
  for (const b of t.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const p of b[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g)) {
    const a = parseInt(p[1], 16), z = Math.min(parseInt(p[2], 16), a + 5000); if (p[3]) { const base = parseInt(p[3].slice(-4), 16), pre = hex(p[3].slice(0, -4)); for (let c = a; c <= z; c++) m.set(c, pre + String.fromCharCode(base + c - a)); } else [...p[4].matchAll(/<([0-9A-Fa-f]+)>/g)].forEach((q, i) => m.set(a + i, hex(q[1])));
  }
  return { m, w };
}
function pdfText(buf, maxPages = 2) {
  const raw = buf.toString("latin1"); if (!raw.startsWith("%PDF") || /\/Encrypt\s/.test(raw.slice(-4000))) return "";
  const o = objects(raw), get = v => !v ? "" : v.ref != null ? (o.get(v.ref) || {}).dict || "" : v.text;
  // pages in reading order, from the page tree
  const pages = [], root = [...o.values()].find(x => /\/Type\s*\/Catalog/.test(x.dict)), walk = (n, res, d) => { const x = o.get(n); if (!x || d > 12 || pages.length >= maxPages) return; const r = sub(x.dict, "Resources") || res; if (/\/Kids\s*\[/.test(x.dict)) { for (const k of sub(x.dict, "Kids").text.matchAll(/(\d+) \d+ R/g)) walk(Number(k[1]), r, d + 1); } else pages.push({ x, r }); };
  if (root) { const p = sub(root.dict, "Pages"); if (p && p.ref) walk(p.ref, null, 0); }
  const cache = new Map(), fontOf = n => { if (!cache.has(n)) { const f = o.get(n), tu = f && sub(f.dict, "ToUnicode"); cache.set(n, { wide: !!f && /\/Type0/.test(f.dict), c: tu && tu.ref ? cmap(inflate(o.get(tu.ref))) : null }); } return cache.get(n); };
  let out = "";
  for (const { x, r } of pages) {
    const fonts = {}, fd = get(sub(get(r), "Font")); for (const m of fd.matchAll(/\/([^\s\/<>\[\]()]+)\s+(\d+) \d+ R/g)) fonts[m[1]] = Number(m[2]);
    const c = sub(x.dict, "Contents"); let refs = !c ? [] : c.ref != null ? [c.ref] : [...c.text.matchAll(/(\d+) \d+ R/g)].map(m => Number(m[1]));
    if (refs.length === 1 && o.get(refs[0]) && o.get(refs[0]).data == null) refs = [...o.get(refs[0]).dict.matchAll(/(\d+) \d+ R/g)].map(m => Number(m[1]));
    const t = refs.map(n => inflate(o.get(n))).join("\n"); let font = null;
    const show = s => { if (font && font.c && (font.wide || font.c.w === 2)) { const w = font.wide ? 2 : 1; let q = ""; for (let i = 0; i + w <= s.length; i += w) { const k = w === 2 ? s.charCodeAt(i) * 256 + s.charCodeAt(i + 1) : s.charCodeAt(i); q += font.c.m.get(k) || (w === 1 ? s[i] : ""); } return q; } return font && font.wide ? "" : s; };
    const str = v => v[0] === "<" ? Buffer.from(v.slice(1, -1).replace(/\s/g, "").replace(/^(.(..)*)$/, "$10"), "hex").toString("latin1") : v.slice(1, -1).replace(/\\(\r?\n|[0-7]{1,3}|[\s\S])/g, (_, e) => /^[0-7]/.test(e) ? String.fromCharCode(parseInt(e, 8)) : ({ n: "\n", r: "\r", t: "\t", b: "", f: "" })[e] ?? (/\n/.test(e) ? "" : e));
    let y = null;
    for (const m of t.matchAll(/\/([^\s\/<>\[\]()]+)\s+-?[\d.]+\s+Tf|\[((?:\\.|\((?:\\[\s\S]|[^\\()]|\((?:\\[\s\S]|[^\\()])*\))*\)|[^\]\\(])*)\]\s*TJ|(\((?:\\[\s\S]|[^\\()]|\((?:\\[\s\S]|[^\\()])*\))*\)|<[0-9A-Fa-f\s]*>)\s*(?:Tj|'|")|(-?[\d.]+)\s+(-?[\d.]+)\s+T[dD]\b|(?:-?[\d.]+\s+){5}(-?[\d.]+)\s+Tm\b|\bT\*|\bET\b/g)) {
      if (m[1]) font = fonts[m[1]] ? fontOf(fonts[m[1]]) : null;
      else if (m[2] != null) for (const p of m[2].matchAll(/(\((?:\\[\s\S]|[^\\()]|\((?:\\[\s\S]|[^\\()])*\))*\)|<[0-9A-Fa-f\s]*>)|(-?[\d.]+)/g)) out += p[1] ? show(str(p[1])) : Number(p[2]) < -180 ? " " : "";
      else if (m[3]) out += show(str(m[3]));
      else if (m[5] != null) out += Math.abs(Number(m[5])) > 1e-3 ? "\n" : Number(m[4]) > 1 ? " " : ""; else if (m[6] != null) { if (y !== m[6]) out += "\n"; y = m[6]; } else out += /ET/.test(m[0]) ? "" : "\n";
    }
    out += "\n";
  }
  return out;
}
module.exports = { pdfText };
