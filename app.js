const PROJECT_ID = 'gkssqolsdmhapljiqwll';
const URL_BASE = 'https://' + PROJECT_ID + '.supabase.co';
const API_KEY = 'sb_publishable_xcERzuAvwWSSI329kgZzdg_wv-cyRNC';
const BUCKET = 'button-designs';

let session = null;
let designs = [];
let visibleLimit = 24;
let profiles = [];
let activeProfileId = null;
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

async function refreshSession() {
  if (!session || !session.refresh_token) return false;
  const res = await fetch(`${URL_BASE}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { 'apikey': API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: session.refresh_token })
  });
  if (!res.ok) return false;
  session = await res.json();
  localStorage.setItem('bs_session', JSON.stringify(session));
  return true;
}

async function sbFetch(path, options = {}, retry = true) {
  const res = await fetch(`${URL_BASE}${path}`, {
    ...options,
    headers: getHeaders(options.headers || {})
  });
  if (res.status === 401 && retry && await refreshSession()) {
    return sbFetch(path, options, false);
  }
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
    $('total-badge').textContent = `(${designs.length})`;
    await renderDesigns();
  } catch (e) {
    showErr('app-error', e.message);
  }
}

async function renderDesigns() {
  const grid = $('designs-grid');
  const q = ($('search-input').value || '').toLowerCase().trim();
  const st = $('status-filter').value;
  const sort = $('sort-select').value;

  let list = designs.filter((d) => d.name.toLowerCase().includes(q) && (st === 'all' || d.status === st));
  if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));

  $('empty-state').classList.toggle('hidden', list.length > 0);
  const shown = list.slice(0, visibleLimit);
  $('load-more-btn').classList.toggle('hidden', list.length <= visibleLimit);

  for (const d of shown) {
    if (!d._thumbUrl) d._thumbUrl = await getSignedUrl(d.preview_path || d.original_path);
  }

  grid.innerHTML = shown.map((d) => {
    const isPr = d.status === 'printed';
    const lbl = isPr ? 'Напечатан' : 'Не печ.';
    return `
      <div class="design-card" onclick="openEditor('${d.id}')">
        <div class="thumb"><img src="${d._thumbUrl || ''}" loading="lazy" alt="" /></div>
        <div style="font-weight:600; font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${d.name}</div>
        <span class="st ${isPr ? 'st-printed' : ''}">${lbl}</span>
      </div>`;
  }).join('');
}
async function handleCreateDesign(e) {
  e.preventDefault();
  showErr('upload-error', '');
  const files = Array.from($('design-file').files || new Array()).slice(0, 10);
  if (!files.length) return;

  const btn = $('save-design-btn');
  btn.disabled = true;
  try {
    const uid = session.user.id;
    let lastId = null;
    for (let i = 0; i < files.length; i++) {
      const file = files.at(i);
      btn.textContent = `Загрузка ${i + 1} из ${files.length}...`;
      const ext = file.name.split('.').at(-1) || 'png';
      const origPath = `${uid}/orig_${Date.now()}_${i}.${ext}`;
      await uploadBlob(origPath, file, file.type || 'image/png');

      const fallback = file.name.replace(/\.[^.]+$/, '');
      const name = (files.length === 1 && $('design-name').value.trim()) ? $('design-name').value.trim() : fallback;
      const created = await sbFetch('/rest/v1/designs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
        body: JSON.stringify({
          user_id: uid, name, original_path: origPath,
          status: 'not_printed', printed_total: 0, stock_quantity: 0,
          composition: { scale: 1, x: 0, y: 0, upscale: 2 }
        })
      });
      const item = Array.isArray(created) ? created.at(0) : created;
      if (item && item.id) lastId = item.id;
    }
    $('add-modal').classList.add('hidden');
    $('add-design-form').reset();
    $('preview-wrap').classList.add('hidden');
    await loadDesigns();
    if (files.length === 1 && lastId) openEditor(lastId);
  } catch (err) {
    showErr('upload-error', err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Сохранить';
  }
}

async function deleteActiveDesign() {
  if (!activeDesign) return;
  if (!confirm(`Удалить «${activeDesign.name}» безвозвратно?`)) return;
  try {
    await deleteBlob(activeDesign.original_path);
    await deleteBlob(activeDesign.preview_path);
    await sbFetch(`/rest/v1/designs?id=eq.${activeDesign.id}`, { method: 'DELETE' });
    $('edit-modal').classList.add('hidden');
    await loadDesigns();
  } catch (e) { showErr('edit-error', e.message); }
}
async function openEditor(designId) {
  activeDesign = designs.find((d) => d.id === designId);
  if (!activeDesign) return;
  showErr('edit-error', '');
  const c = activeDesign.composition || {};
  editorState = { scale: c.scale || 1, x: c.x || 0, y: c.y || 0, upscale: c.upscale || 2, img: null };

  $('edit-name-input').value = activeDesign.name || '';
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
  ctx.strokeStyle = '#059669';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cx, rOuter, 0, Math.PI * 2);
  ctx.stroke();
}

async function saveEditorPreview() {
  if (!activeDesign || !editorState.img) return;
  showErr('edit-error', '');
  const btn = $('save-edit-btn');
  btn.disabled = true; btn.textContent = 'Сохранение...';
  try {
    const mult = editorState.upscale || 1;
    const outSize = 520 * mult;
    const out = document.createElement('canvas');
    out.width = outSize; out.height = outSize;
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, outSize, outSize);

    const img = editorState.img;
    const ratio = outSize / ($('editor-canvas').width * 0.92);
    const s = Math.max(outSize / img.width, outSize / img.height) * editorState.scale;
    ctx.drawImage(img, outSize / 2 - (img.width * s) / 2 + editorState.x * ratio, outSize / 2 - (img.height * s) / 2 + editorState.y * ratio, img.width * s, img.height * s);

    const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.95));
    const prevPath = `${session.user.id}/prev_${activeDesign.id}.jpg`;
    if (activeDesign.preview_path && activeDesign.preview_path !== prevPath) await deleteBlob(activeDesign.preview_path);
    await uploadBlob(prevPath, blob, 'image/jpeg');

    const newName = $('edit-name-input').value.trim() || activeDesign.name;
    await sbFetch(`/rest/v1/designs?id=eq.${activeDesign.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newName, preview_path: prevPath,
        composition: { scale: editorState.scale, x: editorState.x, y: editorState.y, upscale: mult },
        updated_at: new Date().toISOString()
      })
    });
    $('edit-modal').classList.add('hidden');
    await loadDesigns();
  } catch (e) { showErr('edit-error', e.message); }
  finally { btn.disabled = false; btn.textContent = 'Сохранить макет'; }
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
  } catch (e) { showErr('edit-error', e.message); }
}
async function openPrintModal() {
  showErr('print-error', '');
  $('confirm-print-btn').classList.add('hidden');
  $('print-modal').classList.remove('hidden');
  try {
    if (!profiles.length) {
      profiles = await sbFetch('/rest/v1/print_profiles?select=*&order=created_at.asc');
      if (!profiles.length) {
        const def = await sbFetch('/rest/v1/print_profiles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
          body: JSON.stringify({
            user_id: session.user.id, name: '38 мм · 4×5',
            page_width_mm: 210, page_height_mm: 297, image_diameter_mm: 38,
            columns_count: 4, rows_count: 5, horizontal_gap_mm: 5, vertical_gap_mm: 5
          })
        });
        profiles = Array.isArray(def) ? def : new Array(def);
      }
    }
    if (!activeProfileId && profiles.length) activeProfileId = profiles.at(0).id;
    renderPresetsBar();
    applyProfileToInputs();
  } catch (e) { showErr('print-error', e.message); }
  await renderPrintList();
}

