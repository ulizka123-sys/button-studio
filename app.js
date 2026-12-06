const URL_BASE = 'https://gkssqolsdmhapljiqwll.supabase.co';
const API_KEY = 'sb_publishable_xcERzuAvwWSSI329kgZzdg_wv-cyRNC';
const BUCKET = 'button-designs';

let session = null;
let designs = [];
let activeDesign = null;
let editorState = { scale: 1, x: 0, y: 0, upscale: 2, img: null };

const $ = (id) => document.getElementById(id);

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
    const errText = await res.text();
    throw new Error(errText || `HTTP ${res.status}`);
  }
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : res.text();
}

async function signIn(email, password) {
  const data = await sbFetch('/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  session = data;
  localStorage.setItem('bs_session', JSON.stringify(data));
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
    headers: getHeaders({
      'Content-Type': contentType,
      'x-upsert': 'true'
    }),
    body: blob
  });
  if (!res.ok) throw new Error('Ошибка загрузки файла в Storage');
}
async function loadDesigns() {
  const listEl = $('designs-list');
  if (listEl) listEl.innerHTML = '<p>Загрузка макетов...</p>';
  try {
    designs = await sbFetch('/rest/v1/designs?select=*&order=created_at.desc');
    for (const d of designs) {
      const targetPath = d.preview_path || d.original_path;
      d._thumbUrl = await getSignedUrl(targetPath);
    }
    renderDesigns();
  } catch (e) {
    if (listEl) listEl.innerHTML = `<p style="color:red">Ошибка: ${e.message}</p>`;
  }
}

function renderDesigns() {
  const listEl = $('designs-list');
  if (!listEl) return;
  if (!designs.length) {
    listEl.innerHTML = '<p>Пока нет дизайнов. Загрузите первый!</p>';
    return;
  }
  listEl.innerHTML = designs.map((d) => `
    <div class="design-card" onclick="openEditor('${d.id}')">
      <img src="${d._thumbUrl || ''}" alt="${d.name}" />
      <div class="card-info">
        <strong>${d.name}</strong>
        <span>Остаток: ${d.stock_quantity || 0} шт. | Статус: ${d.status}</span>
      </div>
    </div>
  `).join('');
}

async function createDesign(file, name) {
  if (!session || !session.user) throw new Error('Нет активной сессии');
  const userId = session.user.id;
  const ext = file.name.split('.').at(-1) || 'png';
  const origPath = `${userId}/orig_${Date.now()}.${ext}`;

  await uploadBlob(origPath, file, file.type || 'image/png');

  const payload = {
    user_id: userId,
    name: name || file.name,
    original_path: origPath,
    status: 'not_printed',
    printed_total: 0,
    stock_quantity: 0,
    composition: { scale: 1, x: 0, y: 0, upscale: 2 }
  };

  await sbFetch('/rest/v1/designs', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Prefer': 'return=representation'
    },
    body: JSON.stringify(payload)
  });

  await loadDesigns();
}
async function openEditor(designId) {
  activeDesign = designs.find((item) => item.id === designId);
  if (!activeDesign) return;

  const comp = activeDesign.composition || {};
  editorState = {
    scale: comp.scale || 1,
    x: comp.x || 0,
    y: comp.y || 0,
    upscale: comp.upscale || 2,
    img: null
  };

  const modal = $('editor-modal');
  if (modal) modal.style.display = 'block';

  const origUrl = await getSignedUrl(activeDesign.original_path);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    editorState.img = img;
    drawEditorCanvas();
  };
  img.src = origUrl;
}

function drawEditorCanvas() {
  const canvas = $('editor-canvas');
  if (!canvas || !editorState.img) return;
  const ctx = canvas.getContext('2d');
  const size = canvas.width;
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.45, 0, Math.PI * 2);
  ctx.clip();

  const img = editorState.img;
  const baseScale = Math.max((size * 0.9) / img.width, (size * 0.9) / img.height);
  const s = baseScale * editorState.scale;
  const w = img.width * s;
  const h = img.height * s;
  ctx.drawImage(img, cx - w / 2 + editorState.x, cy - h / 2 + editorState.y, w, h);
  ctx.restore();

  // Внешний контур вырезки (загиб 44 мм)
  ctx.strokeStyle = '#ff3b30';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.45, 0, Math.PI * 2);
  ctx.stroke();

  // Внутренний контур лицевой части значка (35 мм -> 35/44 ≈ 0.795)
  ctx.strokeStyle = '#34c759';
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.45 * (35 / 44), 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
}
async function saveEditorPreview() {
  if (!activeDesign || !editorState.img) return;
  const mult = Number(editorState.upscale) || 2;
  // 44 мм при 300 DPI ≈ 520 px; при 2x = 1040 px, при 4x = 2080 px
  const outSize = 520 * mult;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = outSize;
  outCanvas.height = outSize;
  const ctx = outCanvas.getContext('2d');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outSize, outSize);

  const img = editorState.img;
  const previewCanvas = $('editor-canvas');
  const ratio = outSize / (previewCanvas.width * 0.9);
  const baseScale = Math.max(outSize / img.width, outSize / img.height);
  const s = baseScale * editorState.scale;
  const w = img.width * s;
  const h = img.height * s;

  ctx.drawImage(
    img,
    outSize / 2 - w / 2 + editorState.x * ratio,
    outSize / 2 - h / 2 + editorState.y * ratio,
    w,
    h
  );

  const blob = await new Promise((r) => outCanvas.toBlob(r, 'image/png', 1.0));
  const previewPath = `${session.user.id}/prev_${activeDesign.id}.png`;
  await uploadBlob(previewPath, blob, 'image/png');

  await sbFetch(`/rest/v1/designs?id=eq.${activeDesign.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      preview_path: previewPath,
      composition: {
        scale: editorState.scale,
        x: editorState.x,
        y: editorState.y,
        upscale: mult
      },
      updated_at: new Date().toISOString()
    })
  });

  const modal = $('editor-modal');
  if (modal) modal.style.display = 'none';
  await loadDesigns();
}

window.addEventListener('DOMContentLoaded', () => {
  const saved = localStorage.getItem('bs_session');
  if (saved) {
    session = JSON.parse(saved);
    loadDesigns();
  }
});
                                                         
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;

  // Перехват кнопки входа (по ID или тексту на кнопке)
  if (btn.id === 'login-btn' || btn.textContent.includes('Войти')) {
    e.preventDefault();
    const emailInput = document.querySelector('input[type="email"]');
    const passInput = document.querySelector('input[type="password"]');
    if (!emailInput || !passInput) return alert('Не найдены поля email/пароль');

    try {
      btn.disabled = true;
      await signIn(emailInput.value.trim(), passInput.value);
      const authBox = $('auth-section') || $('login-screen') || emailInput.closest('form, div');
      if (authBox) authBox.style.display = 'none';
      await loadDesigns();
    } catch (err) {
      alert('Ошибка входа: ' + err.message);
    } finally {
      btn.disabled = false;
    }
  }
});
