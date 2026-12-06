const PROJECT_ID = 'gkssqolsdmhapljiqwll';
const URL_BASE = 'https://' + PROJECT_ID + '.supabase.co';
const API_KEY = 'sb_publishable_xcERzuAvwWSSI329kgZzdg_wv-cyRNC';
const BUCKET = 'button-designs';

let session = null;
let designs = [];
let profiles = [];
let activeDesign = null;
let editorState = { scale: 1, x: 0, y: 0, upscale: 2, img: null };
let printQueue = [];
let printFilter = 'all';

const $ = (id) => document.getElementById(id);

function showScreen(isAuth) {
  $('auth-screen').classList.toggle('hidden', isAuth);
  $('app-screen').classList.toggle('hidden', !isAuth);
}

function showErr(elId, msg) {
  const el = $(elId);
  if (!el) return;
  el.textContent = msg || '';
  el.classList.toggle('hidden', !msg);
}

function getHeaders(extra = {}) {
  const h = { 'apikey': API_KEY, ...extra };
  if (session && session.access_token) h['Authorization'] = `Bearer ${session.access_token}`;
  return h;
}

async function sbFetch(path, options = {}) {
  const res = await fetch(`${URL_BASE}${path}`, {
    ...options,
    headers: getHeaders(options.headers || {})
  });
  if (!res.ok) {
    const txt = await res.text();
    let msg = txt;
    try { msg = JSON.parse(txt).error_description || JSON.parse(txt).message || txt; } catch (_) {}
    throw new Error(msg || `HTTP ${res.status}`);
  }
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : res.text();
}

async function getSignedUrl(path) {
  if (!path) return '';
  const res = await sbFetch(`/storage/v1/object/sign/${BUCKET}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: 3600 })
  });
  return res.signedURL ? `${URL_BASE}/storage/v1${res.signedURL}` : '';
}

async function uploadBlob(path, blob, contentType) {
  const res = await fetch(`${URL_BASE}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: getHeaders({ 'Content-Type': contentType, 'x-upsert': 'true' }),
    body: blob
  });
  if (!res.ok) throw new Error('Ошибка загрузки в Storage');
}