function renderPresetsBar() {
  $('presets-bar').innerHTML = profiles.map((p) => {
    const label = `${p.image_diameter_mm} мм · ${p.columns_count}×${p.rows_count}`;
    const act = p.id === activeProfileId ? 'active' : '';
    return `<button type="button" class="preset-chip ${act}" onclick="selectPreset('${p.id}')">${label}</button>`;
  }).join('');
  $('del-profile-btn').classList.toggle('hidden', profiles.length <= 1);
}

function selectPreset(id) {
  activeProfileId = id;
  renderPresetsBar();
  applyProfileToInputs();
}

function applyProfileToInputs() {
  const p = profiles.find((x) => x.id === activeProfileId) || profiles.at(0);
  if (!p) return;
  $('cfg-diam').value = p.image_diameter_mm;
  $('cfg-cols').value = p.columns_count;
  $('cfg-rows').value = p.rows_count;
  $('cfg-gapx').value = p.horizontal_gap_mm;
  $('cfg-gapy').value = p.vertical_gap_mm;
  updateSheetCounter();
}

function updateSheetCounter() {
  const total = printQueue.reduce((s, item) => s + item.qty, 0);
  $('sheet-count').textContent = total;
  $('sheet-cap').textContent = (Number($('cfg-cols').value) || 4) * (Number($('cfg-rows').value) || 5);
}

