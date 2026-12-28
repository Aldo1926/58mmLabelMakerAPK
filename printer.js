// Stampa via Bluetooth classico (SPP) su stampanti termiche ESC/POS 58 mm.
// Funziona solo nell'app Android (plugin cordova-plugin-bluetooth-classic-serial-port).
const SPP = '00001101-0000-1000-8000-00805F9B34FB';   // UUID standard della porta seriale Bluetooth
const sleep = ms => new Promise(r => setTimeout(r, ms));
const bt = () => window.bluetoothClassicSerial;
const ask = (fn, ...a) => new Promise((ok, ko) => fn.call(bt(), ...a, ok, ko));

export const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

// ---------------------------------------------------------------- immagine -> comandi ESC/POS
// Ritorna un array di blocchi (Uint8Array): ESC @, poi l'immagine a bande con GS v 0, poi n righe di avanzamento carta.
// Il canvas viene centrato (o allineato a sinistra) in una riga larga `dots` punti (384 = 48 mm).
export function canvasToEscPos(canvas, { dots = 384, align = 'center', feed = 3, band = 24, threshold = 128 } = {}) {
  const w = canvas.width, h = canvas.height, rowBytes = dots >> 3;
  const px = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const x0 = align === 'left' ? 0 : Math.max(0, (dots - w) >> 1);
  const out = [Uint8Array.from([0x1b, 0x40])];                 // ESC @  (reset stampante)
  for (let y0 = 0; y0 < h; y0 += band) {
    const n = Math.min(band, h - y0), buf = new Uint8Array(8 + rowBytes * n);
    buf.set([0x1d, 0x76, 0x30, 0x00, rowBytes & 255, rowBytes >> 8, n & 255, n >> 8]);   // GS v 0 m xL xH yL yH
    for (let y = 0; y < n; y++) for (let x = 0; x < w; x++) {
      const i = ((y0 + y) * w + x) * 4;
      if (px[i + 3] > 0 && px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11 < threshold) {   // nero = bit 1
        const xx = x0 + x; if (xx < dots) buf[8 + y * rowBytes + (xx >> 3)] |= 0x80 >> (xx & 7);
      }
    }
    out.push(buf);
  }
  if (feed > 0) out.push(Uint8Array.from([0x1b, 0x64, feed]));  // ESC d n  (avanza di n righe)
  return out;
}

// ---------------------------------------------------------------- Bluetooth
export async function listPrinters() {
  if (!bt()) throw new Error('Bluetooth non disponibile: apri l\'app Android');
  try { await ask(bt().enable); } catch (e) { /* già acceso o rifiutato: la list() segnala l'errore */ }
  const l = await ask(bt().list);
  return (l || []).map(d => ({ name: d.name || d.address, address: d.address }));
}
export async function printStrips(address, canvases, opt = {}, onProgress = () => {}) {
  if (!address) throw new Error('Scegli prima la stampante');
  if (!bt()) throw new Error('Bluetooth non disponibile: apri l\'app Android');
  await new Promise((ok, ko) => { let done = false; bt().connect(address, [SPP], () => { if (!done) { done = true; ok(); } }, e => { if (!done) { done = true; ko(new Error('Impossibile collegarsi alla stampante (accesa? vicina?) ' + (e || ''))); } }); });
  try {
    await sleep(300);
    for (let s = 0; s < canvases.length; s++) {
      const chunks = canvasToEscPos(canvases[s], opt);
      for (let i = 0; i < chunks.length; i++) {
        await ask(bt().write, address, SPP, chunks[i]);
        await sleep(i === 0 ? 40 : 18);                           // piccola pausa: non saturare il buffer della stampante
        onProgress(s, canvases.length, i / chunks.length);
      }
      await sleep(400);
    }
    await sleep(600);
  } finally {
    try { await ask(bt().disconnect, address, SPP); } catch (e) { /* già chiusa */ }
  }
}
