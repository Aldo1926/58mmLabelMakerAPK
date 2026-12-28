import * as pdfjs from './pdf.min.mjs';
import { convertPdf, makePdf, toA4 } from './core.js';
import { isNative, listPrinters, printStrips } from './printer.js';
pdfjs.GlobalWorkerOptions.workerSrc = './pdf.worker.min.mjs';
const dep = {
  pdfjs, PDFLib: window.PDFLib, loadImage: src => new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = src; }),
  makeCanvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; },
  toPng: c => new Promise(r => c.toBlob(b => b.arrayBuffer().then(r), 'image/png')),
};
// FIX: le strisce sono 1-bit (solo 0/255 dopo binarize): il JPEG introduce ringing
// attorno ai bordi netti e "sbianca" le barre. Usiamo PNG (anche più piccolo di un JPG a parità di 1-bit).
const toPngBlob = c => new Promise(r => c.toBlob(r, 'image/png'));
const $ = id => document.getElementById(id), out = $('out'), st = $('st'), results = [];
const NAMES = { A: 'InPost Italia', B: 'InPost estero', C: 'BRT', D: 'BRT estero' };
const get = n => document.querySelector(`input[name=${n}]:checked`).value;
const native = isNative();
document.body.classList.toggle('native', native);
for (const n of ['fmt', 'mod', 'feed']) {
  const v = localStorage.getItem(n), r = v && document.querySelector(`input[name=${n}][value="${v}"]`); if (r) r.checked = true;
  document.querySelectorAll(`input[name=${n}]`).forEach(i => i.onchange = () => localStorage.setItem(n, i.value));
}
function dl(f) { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
// ---------------------------------------------------------------- stampa Bluetooth (solo app Android)
const prn = $('prn'), prnst = $('prnst');
const setSt = (t, err) => { st.textContent = t; st.style.color = err ? 'var(--accd)' : ''; };
function fillPrinters(list) {
  const cur = localStorage.getItem('prn');
  prn.innerHTML = list.length ? '' : '<option value="">Nessuna stampante associata</option>';
  for (const d of list) { const o = document.createElement('option'); o.value = d.address; o.textContent = d.name + ' (' + d.address + ')'; prn.append(o); }
  if (cur && list.some(d => d.address === cur)) prn.value = cur; else if (list.length) { prn.value = list[0].address; localStorage.setItem('prn', prn.value); }
}
if (native) {
  const saved = localStorage.getItem('prn'), name = localStorage.getItem('prnName');
  if (saved) fillPrinters([{ name: name || 'Stampante salvata', address: saved }]); else prn.innerHTML = '<option value="">Premi "Cerca" per scegliere</option>';
  prn.onchange = () => { localStorage.setItem('prn', prn.value); localStorage.setItem('prnName', prn.selectedOptions[0].textContent.replace(/ \(.*$/, '')); };
  $('pick').onclick = async () => {
    prnst.textContent = 'Cerco le stampanti associate…';
    try { const l = await listPrinters(); fillPrinters(l); prn.onchange(); prnst.textContent = l.length ? l.length + ' dispositivi associati: scegli la tua stampante' : 'Nessun dispositivo associato: associa prima la stampante dalle impostazioni Bluetooth del telefono'; }
    catch (e) { prnst.textContent = 'Errore: ' + (e && e.message || e); }
  };
}
let printing = false;
async function doPrint(canvases, btn) {
  if (printing) return; printing = true; const old = btn.textContent; btn.disabled = true;
  try {
    await printStrips(localStorage.getItem('prn'), canvases, { feed: +get('feed') }, (s, n) => { btn.textContent = 'Stampo ' + (s + 1) + '/' + n + '…'; });
    setSt('Stampa inviata ✓');
  } catch (e) { setSt('Stampa non riuscita: ' + (e && e.message || e), true); }
  finally { printing = false; btn.disabled = false; btn.textContent = old; }
}
async function convertAny(bytes, dep, opt) {
  let firstErr = null;
  try {
    const labels = await convertPdf(bytes, dep, opt);
    if (labels.length) return labels;
  } catch (e) { firstErr = e; }
  // Fallback: normalizza su A4 e riprova (risolve i PDF A6 tipo Vinted)
  const fixed = await toA4(bytes, dep);
  try {
    const labels = await convertPdf(fixed, dep, opt);
    if (labels.length) return labels;
    throw new Error('nessuna etichetta riconosciuta');
  } catch (e) {
    if (firstErr) throw new Error(firstErr.message + ' | fallback A4: ' + e.message);
    throw e;
  }
}
async function run(inputs) {
  inputs = inputs.filter(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
  for (const file of inputs) {
    st.textContent = 'Elaboro ' + file.name + '…';
    const box = document.createElement('div'); box.className = 'res';
    try {
      const labels = await convertAny(new Uint8Array(await file.arrayBuffer()), dep, { module: +get('mod') });
      if (!labels.length) throw new Error('nessuna etichetta riconosciuta in questo PDF');
      const base = file.name.replace(/\.pdf$/i, ''), files = [];
      if (native) { /* nell'app si stampa direttamente, niente file */ }
      else if (get('fmt') === 'pdf') {
        files.push([new File([await makePdf(labels.flatMap(l => l.strips), dep)], base + '_58mm.pdf', { type: 'application/pdf' }), 'Scarica PDF']);
      } else {
        // FIX: PNG per entrambe le strisce (1-bit pulito, zero compression artifact sul barcode)
        for (let i = 0; i < labels.length; i++) {
          const nm = labels[i].names || ['_1_codici', '_2_dati'];
          for (let j = 0; j < labels[i].strips.length; j++) {
            const tag = (labels.length > 1 ? '_et' + (i + 1) : '') + nm[j];
            files.push([new File([await toPngBlob(labels[i].strips[j])], base + tag + '.png', { type: 'image/png' }), 'Scarica ' + (j + 1) + ' · ' + nm[j].replace(/^_\d+_/, '').replace(/_/g, ' ')]);
          }
        }
      }
      box.innerHTML = '<div class="badge"></div><h2></h2><div class="prev"></div><div class="btns"></div>';
      box.querySelector('.badge').textContent = NAMES[labels[0].kind] + (labels.length > 1 ? ` · ${labels.length} etichette` : '');
      box.querySelector('h2').textContent = file.name;
      for (const c of labels[0].strips) { const i = new Image(); i.src = c.toDataURL('image/png'); box.querySelector('.prev').append(i); }
      const bt = box.querySelector('.btns'), fl = files.map(f => f[0]);
      if (native) {
        const all = [];
        const b = document.createElement('button'); b.textContent = 'Stampa tutte le strisce'; bt.append(b);
        labels.forEach((l, i) => l.strips.forEach((c, j) => {
          all.push(c); const nm = (l.names || ['_1_codici', '_2_dati'])[j].replace(/^_\d+_/, '').replace(/_/g, ' ');
          const s = document.createElement('button'); s.className = 'g'; s.textContent = (labels.length > 1 ? 'Et.' + (i + 1) + ' · ' : '') + 'Stampa ' + (j + 1) + ' · ' + nm; s.onclick = () => doPrint([c], s); bt.append(s);
        }));
        b.onclick = () => doPrint(all, b);
      }
      for (const [f, lab] of files) { const b = document.createElement('button'); b.textContent = files.length > 3 ? f.name.replace(base, '…') : lab; b.onclick = () => dl(f); bt.append(b); results.push(f); }
      if (!native && navigator.canShare && navigator.canShare({ files: fl })) { const b = document.createElement('button'); b.className = 'g'; b.textContent = 'Condividi / Stampa'; b.onclick = () => navigator.share({ files: fl }).catch(() => {}); bt.append(b); }
    } catch (e) { box.className = 'res err'; box.innerHTML = '<h2></h2><small></small>'; box.querySelector('h2').textContent = file.name; box.querySelector('small').textContent = e.message; console.error(e); }
    out.prepend(box);
  }
  st.textContent = ''; $('all').hidden = results.length < 4;
}
$('f').onchange = e => { run([...e.target.files]); e.target.value = ''; };
const drop = $('drop');
['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('on'); }));
['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('on'); }));
drop.addEventListener('drop', e => run([...e.dataTransfer.files]));
$('dall').onclick = () => results.forEach((f, i) => setTimeout(() => dl(f), i * 400));
if ('serviceWorker' in navigator && !native) navigator.serviceWorker.register('sw.js');
