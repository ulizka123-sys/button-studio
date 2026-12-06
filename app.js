const PROJECT_ID = 'gkssqolsdmhapljiqwll';
const URL_BASE = `https://${PROJECT_ID}.supabase.co`;
const API_KEY = 'sb_publishable_xcERzuAvwWSSI329kgZzdg_wv-cyRNC';
const BUCKET = 'button-designs';

let session = null;
let designs = [];
let activeDesign = null;
let editorState = { scale: 1, x: 0, y: 0, upscale: 1, img: null };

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
  if (session && session.access_token) {
    h['Authorization'] = `Bearer ${session.access_token}`;
  }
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
  if (!res.ok) throw new Error('Не удалось загрузить файл в Storage');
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
  const empty = $('empty-state');
  const q = ($('search-input').value || '').toLowerCase().trim();
  const sort = $('sort-select').value;

  let list = designs.filter((d) => d.name.toLowerCase().includes(q));
  if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === 'stock') list.sort((a, b) => (b.stock_quantity || 0) - (a.stock_quantity || 0));

  empty.classList.toggle('hidden', list.length > 0);
  grid.innerHTML = list.map((d) => {
    const isPrinted = d.status === 'printed';
    const stLabel = isPrinted ? 'Напечатан' : (d.status === 'archived' ? 'Архив' : 'Не печатался');
    return `
      <div class="design-card" onclick="openEditor('${d.id}')">
        <div class="thumb"><img src="${d._thumbUrl || ''}" alt="" /></div>
        <div style="font-weight:600; font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${d.name}</div>
        <span class="st ${isPrinted ? 'st-printed' : ''}">${stLabel}</span>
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
  const desc = $('design-desc').value.trim();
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
        description: desc || null,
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
    const newItem = Array.isArray(created) ? created.at(0) : created;
    if (newItem && newItem.id) openEditor(newItem.id);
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
  editorState = {
    scale: c.scale || 1,
    x: c.x || 0,
    y: c.y || 0,
    upscale: c.upscale || 2,
    img: null
  };

  $('edit-title').textContent = activeDesign.name;
  $('zoom-slider').value = editorState.scale;
  updateUpscaleBtn();
  $('edit-modal').classList.remove('hidden');

  const url = await getSignedUrl(activeDesign.original_path);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    editorState.img = img;
    drawEditorCanvas();
  };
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
  const cy = size / 2;
  const rOuter = size * 0.46; // 44 мм (загиб)
  const rInner = rOuter * (35 / 44); // 35 мм (лицо)

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, size, size);

  if (editorState.img) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
    ctx.clip();

    const img = editorState.img;
    const base = Math.max((rOuter * 2) / img.width, (rOuter * 2) / img.height);
    const s = base * editorState.scale;
    const w = img.width * s;
    const h = img.height * s;
    ctx.drawImage(img, cx - w / 2 + editorState.x, cy - h / 2 + editorState.y, w, h);
    ctx.restore();
  }

  // Пунктир — загиб 44 мм
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Зелёный круг — лицевая часть 35 мм
  ctx.strokeStyle = '#059669';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, rInner, 0, Math.PI * 2);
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
    const outSize = 520 * mult; // 44 мм при 300 DPI = 520 px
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
    const base = Math.max(outSize / img.width, outSize / img.height);
    const s = base * editorState.scale;
    const w = img.width * s;
    const h = img.height * s;

    ctx.drawImage(
      img,
      outSize / 2 - w / 2 + editorState.x * ratio,
      outSize / 2 - h / 2 + editorState.y * ratio,
      w,
      h
    );

    const blob = await new Promise((r) => out.toBlob(r, 'image/png', 1.0));
    const prevPath = `${session.user.id}/prev_${activeDesign.id}.png`;
    await uploadBlob(prevPath, blob, 'image/png');

    await sbFetch(`/rest/v1/designs?id=eq.${activeDesign.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preview_path: prevPath,
        composition: {
          scale: editorState.scale,
          x: editorState.x,
          y: editorState.y,
          upscale: mult
        },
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

window.addEventListener('DOMContentLoaded', () => {
  const saved = localStorage.getItem('bs_session');
  if (saved) {
    try {
      session = JSON.parse(saved);
      showScreen(true);
      loadDesigns();
    } catch (_) {
      localStorage.removeItem('bs_session');
    }
  }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showErr('auth-error', '');
    const btn = $('login-btn');
    btn.disabled = true;
    try {
      const data = await sbFetch('/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: $('email').value.trim(),
          password: $('password').value
        })
      });
      session = data;
      localStorage.setItem('bs_session', JSON.stringify(data));
      showScreen(true);
      await loadDesigns();
    } catch (err) {
      showErr('auth-error', err.message);
    } finally {
      btn.disabled = false;
    }
  });

  $('logout-btn').addEventListener('click', () => {
    session = null;
    localStorage.removeItem('bs_session');
    showScreen(false);
  });

  $('search-input').addEventListener('input', renderDesigns);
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

  $('zoom-slider').addEventListener('input', (e) => {
    editorState.scale = parseFloat(e.target.value);
    drawEditorCanvas();
  });

  $('center-btn').addEventListener('click', () => {
    editorState.x = 0;
    editorState.y = 0;
    drawEditorCanvas();
  });

  $('upscale-btn').addEventListener('click', () => {
    editorState.upscale = editorState.upscale === 1 ? 2 : (editorState.upscale === 2 ? 4 : 1);
    updateUpscaleBtn();
  });

  $('save-edit-btn').addEventListener('click', saveEditorPreview);

  let drag = null;
  const cv = $('editor-canvas');
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    drag = { sx: e.clientX - editorState.x, sy: e.clientY - editorState.y };
  });
  cv.addEventListener('pointermove', (e) => {
    if (!drag) return;
    editorState.x = e.clientX - drag.sx;
    editorState.y = e.clientY - drag.sy;
    drawEditorCanvas();
  });
  cv.addEventListener('pointerup', () => { drag = null; });
});
                        
