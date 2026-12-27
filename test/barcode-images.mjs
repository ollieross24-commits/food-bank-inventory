// Draws a real EAN-13 barcode, as a PNG (photo input) and a y4m video (fake camera). No dependencies.
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
const R = L.map((p) => [...p].map((b) => (b === '1' ? '0' : '1')).join(''));
const G = R.map((p) => [...p].reverse().join(''));

function modules(code) {
  const d = [...code].map(Number);
  const left = d.slice(1, 7).map((n, i) => (PARITY[d[0]][i] === 'L' ? L : G)[n]).join('');
  return `101${left}01010${d.slice(7).map((n) => R[n]).join('')}101`;
}

// Grey pixels, white background, barcode centred.
function pixels(code, width = 640, height = 480, bar = 4) {
  const bits = modules(code);
  const out = Buffer.alloc(width * height, 255);
  const x0 = Math.floor((width - bits.length * bar) / 2);
  for (let y = 120; y < 360; y++) {
    for (let x = 0; x < bits.length * bar; x++) if (bits[Math.floor(x / bar)] === '1') out[y * width + x0 + x] = 0;
  }
  return out;
}

export function barcodePng(code) {
  const width = 640;
  const height = 480;
  const grey = pixels(code, width, height);
  const rows = Buffer.alloc(height * (width + 1));
  for (let y = 0; y < height; y++) grey.copy(rows, y * (width + 1) + 1, y * width, (y + 1) * width);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth; colour type 0 is greyscale
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function writeBarcodeVideo(path, code) {
  const frame = Buffer.concat([Buffer.from('FRAME\n'), pixels(code), Buffer.alloc(640 * 480 / 2, 128)]);
  writeFileSync(path, Buffer.concat([Buffer.from('YUV4MPEG2 W640 H480 F10:1 Ip A1:1 C420jpeg\n'), ...Array(5).fill(frame)]));
}