async function deleteBlob(path) {
  if (!path) return;
  await fetch(`${URL_BASE}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'DELETE',
    headers: getHeaders()
  });
}
async function loadDesigns() {
  showErr('app-error', '');
  try {
    designs = await sbFetch('/rest/v1/designs?select=*&order=created_at.desc');
    for (const d of designs) {
      d._thumbUrl = await getSignedUrl(d.preview_path || d.original_path);
    }
    renderDesigns();
  } catch (e) {
    showErr('app-error', e.message);
  }
}

function renderDesigns() {
  const grid = $('designs-grid');
  const q = ($('search-input').value || '').toLowerCase().trim();
  const st = $('status-filter').value;
  const sort = $('sort-select').value;

  let list = designs.filter((d) => {
    const matchName = d.name.toLowerCase().includes(q);
    const matchSt = st === 'all' || d.status === st;
    return matchName && matchSt;
  });
  if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === 'stock') list.sort((a, b) => (b.stock_quantity || 0) - (a.stock_quantity || 0));

  $('empty-state').classList.toggle('hidden', list.length > 0);
  grid.innerHTML = list.map((d) => {
    const isPr = d.status === 'printed';
    const lbl = isPr ? 'Напечатан' : (d.status === 'archived' ? 'Архив' : 'Не печатался');
    return `
      <div class="design-card" onclick="openEditor('${d.id}')">
        <div class="thumb"><img src="${d._thumbUrl || ''}" alt="" /></div>
        <div style="font-weight:600; font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${d.name}</div>
        <span class="st ${isPr ? 'st-printed' : ''}">${lbl}</span>
        <div class="meta">
          <span>Склад: <b>${d.stock_quantity || 0}</b></span>
          <span>Всего: ${d.printed_total || 0}</span>
        </div>
      </div>`;
  }).join('');
}

async function handleCreateDesign(e) {
  e.preventDefault();
  showErr('upload-error', '');
  const file = $('design-file').files.item(0);
  const name = $('design-name').value.trim();
  if (!file || !name) return;

  const btn = $('save-design-btn');
  btn.disabled = true;
  btn.textContent = 'Загрузка...';
  try {
    const uid = session.user.id;
    const ext = file.name.split('.').at(-1) || 'png';
    const origPath = `${uid}/orig_${Date.now()}.${ext}`;
    await uploadBlob(origPath, file, file.type || 'image/png');

    const created = await sbFetch('/rest/v1/designs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
      body: JSON.stringify({
        user_id: uid,
        name,
        description: $('design-desc').value.trim() || null,
        original_path: origPath,
        status: 'not_printed',
        printed_total: 0,
        stock_quantity: 0,
        composition: { scale: 1, x: 0, y: 0, upscale: 2 }
      })
    });
    $('add-modal').classList.add('hidden');
    $('add-design-form').reset();
    $('preview-wrap').classList.add('hidden');
    await loadDesigns();
    const item = Array.isArray(created) ? created.at(0) : created;
    if (item && item.id) openEditor(item.id);
  } catch (err) {
    showErr('upload-error', err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Сохранить и открыть редактор';
  }
}
  async function openEditor(designId) {
  activeDesign = designs.find((d) => d.id === designId);
  if (!activeDesign) return;
  showErr('edit-error', '');

  const c = activeDesign.composition || {};
  editorState = { scale: c.scale || 1, x: c.x || 0, y: c.y || 0, upscale: c.upscale || 2, img: null };

  $('edit-title').textContent = activeDesign.name;
  $('zoom-slider').value = editorState.scale;
  $('clear-cache-btn').classList.toggle('hidden', !activeDesign.preview_path);
  updateUpscaleBtn();
  $('edit-modal').classList.remove('hidden');

  const url = await getSignedUrl(activeDesign.original_path);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => { editorState.img = img; drawEditorCanvas(); };
  img.src = url;
}

function updateUpscaleBtn() {
  const btn = $('upscale-btn');
  btn.textContent = `✨ Апскейл ${editorState.upscale}x`;
  btn.classList.toggle('active', editorState.upscale > 1);
}

function drawEditorCanvas() {
  const canvas = $('editor-canvas');
  const ctx = canvas.getContext('2d');
  const size = canvas.width;
  const cx = size / 2;
  const rOuter = size * 0.46;
  const rInner = rOuter * (35 / 44);

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, size, size);

  if (editorState.img) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cx, rOuter, 0, Math.PI * 2);
    ctx.clip();
    const img = editorState.img;
    const s = Math.max((rOuter * 2) / img.width, (rOuter * 2) / img.height) * editorState.scale;
    ctx.drawImage(img, cx - (img.width * s) / 2 + editorState.x, cx - (img.height * s) / 2 + editorState.y, img.width * s, img.height * s);
    ctx.restore();
  }

  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.arc(cx, cx, rOuter, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = '#059669';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cx, rInner, 0, Math.PI * 2);
  ctx.stroke();
}

async function saveEditorPreview() {
  if (!activeDesign || !editorState.img) return;
  showErr('edit-error', '');
  const btn = $('save-edit-btn');
  btn.disabled = true;
  btn.textContent = 'Сохранение...';
  try {
    const mult = editorState.upscale || 1;
    const outSize = 520 * mult;
    const out = document.createElement('canvas');
    out.width = outSize;
    out.height = outSize;
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outSize, outSize);

    const img = editorState.img;
    const rOuter = $('editor-canvas').width * 0.46;
    const ratio = outSize / (rOuter * 2);
    const s = Math.max(outSize / img.width, outSize / img.height) * editorState.scale;
    ctx.drawImage(img, outSize / 2 - (img.width * s) / 2 + editorState.x * ratio, outSize / 2 - (img.height * s) / 2 + editorState.y * ratio, img.width * s, img.height * s);

    const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.95));
    const prevPath = `${session.user.id}/prev_${activeDesign.id}.jpg`;
    if (activeDesign.preview_path && activeDesign.preview_path !== prevPath) {
      await deleteBlob(activeDesign.preview_path);
    }
    await uploadBlob(prevPath, blob, 'image/jpeg');

    await sbFetch(`/rest/v1/designs?id=eq.${activeDesign.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preview_path: prevPath,
        composition: { scale: editorState.scale, x: editorState.x, y: editorState.y, upscale: mult },
        updated_at: new Date().toISOString()
      })
    });
    $('edit-modal').classList.add('hidden');
    await loadDesigns();
  } catch (e) {
    showErr('edit-error', e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Сохранить макет';
  }
}