function changePrintQty(key, delta, meta = {}) {
  const idx = printQueue.findIndex((x) => x.key === key);
  if (idx === -1 && delta > 0) printQueue.push({ key, designId: meta.designId || null, name: meta.name, url: meta.url, qty: delta });
  else if (idx !== -1) {
    printQueue.at(idx).qty += delta;
    if (printQueue.at(idx).qty <= 0) printQueue.splice(idx, 1);
  }
  updateSheetCounter();
  renderPrintList();
}

async function addDbDesignToPrint(id) {
  const d = designs.find((x) => x.id === id);
  if (!d) return;
  if (!d._thumbUrl) d._thumbUrl = await getSignedUrl(d.preview_path || d.original_path);
  changePrintQty(d.id, 1, { designId: d.id, name: d.name, url: d._thumbUrl });
}

async function renderPrintList() {
  const q = ($('print-search').value || '').toLowerCase().trim();
  const tempHtml = printQueue.filter((x) => !x.designId).map((t) => `
    <div class="print-row"><span style="font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">📎 ${t.name}</span>
      <div class="qty-box"><button type="button" class="qty-btn" onclick="changePrintQty('${t.key}', -1)">-</button><b>${t.qty}</b><button type="button" class="qty-btn" onclick="changePrintQty('${t.key}', 1)">+</button></div>
    </div>`).join('');

  const filtered = designs.filter((d) => d.name.toLowerCase().includes(q) && (printFilter === 'all' || d.status === printFilter)).slice(0, 40);
  for (const d of filtered) {
    if (!d._thumbUrl) d._thumbUrl = await getSignedUrl(d.preview_path || d.original_path);
  }

  const dbHtml = filtered.map((d) => {
    const qty = (printQueue.find((x) => x.key === d.id) || { qty: 0 }).qty;
    return `<div class="print-row">
      <div style="display:flex; align-items:center; gap:8px; min-width:0; flex:1;">
        <img src="${d._thumbUrl || ''}" class="mini-avatar" />
        <span style="font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${d.name}</span>
      </div>
      <div class="qty-box"><button type="button" class="qty-btn" onclick="changePrintQty('${d.id}', -1)">-</button><b>${qty}</b><button type="button" class="qty-btn" onclick="addDbDesignToPrint('${d.id}')">+</button></div>
    </div>`;
  }).join('');
  $('print-items-list').innerHTML = tempHtml + dbHtml;
}
async function buildSheetCanvases() {
  const slots = new Array();
  for (const item of printQueue) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = item.url; });
    for (let i = 0; i < item.qty; i++) slots.push(img);
  }
  if (!slots.length) throw new Error('Добавьте хотя бы один значок на лист');

  const diam = Number($('cfg-diam').value) || 38, cols = Number($('cfg-cols').value) || 4, rows = Number($('cfg-rows').value) || 5;
  const gapX = Number($('cfg-gapx').value) || 5, gapY = Number($('cfg-gapy').value) || 5, perPage = cols * rows;
  const pxPerMm = 300 / 25.4, pageW = Math.round(210 * pxPerMm), pageH = Math.round(297 * pxPerMm);
  const dPx = diam * pxPerMm, gxPx = gapX * pxPerMm, gyPx = gapY * pxPerMm;
  const startX = (pageW - (cols * dPx + (cols - 1) * gxPx)) / 2, startY = (pageH - (rows * dPx + (rows - 1) * gyPx)) / 2;

  const pages = new Array();
  for (let p = 0; p < Math.ceil(slots.length / perPage); p++) {
    const cv = document.createElement('canvas');
    cv.width = pageW; cv.height = pageH;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, pageW, pageH);
    for (let i = 0; i < perPage; i++) {
      const img = slots.at(p * perPage + i);
      if (!img) break;
      const cx = startX + (i % cols) * (dPx + gxPx) + dPx / 2, cy = startY + Math.floor(i / cols) * (dPx + gyPx) + dPx / 2;
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, dPx / 2, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(img, cx - dPx / 2, cy - dPx / 2, dPx, dPx); ctx.restore();
    }
    pages.push(cv);
  }
  return pages;
}

function downloadBlob(blob, filename) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click();
}

