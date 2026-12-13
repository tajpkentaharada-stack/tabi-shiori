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
for (const [base, ja, zh, dja, dzh, q, tags, yen, anchor] of P) {
  const o = old[base + '|' + q] || {};
  const home = j.stays[anchor || base].ll;
  const ok = ll => ll && crow(home, ll) < 80;
  const p = { base, n: { zh, ja }, d: { zh: dzh, ja: dja }, q, tags, yen, ll: ok(o.ll) ? o.ll : null, km: o.km, min: o.min, raw: o.raw };
  if (!p.ll) { p.km = null; for (const g of [q, ja, ...(ALT[q] || [])]) { const ll = await geo(g); if (ok(ll)) { p.ll = ll; break; } } }
  if (base === 'way') { delete p.km; delete p.min; } else if (p.ll && p.km == null) { const r = await route(home, p.ll); if (r) Object.assign(p, r); }
  delete p.raw;
  if (!p.ll) miss.push(ja);
  j.places.push(p);
}
// ---- 1日の移動の計算 ----
// legs[k] = 予定 k に着くまでの移動、legEnd = 最後の予定から今夜の宿まで、way = 宿から宿への道中で寄れる候補
const cacheLL = {};
for (const p of j.places) cacheLL[p.q] = p.ll;
const pid = p => p.base + '|' + p.q;
async function table(lls) {
  const r = await fetch('https://router.project-osrm.org/table/v1/driving/' + lls.map(x => x[1] + ',' + x[0]).join(';') + '?annotations=duration,distance', { headers: UA });
  const x = await r.json(); if (x.code !== 'Ok') throw new Error('table ' + x.code);
  return (a, b) => { const km = x.distances[a][b] / 1000; return km == null || isNaN(km) ? null : realMin(km, x.durations[a][b] / 60); };
}
async function dayCalc(d, prevK, stayK, optK) {
  const drive = d.mode === 'driving';
  // 車の日・startPrev の日は前の夜の宿から。それ以外の電車の日は（荷物を置いてから動くので）今夜の宿から
  const o0 = drive || d.startPrev ? prevK : (stayK || prevK);
  let from = o0 && j.stays[o0].ll ? { q: j.stays[o0].q, ll: j.stays[o0].ll } : null;
  const legs = [];
  let approx = false;
  for (const [k, p] of d.plan.entries()) {
    if (!p[2] || (p[4] && p[4] !== optK)) continue;
    let ll = cacheLL[p[2]];
    const st = Object.values(j.stays).find(x => p[2].startsWith(x.q.split(' ')[0]) && x.ll);
    if (!ll && st) ll = st.ll;
    if (ll === undefined) { ll = null; for (const g of [p[2], ...(ALT[p[2]] || [])]) { const x = await geo(g); if (x && !(from && from.ll && crow(from.ll, x) > 150)) { ll = x; break; } } }
    cacheLL[p[2]] = ll;
    if (!ll) { legs[k] = { miss: true }; approx = true; continue; }
    if (from) { const r = await route(from.ll, ll); legs[k] = { fromq: from.q, km: r && r.km, min: r && r.min }; if (approx) legs[k].approx = true; }
    approx = false;
    from = { q: p[2], ll };
  }
  let legEnd = null;
  const sll = stayK && j.stays[stayK].ll;
  if (drive && sll && (!from || crow(from.ll, sll) > 0.5)) {
    legEnd = from ? Object.assign({ fromq: from.q }, await route(from.ll, sll), approx ? { approx: true } : {}) : { miss: true };
  }
  // 道中：前の宿と今夜の宿が違う車の日だけ
  let way = null;
  const A = prevK && j.stays[prevK].ll;
  if (drive && A && sll && prevK !== stayK) {
    const base = crow(A, sll);
    const c = j.places.filter(p => p.ll && p.base !== prevK && p.base !== stayK && crow(A, p.ll) + crow(p.ll, sll) <= base * 1.3 + 8);
    // 前の宿・今夜の宿のまわりの候補も、道中にあるものは入れる
    for (const p of j.places) if (p.ll && (p.base === prevK || p.base === stayK) && !c.includes(p) && crow(A, p.ll) > 3 && crow(p.ll, sll) > 3 && crow(A, p.ll) + crow(p.ll, sll) <= base * 1.15 + 4) c.push(p);
    const f = await table([A, sll, ...c.map(p => p.ll)]);
    const direct = f(0, 1);
    way = c.map((p, n) => { const a = f(0, n + 2), b = f(n + 2, 1); return a == null || b == null ? null : { id: pid(p), add: Math.max(5, a + b - direct), at: a }; })
      .filter(x => x && x.add <= 60).sort((x, y) => x.add - y.add);
    console.log('道中', d.date, prevK, '→', stayK, '直行', direct + '分', way.length + '件', way.slice(0, 4).map(x => x.id.split('|')[1] + ' +' + x.add).join(' / '));
  }
  console.log('移動', d.date, prevK, '→', stayK, legs.map((x, k) => x && x.km != null ? `→${d.plan[k][2]} ${x.min}分` : x && x.miss ? `→${d.plan[k][2]} ?` : '').filter(Boolean).join(' '), legEnd ? '宿まで ' + (legEnd.min ?? '?') + '分' : '');
  return { legs, legEnd, way };
}
for (const [i, d] of j.days.entries()) {
  for (const k of ['legs', 'legEnd', 'way', 'by', 'optDay']) delete d[k];
  const pd = j.days[i - 1];
  const prevOpts = pd && pd.opts;
  if (d.opts || prevOpts) {
    d.optDay = d.opts ? d.date : pd.date;
    d.by = {};
    for (const o of (d.opts || prevOpts)) d.by[o.k] = await dayCalc(d, d.opts ? pd && pd.stay : o.stay, d.opts ? o.stay : d.stay, o.k);
  } else Object.assign(d, await dayCalc(d, pd && pd.stay, d.stay));
}
// 分かれ道の日：前の宿→各案の宿、各案の宿→翌日の宿
for (const [i, d] of j.days.entries()) {
  if (!d.opts) continue;
  const prev = j.days[i - 1] && j.days[i - 1].stay, next = j.days[i + 1] && j.days[i + 1].stay;
  for (const o of d.opts) {
    o.from = prev ? await route(j.stays[prev].ll, j.stays[o.stay].ll) : null;
    o.to = next ? await route(j.stays[o.stay].ll, j.stays[next].ll) : null;
  }
}
await writeFile(src, JSON.stringify(j, null, 2));
console.log(`${j.places.length}件。位置が見つからない: ${miss.join('、') || 'なし'}`);
for (const p of j.places) console.log(p.base.padEnd(6), String(p.km ?? '-').padStart(6) + 'km', String(p.min ?? '-').padStart(4) + '分', p.n.ja);