async function clearPreviewCache() {
  if (!activeDesign || !activeDesign.preview_path) return;
  try {
    await deleteBlob(activeDesign.preview_path);
    await sbFetch(`/rest/v1/designs?id=eq.${activeDesign.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preview_path: null })
    });
    $('edit-modal').classList.add('hidden');
    await loadDesigns();
  } catch (e) {
    showErr('edit-error', e.message);
  }
}
async function openPrintModal() {
  showErr('print-error', '');
  $('confirm-print-btn').classList.add('hidden');
  $('print-modal').classList.remove('hidden');

  if (!profiles.length) {
    profiles = await sbFetch('/rest/v1/print_profiles?select=*&order=created_at.asc');
    if (!profiles.length) {
      const def = await sbFetch('/rest/v1/print_profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
        body: JSON.stringify({
          user_id: session.user.id,
          name: 'A4 стандарт (44 мм, 4×5)',
          page_width_mm: 210, page_height_mm: 297,
          image_diameter_mm: 44, columns_count: 4, rows_count: 5,
          horizontal_gap_mm: 5, vertical_gap_mm: 5
        })
      });
            profiles = Array.isArray(def) ? def : new Array(def);

    }
  }
  $('profile-select').innerHTML = profiles.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  applyProfileToInputs();
  renderPrintList();
}

function getCurrentProfile() {
  return profiles.find((p) => p.id === $('profile-select').value) || profiles.at(0);
}

function applyProfileToInputs() {
  const p = getCurrentProfile();
  if (!p) return;
  $('cfg-diam').value = p.image_diameter_mm;
  $('cfg-cols').value = p.columns_count;
  $('cfg-rows').value = p.rows_count;
  $('cfg-gapx').value = p.horizontal_gap_mm;
  $('cfg-gapy').value = p.vertical_gap_mm;
  updateSheetCounter();
}

function updateSheetCounter() {
  const cols = Number($('cfg-cols').value) || 4;
  const rows = Number($('cfg-rows').value) || 5;
  const total = printQueue.reduce((s, item) => s + item.qty, 0);
  $('sheet-count').textContent = total;
  $('sheet-cap').textContent = cols * rows;
}

function changePrintQty(key, delta, meta = {}) {
  const idx = printQueue.findIndex((x) => x.key === key);
  if (idx === -1 && delta > 0) {
    printQueue.push({ key, designId: meta.designId || null, name: meta.name, url: meta.url, qty: delta });
  } else if (idx !== -1) {
    const item = printQueue.at(idx);
    item.qty += delta;
    if (item.qty <= 0) printQueue.splice(idx, 1);
  }
  updateSheetCounter();
  renderPrintList();
}

function renderPrintList() {
  const box = $('print-items-list');
  const tempItems = printQueue.filter((x) => !x.designId);
  const dbList = designs.filter((d) => printFilter === 'all' || d.status === printFilter);

  const tempHtml = tempItems.map((t) => `
    <div class="print-row">
      <span style="font-size:13px;">📎 ${t.name}</span>
      <div class="qty-box">
        <button type="button" class="qty-btn" onclick="changePrintQty('${t.key}', -1)">-</button>
        <b style="min-width:20px; text-align:center;">${t.qty}</b>
        <button type="button" class="qty-btn" onclick="changePrintQty('${t.key}', 1)">+</button>
      </div>
    </div>`).join('');

  const dbHtml = dbList.map((d) => {
    const found = printQueue.find((x) => x.key === d.id);
    const q = found ? found.qty : 0;
    return `
      <div class="print-row">
        <div style="display:flex; align-items:center; gap:8px; overflow:hidden;">
          <img src="${d._thumbUrl || ''}" style="width:34px; height:34px; border-radius:50%; object-fit:cover;" />
          <span style="font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${d.name}</span>
        </div>
        <div class="qty-box">
          <button type="button" class="qty-btn" onclick="changePrintQty('${d.id}', -1)">-</button>
          <b style="min-width:20px; text-align:center;">${q}</b>
          <button type="button" class="qty-btn" onclick="addDbDesignToPrint('${d.id}')">+</button>
        </div>
      </div>`;
  }).join('');

  box.innerHTML = tempHtml + dbHtml;
}

function addDbDesignToPrint(id) {
  const d = designs.find((x) => x.id === id);
  if (d) changePrintQty(d.id, 1, { designId: d.id, name: d.name, url: d._thumbUrl });
}
async function buildSheetCanvases() {
  const slots = [];
  for (const item of printQueue) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = item.url; });
    for (let i = 0; i < item.qty; i++) slots.push(img);
  }
  if (!slots.length) throw new Error('Добавьте хотя бы один значок на лист');

  const diam = Number($('cfg-diam').value) || 44;
  const cols = Number($('cfg-cols').value) || 4;
  const rows = Number($('cfg-rows').value) || 5;
  const gapX = Number($('cfg-gapx').value) || 5;
  const gapY = Number($('cfg-gapy').value) || 5;
  const perPage = cols * rows;

  const pxPerMm = 300 / 25.4;
  const pageW = Math.round(210 * pxPerMm);
  const pageH = Math.round(297 * pxPerMm);
  const dPx = diam * pxPerMm;
  const gxPx = gapX * pxPerMm;
  const gyPx = gapY * pxPerMm;
  const startX = (pageW - (cols * dPx + (cols - 1) * gxPx)) / 2;
  const startY = (pageH - (rows * dPx + (rows - 1) * gyPx)) / 2;

  const pages = [];
  for (let p = 0; p < Math.ceil(slots.length / perPage); p++) {
    const cv = document.createElement('canvas');
    cv.width = pageW;
    cv.height = pageH;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pageW, pageH);

    for (let i = 0; i < perPage; i++) {
      const img = slots.at(p * perPage + i);
      if (!img) break;
      const r = Math.floor(i / cols);
      const c = i % cols;
      const cx = startX + c * (dPx + gxPx) + dPx / 2;
      const cy = startY + r * (dPx + gyPx) + dPx / 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, dPx / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, cx - dPx / 2, cy - dPx / 2, dPx, dPx);
      ctx.restore();
    }
    pages.push(cv);
  }
  return pages;
}

function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

async function exportSheet(mode) {
  showErr('print-error', '');
  try {
    const pages = await buildSheetCanvases();
    const stamp = new Date().toISOString().slice(0, 10);
    if (mode === 'jpg') {
      for (let i = 0; i < pages.length; i++) {
        const blob = await new Promise((r) => pages.at(i).toBlob(r, 'image/jpeg', 0.96));
        downloadBlob(blob, `buttons_A4_${stamp}_p${i + 1}.jpg`);
      }
    } else {
      const pdfBlob = await buildA4PdfFromCanvases(pages);
      downloadBlob(pdfBlob, `buttons_A4_${stamp}.pdf`);
    }
    $('confirm-print-btn').classList.remove('hidden');
  } catch (e) {
    showErr('print-error', e.message);
  }
}
async function buildA4PdfFromCanvases(pages) {
  const enc = new TextEncoder();
  const chunks = [];
  let offset = 0;
  const pushStr = (s) => { const b = enc.encode(s); chunks.push(b); offset += b.length; };
  const pushBin = (b) => { chunks.push(b); offset += b.length; };
    const xref = new Array();
  const objStart = () => { xref.push(offset); };

  pushStr('%PDF-1.4\n');
  objStart(); pushStr('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n');
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  objStart(); pushStr(`2 0 obj << /Type /Pages /Kids [${kids}] /Count ${pages.length} >> endobj\n`);

  for (let i = 0; i < pages.length; i++) {
    const cv = pages.at(i);
    const jpgBuf = new Uint8Array(await (await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.94))).arrayBuffer());
    const pObj = 3 + i * 3;
    const cObj = pObj + 1;
    const iObj = pObj + 2;
    const stream = 'q 595.28 0 0 841.89 0 0 cm /Im0 Do Q';

    objStart(); pushStr(`${pObj} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ${iObj} 0 R >> >> /Contents ${cObj} 0 R >> endobj\n`);
    objStart(); pushStr(`${cObj} 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj\n`);
    objStart(); pushStr(`${iObj} 0 obj << /Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpgBuf.length} >> stream\n`);
    pushBin(jpgBuf);
    pushStr('\nendstream endobj\n');
  }

  const xrefPos = offset;
  pushStr(`xref\n0 ${xref.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < xref.length; i++) pushStr(String(xref.at(i)).padStart(10, '0') + ' 00000 n \n');
  pushStr(`trailer << /Size ${xref.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);
  return new Blob(chunks, { type: 'application/pdf' });
}

async function confirmActualPrint() {
  const dbItems = printQueue.filter((x) => x.designId);
  if (!dbItems.length) { $('print-modal').classList.add('hidden'); return; }
  const btn = $('confirm-print-btn');
  btn.disabled = true;
  try {
    const prof = getCurrentProfile();
    const batch = await sbFetch('/rest/v1/print_batches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
      body: JSON.stringify({ user_id: session.user.id, profile_id: prof ? prof.id : null, printed_at: new Date().toISOString() })
    });
    const batchId = (Array.isArray(batch) ? batch.at(0) : batch).id;

    for (const item of dbItems) {
      const d = designs.find((x) => x.id === item.designId);
      await sbFetch('/rest/v1/print_batch_items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batch_id: batchId, design_id: d.id, quantity: item.qty })
      });
      await sbFetch('/rest/v1/inventory_movements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: session.user.id, design_id: d.id, movement_type: 'print', quantity: item.qty, note: 'Печать партии A4' })
      });
      await sbFetch(`/rest/v1/designs?id=eq.${d.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'printed',
          printed_total: (d.printed_total || 0) + item.qty,
          stock_quantity: (d.stock_quantity || 0) + item.qty
        })
      });
    }
    printQueue = [];
    $('print-modal').classList.add('hidden');
    await loadDesigns();
  } catch (e) {
    showErr('print-error', e.message);
  } finally {
    btn.disabled = false;
  }
  }