async function exportSheet(mode) {
  showErr('print-error', '');
  try {
    const pages = await buildSheetCanvases();
    const stamp = new Date().toISOString().slice(0, 10);
    if (mode === 'jpg') {
      for (let i = 0; i < pages.length; i++) downloadBlob(await new Promise((r) => pages.at(i).toBlob(r, 'image/jpeg', 0.96)), `buttons_A4_${stamp}_p${i + 1}.jpg`);
    } else {
      const enc = new TextEncoder(), chunks = new Array(), xref = new Array();
      let offset = 0;
      const pushStr = (s) => { const b = enc.encode(s); chunks.push(b); offset += b.length; };
      pushStr('%PDF-1.4\n');
      xref.push(offset); pushStr('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n');
      xref.push(offset); pushStr(`2 0 obj << /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${pages.length} >> endobj\n`);
      for (let i = 0; i < pages.length; i++) {
        const cv = pages.at(i), jpgBuf = new Uint8Array(await (await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.94))).arrayBuffer());
        const pObj = 3 + i * 3, stream = 'q 595.28 0 0 841.89 0 0 cm /Im0 Do Q';
        xref.push(offset); pushStr(`${pObj} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ${pObj + 2} 0 R >> >> /Contents ${pObj + 1} 0 R >> endobj\n`);
        xref.push(offset); pushStr(`${pObj + 1} 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj\n`);
        xref.push(offset); pushStr(`${pObj + 2} 0 obj << /Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpgBuf.length} >> stream\n`);
        chunks.push(jpgBuf); offset += jpgBuf.length; pushStr('\nendstream endobj\n');
      }
      const xrefPos = offset;
      pushStr(`xref\n0 ${xref.length}\n0000000000 65535 f \n`);
      for (let i = 1; i < xref.length; i++) pushStr(String(xref.at(i)).padStart(10, '0') + ' 00000 n \n');
      pushStr(`trailer << /Size ${xref.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);
      downloadBlob(new Blob(chunks, { type: 'application/pdf' }), `buttons_A4_${stamp}.pdf`);
    }
    if (printQueue.some((x) => x.designId)) $('confirm-print-btn').classList.remove('hidden');
  } catch (e) { showErr('print-error', e.message); }
}

async function markDesignsAsPrinted() {
  const dbItems = printQueue.filter((x) => x.designId);
  const btn = $('confirm-print-btn'); btn.disabled = true;
  try {
    for (const item of dbItems) {
      const d = designs.find((x) => x.id === item.designId);
      if (!d) continue;
      await sbFetch(`/rest/v1/designs?id=eq.${d.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'printed', printed_total: (d.printed_total || 0) + item.qty })
      });
    }
    printQueue = new Array();
    $('print-modal').classList.add('hidden');
    await loadDesigns();
  } catch (e) { showErr('print-error', e.message); } finally { btn.disabled = false; }
}

