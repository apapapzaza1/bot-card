// make-cdn.js — รวมรูปจาก imgs*.zip ทุกไฟล์ เป็นโฟลเดอร์เดียว (cdn/) พร้อมอัปโหลดขึ้น Cloudflare Pages
// ใช้กฎเดียวกับ server.js: แตกเฉพาะ .webp/.png, ตัดโฟลเดอร์ย่อยทิ้ง, ชื่อ -C → ไม่มีคำต่อท้าย, -SCR → -SEC,
// zip ที่ใหม่กว่าทับของเก่า, imgs_boxes.zip มาทีหลังสุดและชนะ (ใช้เฉพาะไฟล์ชื่อกล่อง เช่น BT01.webp)
//
// วิธีใช้:  node make-cdn.js [โฟลเดอร์ที่มี zip = .] [โฟลเดอร์ปลายทาง = ./cdn]
//   ได้โฟลเดอร์แยกหมวด: cdn_BT1 (BT01-06) cdn_BT2 (BT07 ขึ้นไป) cdn_CC cdn_SD cdn_KD cdn_KT cdn_ETC (ที่เหลือ)
//   กฎแบ่งหมวด (cdnG) ต้องเหมือนใน server.js และ index.html · ลากวางบน Cloudflare ได้โฟลเดอร์ละไม่เกิน 1,000 ไฟล์
// ไม่ต้องติดตั้งอะไรเพิ่ม (ใช้ Node.js อย่างเดียว)
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const SRC = path.resolve(process.argv[2] || '.'), OUT = path.resolve(process.argv[3] || './cdn');
const cdnG = n => { const m = /^(BT|CC|SD|KD|KT)(\d\d)/.exec(n); return !m ? 'ETC' : m[1] === 'BT' ? (+m[2] <= 6 ? 'BT1' : 'BT2') : m[1]; };
const BOX_RE = /^(BT|KD|SD|CC|KT)\d{2}\.(webp|png)$/i;   // เหมือนใน server.js
const isBoxZip = n => /^imgs_boxes/i.test(n);

fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });

const zips = fs.readdirSync(SRC).filter(n => /^imgs.*\.zip$/i.test(n))
  .sort((x, y) => (isBoxZip(x) - isBoxZip(y)) || fs.statSync(path.join(SRC, x)).mtimeMs - fs.statSync(path.join(SRC, y)).mtimeMs);
if (!zips.length) { console.log('ไม่เจอไฟล์ imgs*.zip ใน', SRC); process.exit(1); }

const written = {};   // ชื่อไฟล์ → zip ที่เขียนล่าสุด (ไว้เตือนไฟล์ซ้ำ)
let dup = 0, skipped = 0;
for (const zf of zips) {
  const b = fs.readFileSync(path.join(SRC, zf)); let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) { console.log('อ่าน zip ไม่ได้:', zf); continue; }
  let n = b.readUInt16LE(e + 10), p = b.readUInt32LE(e + 16), ok = 0, sk = 0;
  while (n-- > 0 && b.readUInt32LE(p) === 0x02014b50) {
    const m = b.readUInt16LE(p + 10), cs = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), lo = b.readUInt32LE(p + 42);
    const name = path.basename(b.toString('utf8', p + 46, p + 46 + nl)).replace(/-C(\.(?:webp|png))$/i, '$1').replace(/-SCR(\.(?:webp|png))$/i, '-SEC$1');
    p += 46 + nl + xl + cl;
    if (!/\.(webp|png)$/i.test(name)) { sk++; continue; }          // json ฯลฯ ไม่ใช่รูป ไม่ต้องขึ้น CDN
    if (isBoxZip(zf) && !BOX_RE.test(name)) { sk++; continue; }     // server ใช้จาก imgs_boxes.zip เฉพาะรูปกล่อง
    const d = lo + 30 + b.readUInt16LE(lo + 26) + b.readUInt16LE(lo + 28), raw = b.subarray(d, d + cs);
    const out = m === 8 ? zlib.inflateRawSync(raw) : raw;
    if (written[name] && written[name] !== zf) dup++;
    fs.writeFileSync(path.join(OUT, name), out); written[name] = zf; ok++;
  }
  skipped += sk;
  console.log(zf.padEnd(28), 'รูป', String(ok).padStart(4), sk ? ' (ข้าม ' + sk + ')' : '');
}

fs.writeFileSync(path.join(OUT, '_headers'), '/*\n  Cache-Control: public, max-age=31536000, immutable\n  Access-Control-Allow-Origin: *\n');

const HEADERS = fs.readFileSync(path.join(OUT, '_headers'));
const files = fs.readdirSync(OUT).filter(f => f !== '_headers'), groups = {};
for (const f of files) {
  const g = cdnG(f), d = OUT + '_' + g;
  if (!groups[g]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, '_headers'), HEADERS); groups[g] = []; }
  fs.renameSync(path.join(OUT, f), path.join(d, f)); groups[g].push(f);
}
fs.rmSync(OUT, { recursive: true, force: true });
let total = 0; const big = [];
for (const [g, fl] of Object.entries(groups).sort()) {
  let sz = 0;
  for (const f of fl) { const s = fs.statSync(path.join(OUT + '_' + g, f)).size; sz += s; if (s > 25 * 1024 * 1024) big.push(f); }
  total += sz;
  console.log(path.basename(OUT + '_' + g).padEnd(10), String(fl.length).padStart(5), 'ไฟล์', (sz / 1048576).toFixed(1) + ' MB' + (fl.length + 1 > 1000 ? '  ⚠ เกิน 1,000 ไฟล์ ต้องแบ่งหมวดเพิ่ม' : ''));
}
console.log('\nเสร็จ: ' + files.length + ' ไฟล์, รวม ' + (total / 1048576).toFixed(1) + ' MB');
if (dup) console.log('ชื่อซ้ำข้าม zip (ตัวหลังชนะ เหมือน server):', dup, 'ไฟล์');
if (big.length) console.log('⚠ ไฟล์เกิน 25 MB (Cloudflare รับไม่ได้):', big.join(', '));
