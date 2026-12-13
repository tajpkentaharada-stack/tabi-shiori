// 旅程データ（平文のJSON）を合言葉で暗号化して trips/ に置くスクリプト
// 使い方: node tools/encrypt.mjs <平文のJSONのパス> <合言葉>
// 平文のJSONはこのリポジトリの外に置く（公開されないように）
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { webcrypto as crypto } from 'node:crypto';

const [src, pass] = process.argv.slice(2);
if (!src || !pass) {
  console.error('使い方: node tools/encrypt.mjs <JSON> <合言葉>');
  process.exit(1);
}
const enc = new TextEncoder();
const b64 = (u8) => Buffer.from(u8).toString('base64');

// 合言葉 → ファイル名（合言葉そのものは分からない）
const idHash = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('tabi-shiori|' + pass)));
const id = Buffer.from(idHash).toString('hex').slice(0, 16);

// 合言葉 → 暗号の鍵（PBKDF2）→ AES-GCMで暗号化
const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey(
  { name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' },
  base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);

const plain = JSON.stringify(JSON.parse(await readFile(src, 'utf8')));
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plain)));

await mkdir(new URL('../trips/', import.meta.url), { recursive: true });
const out = new URL(`../trips/${id}.json`, import.meta.url);
await writeFile(out, JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) }));
console.log(`書き出し: trips/${id}.json`);