window.addEventListener('DOMContentLoaded', () => {
  const saved = localStorage.getItem('bs_session');
  if (saved) {
    try { session = JSON.parse(saved); showScreen(true); loadDesigns(); }
    catch (_) { localStorage.removeItem('bs_session'); }
  }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showErr('auth-error', '');
    try {
      const data = await sbFetch('/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: $('email').value.trim(), password: $('password').value })
      });
      session = data;
      localStorage.setItem('bs_session', JSON.stringify(data));
      showScreen(true);
      await loadDesigns();
    } catch (err) { showErr('auth-error', err.message); }
  });

  $('logout-btn').addEventListener('click', () => { session = null; localStorage.removeItem('bs_session'); showScreen(false); });
  $('search-input').addEventListener('input', renderDesigns);
  $('status-filter').addEventListener('change', renderDesigns);
  $('sort-select').addEventListener('change', renderDesigns);
  $('open-add-modal').addEventListener('click', () => $('add-modal').classList.remove('hidden'));
  $('close-add-modal').addEventListener('click', () => $('add-modal').classList.add('hidden'));
  $('close-edit-modal').addEventListener('click', () => $('edit-modal').classList.add('hidden'));
  $('add-design-form').addEventListener('submit', handleCreateDesign);

  $('design-file').addEventListener('change', (e) => {
    const f = e.target.files.item(0);
    if (!f) return;
    $('file-preview').src = URL.createObjectURL(f);
    $('preview-wrap').classList.remove('hidden');
    if (!$('design-name').value) $('design-name').value = f.name.replace(/\.[^.]+$/, '');
  });

    const bind = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };

  bind('zoom-slider', 'input', (e) => { editorState.scale = parseFloat(e.target.value); drawEditorCanvas(); });
  bind('center-btn', 'click', () => { editorState.x = 0; editorState.y = 0; drawEditorCanvas(); });
  bind('upscale-btn', 'click', () => { editorState.upscale = editorState.upscale === 1 ? 2 : (editorState.upscale === 2 ? 4 : 1); updateUpscaleBtn(); });
  bind('save-edit-btn', 'click', saveEditorPreview);
  bind('clear-cache-btn', 'click', clearPreviewCache);

  bind('open-print-modal', 'click', openPrintModal);
  bind('close-print-modal', 'click', () => $('print-modal').classList.add('hidden'));
  bind('toggle-profile-cfg', 'click', () => $('profile-cfg-box').classList.toggle('hidden'));
  bind('profile-select', 'change', applyProfileToInputs);
  bind('cfg-cols', 'input', updateSheetCounter);
  bind('cfg-rows', 'input', updateSheetCounter);

  bind('save-profile-btn', 'click', async () => {
    const p = getCurrentProfile();
    if (!p) return;
    await sbFetch(`/rest/v1/print_profiles?id=eq.${p.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image_diameter_mm: Number($('cfg-diam').value),
        columns_count: Number($('cfg-cols').value),
        rows_count: Number($('cfg-rows').value),
        horizontal_gap_mm: Number($('cfg-gapx').value),
        vertical_gap_mm: Number($('cfg-gapy').value)
      })
    });
    profiles = [];
    await openPrintModal();
  });

  bind('temp-print-file', 'change', (e) => {
    for (const f of e.target.files) {
      changePrintQty('tmp_' + Date.now() + Math.random(), 1, { name: f.name, url: URL.createObjectURL(f) });
    }
    e.target.value = '';
  });

  document.querySelectorAll('[data-pfilter]').forEach((btn) => btn.addEventListener('click', () => {
    printFilter = btn.dataset.pfilter;
    document.querySelectorAll('[data-pfilter]').forEach((b) => b.classList.toggle('active', b === btn));
    renderPrintList();
  }));

  bind('gen-pdf-btn', 'click', () => exportSheet('pdf'));
  bind('gen-jpg-btn', 'click', () => exportSheet('jpg'));
  bind('confirm-print-btn', 'click', confirmActualPrint);

    const p = getCurrentProfile();
    if (!p) return;
    await sbFetch(`/rest/v1/print_profiles?id=eq.${p.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image_diameter_mm: Number($('cfg-diam').value),
        columns_count: Number($('cfg-cols').value),
        rows_count: Number($('cfg-rows').value),
        horizontal_gap_mm: Number($('cfg-gapx').value),
        vertical_gap_mm: Number($('cfg-gapy').value)
      })
    });
    profiles = [];
    await openPrintModal();
  });

  $('temp-print-file').addEventListener('change', (e) => {
    for (const f of e.target.files) {
      changePrintQty('tmp_' + Date.now() + Math.random(), 1, { name: f.name, url: URL.createObjectURL(f) });
    }
    e.target.value = '';
  });

  document.querySelectorAll('[data-pfilter]').forEach((btn) => btn.addEventListener('click', () => {
    printFilter = btn.dataset.pfilter;
    document.querySelectorAll('[data-pfilter]').forEach((b) => b.classList.toggle('active', b === btn));
    renderPrintList();
  }));

  $('gen-pdf-btn').addEventListener('click', () => exportSheet('pdf'));
  $('gen-jpg-btn').addEventListener('click', () => exportSheet('jpg'));
  $('confirm-print-btn').addEventListener('click', confirmActualPrint);

  let drag = null;
  const cv = $('editor-canvas');
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); drag = { sx: e.clientX - editorState.x, sy: e.clientY - editorState.y }; });
  cv.addEventListener('pointermove', (e) => { if (!drag) return; editorState.x = e.clientX - drag.sx; editorState.y = e.clientY - drag.sy; drawEditorCanvas(); });
  cv.addEventListener('pointerup', () => { drag = null; });
});