window.addEventListener('DOMContentLoaded', () => {
  const bind = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  const saved = localStorage.getItem('bs_session');
  if (saved) {
    try { session = JSON.parse(saved); showScreen(true); loadDesigns(); }
    catch (_) { localStorage.removeItem('bs_session'); }
  }
  bind('login-form', 'submit', async (e) => {
    e.preventDefault(); showErr('auth-error', '');
    try {
      const data = await sbFetch('/auth/v1/token?grant_type=password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: $('email').value.trim(), password: $('password').value }) });
      session = data; localStorage.setItem('bs_session', JSON.stringify(data)); showScreen(true); await loadDesigns();
    } catch (err) { showErr('auth-error', err.message); }
  });
  bind('logout-btn', 'click', () => { session = null; localStorage.removeItem('bs_session'); showScreen(false); });
  bind('search-input', 'input', () => { visibleLimit = 24; renderDesigns(); });
  bind('status-filter', 'change', () => { visibleLimit = 24; renderDesigns(); });
  bind('sort-select', 'change', renderDesigns);
  bind('load-more-btn', 'click', () => { visibleLimit += 24; renderDesigns(); });
  bind('open-add-modal', 'click', () => $('add-modal').classList.remove('hidden'));
  bind('close-add-modal', 'click', () => $('add-modal').classList.add('hidden'));
  bind('close-edit-modal', 'click', () => $('edit-modal').classList.add('hidden'));
  bind('clear-add-name', 'click', () => { $('design-name').value = ''; $('design-name').focus(); });
  bind('clear-edit-name', 'click', () => { $('edit-name-input').value = ''; $('edit-name-input').focus(); });
  bind('add-design-form', 'submit', handleCreateDesign);
  bind('design-file', 'change', (e) => {
    const f = e.target.files.item(0); if (!f) return;
    $('file-preview').src = URL.createObjectURL(f); $('preview-wrap').classList.remove('hidden');
    if (e.target.files.length === 1 && !$('design-name').value) $('design-name').value = f.name.replace(/\.[^.]+$/, '');
  });
  bind('center-btn', 'click', () => { editorState.x = 0; editorState.y = 0; editorState.scale = 1; drawEditorCanvas(); });
  bind('upscale-btn', 'click', () => { editorState.upscale = editorState.upscale === 1 ? 2 : (editorState.upscale === 2 ? 4 : 1); updateUpscaleBtn(); });
  bind('save-edit-btn', 'click', saveEditorPreview);
  bind('clear-cache-btn', 'click', clearPreviewCache);
  bind('delete-design-btn', 'click', deleteActiveDesign);
  bind('open-print-modal', 'click', openPrintModal);
  bind('close-print-modal', 'click', () => $('print-modal').classList.add('hidden'));
  bind('toggle-profile-cfg', 'click', () => $('profile-cfg-box').classList.toggle('hidden'));
  bind('cfg-cols', 'input', updateSheetCounter);
  bind('cfg-rows', 'input', updateSheetCounter);
  bind('print-search', 'input', renderPrintList);

  bind('save-profile-btn', 'click', async () => {
    const d = Number($('cfg-diam').value) || 38, c = Number($('cfg-cols').value) || 4, r = Number($('cfg-rows').value) || 5;
    const created = await sbFetch('/rest/v1/print_profiles', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
      body: JSON.stringify({ user_id: session.user.id, name: `${d} мм · ${c}×${r}`, page_width_mm: 210, page_height_mm: 297, image_diameter_mm: d, columns_count: c, rows_count: r, horizontal_gap_mm: Number($('cfg-gapx').value) || 5, vertical_gap_mm: Number($('cfg-gapy').value) || 5 })
    });
    const item = Array.isArray(created) ? created.at(0) : created;
    profiles = new Array(); activeProfileId = item ? item.id : null;
    await openPrintModal();
  });

  bind('del-profile-btn', 'click', async () => {
    if (!activeProfileId || profiles.length <= 1) return;
    await sbFetch(`/rest/v1/print_profiles?id=eq.${activeProfileId}`, { method: 'DELETE' });
    profiles = new Array(); activeProfileId = null;
    await openPrintModal();
  });

  bind('temp-print-file', 'change', (e) => {
    for (const f of e.target.files) changePrintQty('tmp_' + Date.now() + Math.random(), 1, { name: f.name, url: URL.createObjectURL(f) });
    e.target.value = '';
  });

  document.querySelectorAll('[data-pfilter]').forEach((btn) => btn.addEventListener('click', () => {
    printFilter = btn.dataset.pfilter;
    document.querySelectorAll('[data-pfilter]').forEach((b) => b.classList.toggle('active', b === btn));
    renderPrintList();
  }));

  bind('gen-pdf-btn', 'click', () => exportSheet('pdf'));
  bind('gen-jpg-btn', 'click', () => exportSheet('jpg'));
  bind('confirm-print-btn', 'click', markDesignsAsPrinted);

  const cv = $('editor-canvas');
  let touch = { mode: '', sx: 0, sy: 0, dist: 0, baseScale: 1 };
  if (cv) {
    cv.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (e.touches.length === 1) {
        const t = e.touches.item(0);
        touch = { mode: 'pan', sx: t.clientX - editorState.x, sy: t.clientY - editorState.y, dist: 0, baseScale: editorState.scale };
      } else if (e.touches.length === 2) {
        const t1 = e.touches.item(0), t2 = e.touches.item(1);
        touch = { mode: 'pinch', sx: 0, sy: 0, dist: Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY), baseScale: editorState.scale };
      }
    }, { passive: false });
    cv.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (touch.mode === 'pan' && e.touches.length === 1) {
        const t = e.touches.item(0);
        editorState.x = t.clientX - touch.sx; editorState.y = t.clientY - touch.sy;
        drawEditorCanvas();
      } else if (touch.mode === 'pinch' && e.touches.length === 2 && touch.dist > 0) {
        const t1 = e.touches.item(0), t2 = e.touches.item(1);
        const curDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        editorState.scale = Math.min(4, Math.max(0.2, touch.baseScale * (curDist / touch.dist)));
        drawEditorCanvas();
      }
    }, { passive: false });
  }
});
  
