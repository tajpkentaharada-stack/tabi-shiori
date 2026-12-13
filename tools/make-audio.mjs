// 旅程データの日本語フレーズを、Macの読み上げ音声（Kyoko）で音声ファイルにして埋め込むスクリプト
// 使い方: node tools/make-audio.mjs <平文のJSON> <書き出し先のJSON>
// 書き出し先も平文なので、このリポジトリの外に置く。そのあと encrypt.mjs で暗号化する
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [src, out] = process.argv.slice(2);
if (!src || !out) { console.error('使い方: node tools/make-audio.mjs <JSON> <書き出し先>'); process.exit(1); }

const j = JSON.parse(await readFile(src, 'utf8'));
const texts = new Set();
for (const d of j.days) for (const p of d.say || []) texts.add(p[0]);
for (const p of j.phrases || []) texts.add(p[0]);

const dir = await mkdtemp(join(tmpdir(), 'shiori-audio-'));
j.audio = {};
let n = 0;
for (const t of texts) {
  const aiff = join(dir, `${n}.aiff`), m4a = join(dir, `${n}.m4a`);
  execFileSync('say', ['-v', 'Kyoko', '-r', '165', '-o', aiff, t]);
  execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-c', '1', '-b', '40000', aiff, m4a]);
  j.audio[t] = 'data:audio/mp4;base64,' + (await readFile(m4a)).toString('base64');
  n++;
}
await rm(dir, { recursive: true, force: true });
await writeFile(out, JSON.stringify(j));
const kb = Math.round(Buffer.byteLength(JSON.stringify(j.audio)) / 1024);
console.log(`${n}個のフレーズを音声にしました（約${kb}KB）→ ${out}`);
