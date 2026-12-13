// 行き先候補に位置と「宿からの距離・車の時間」を付けて、平文の旅程データに書き込む
// 使い方: node tools/places.mjs <平文のJSON> <候補リスト.mjs>
// 位置: OpenStreetMap Nominatim（1秒に1回まで）／道のり: OSRM（車）。結果は JSON に残すので2回目からは通信しない
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const [src, list] = process.argv.slice(2);
const j = JSON.parse(await readFile(src, 'utf8'));
const { P, STAYGEO, ALT = {} } = await import(pathToFileURL(list).href);
// 2点の直線距離(km)。宿から80km以上離れた検索結果は「同じ名前の別の場所」とみなして捨てる
const crow = (a, b) => { const r = Math.PI / 180, x = (b[1] - a[1]) * r * Math.cos((a[0] + b[0]) / 2 * r), y = (b[0] - a[0]) * r; return Math.hypot(x, y) * 6371; };
// 無料の道のり計算は日本の一般道だと速すぎるので、距離に応じた平均速度で下限をかけ、駐車の3分を足す
const realMin = (km, min) => Math.round(Math.max(min * 1.3, km * 60 / (km < 20 ? 30 : km < 60 ? 45 : 60))) + 3;
const wait = ms => new Promise(r => setTimeout(r, ms));
const UA = { 'User-Agent': 'tabi-shiori-builder/1.0' };
async function geo(q) {
  await wait(1100);
  const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=jp&q=' + encodeURIComponent(q), { headers: UA });
  const a = await r.json();
  return a[0] ? [+(+a[0].lat).toFixed(5), +(+a[0].lon).toFixed(5)] : null;
}
async function route(a, b) {
  if (!a || !b) return null;
  const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?overview=false`, { headers: UA });
  const x = await r.json();
  if (x.code !== 'Ok') return null; const km = +(x.routes[0].distance / 1000).toFixed(1); return { km, min: realMin(km, x.routes[0].duration / 60) };
}
const old = Object.fromEntries((j.places || []).map(p => [p.base + '|' + p.q, p]));
for (const [k, qs] of Object.entries(STAYGEO)) {
  const st = j.stays[k]; if (st.ll) continue;
  for (const q of [st.q, ...qs]) { st.ll = await geo(q); if (st.ll) break; }
  console.log('宿', k, st.ll);
}
j.places = [];
const miss = [];
for (const [base, ja, zh, dja, dzh, q, tags, yen] of P) {
  const o = old[base + '|' + q] || {};
  const home = j.stays[base].ll;
  const ok = ll => ll && crow(home, ll) < 80;
  const p = { base, n: { zh, ja }, d: { zh: dzh, ja: dja }, q, tags, yen, ll: ok(o.ll) ? o.ll : null, km: o.km, min: o.min, raw: o.raw };
  if (!p.ll) { p.km = null; for (const g of [q, ja, ...(ALT[q] || [])]) { const ll = await geo(g); if (ok(ll)) { p.ll = ll; break; } } }
  if (p.ll && p.km == null) { const r = await route(home, p.ll); if (r) Object.assign(p, r); }
  if (p.km != null && p.raw == null) p.raw = 0;
  if (!p.ll) miss.push(ja);
  j.places.push(p);
}
// 予定の場所どうしの移動（d.legs[i] = 予定 i の前の移動）。最初の移動は前の夜の宿から
const cacheLL = {};
for (const p of j.places) cacheLL[p.q] = p.ll;
for (const [i, d] of j.days.entries()) {
  const prevStay = j.days[i - 1] && j.days[i - 1].stay;
  // 車の日は前の夜の宿から。電車の日は（荷物を置いてから動くので）今夜の宿から
  const o0 = d.mode === 'driving' ? prevStay : (d.stay || prevStay);
  let from = o0 && j.stays[o0].ll ? { q: j.stays[o0].q, ll: j.stays[o0].ll } : null;
  const old = d.legs || [];
  d.legs = [];
  for (const [k, p] of d.plan.entries()) {
    if (!p[2]) continue;
    let ll = (old[k] && old[k].ll) || cacheLL[p[2]];
    const st = Object.values(j.stays).find(x => p[2].startsWith(x.q.split(' ')[0]) && x.ll);
    if (!ll && st) ll = st.ll;
    if (!ll) for (const g of [p[2], ...(ALT[p[2]] || [])]) { const x = await geo(g); if (x && !(from && from.ll && crow(from.ll, x) > 150)) { ll = x; break; } }
    cacheLL[p[2]] = ll;
    if (!ll) { console.log('予定の位置が見つからない', d.date, p[2]); from = null; continue; }
    if (from && from.ll) {
      const r = (old[k] && old[k].km != null && old[k].fromq === from.q) ? old[k] : await route(from.ll, ll);
      d.legs[k] = { ll, fromq: from.q, km: r ? r.km : null, min: r ? r.min : null };
    } else d.legs[k] = { ll, fromq: null };
    from = { q: p[2], ll };
  }
  console.log('移動', d.date, d.legs.map((x, k) => x && x.km != null ? `→${d.plan[k][2]} ${x.km}km ${x.min}分` : '').filter(Boolean).join(' '));
}
// 分かれ道の日：前の宿→各案の宿、各案の宿→翌日の宿
for (const [i, d] of j.days.entries()) {
  if (!d.opts) continue;
  const prev = j.days[i - 1] && j.days[i - 1].stay, next = j.days[i + 1] && j.days[i + 1].stay;
  for (const o of d.opts) {
    o.from = prev ? await route(j.stays[prev].ll, j.stays[o.stay].ll) : null;
    o.to = next ? await route(j.stays[o.stay].ll, j.stays[next].ll) : null;
    console.log('案', o.k, o.stay, '前の宿から', o.from, '次の宿まで', o.to);
  }
}
await writeFile(src, JSON.stringify(j, null, 2));
console.log(`${j.places.length}件。位置が見つからない: ${miss.join('、') || 'なし'}`);
for (const p of j.places) console.log(p.base.padEnd(6), String(p.km ?? '-').padStart(6) + 'km', String(p.min ?? '-').padStart(4) + '分', p.n.ja);
