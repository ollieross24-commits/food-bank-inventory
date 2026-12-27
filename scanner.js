// Barcode reading with the vendored zxing-wasm decoder (global ZXingWASM). Nothing leaves the device.
import { normalizeBarcode } from './inventory.js';

const WASM = new URL('./vendor/zxing/zxing_reader.wasm', import.meta.url).href;
// The library's default is to fetch the wasm from a CDN. This points it at our own copy.
ZXingWASM.prepareZXingModule({
  overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? WASM : prefix + path) },
});

const canvas = document.createElement('canvas');

async function decode(source, width, height) {
  const scale = Math.min(1, 1600 / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const results = await ZXingWASM.readBarcodes(context.getImageData(0, 0, canvas.width, canvas.height), {
    formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE'],
    tryHarder: true,
    maxNumberOfSymbols: 1,
  });
  const hit = results.find((r) => r.isValid);
  return hit ? normalizeBarcode(hit.text) : null;
}

export async function decodePhoto(file) {
  const bitmap = await createImageBitmap(file);
  try {
    return await decode(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

export function cameraMessage(error) {
  if (!window.isSecureContext) return 'The camera only works on a secure (https) address. Use a photo instead, or type the number.';
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') return 'The camera is blocked. Allow the camera in your browser settings, or use a photo instead.';
  if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return 'No camera was found. Use a photo instead, or type the number.';
  return 'The camera did not start. Close other apps that use it, or use a photo instead.';
}

let session = 0;
let stream = null;

export function stopCamera(video) {
  session++;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
}

// Resolves with a barcode, or null if stopped first. Rejects if the camera or decoder fails.
export async function scanWithCamera(video) {
  stopCamera(video);
  const mine = session;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera support');
  const opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  if (mine !== session) {
    opened.getTracks().forEach((track) => track.stop());
    return null;
  }
  stream = opened;
  try {
    video.srcObject = stream;
    await video.play();
    while (mine === session) {
      if (video.videoWidth) {
        const code = await decode(video, video.videoWidth, video.videoHeight);
        if (code && mine === session) {
          stopCamera(video);
          return code;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return null;
  } catch (error) {
    if (mine !== session) return null;
    stopCamera(video);
    throw error;
  }
}
