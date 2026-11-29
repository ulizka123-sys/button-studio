const URL_BASE = 'https://supabase.co';
const API_KEY = 'sb_publishable_xcERzuAvwWSSI329kgZzdg_wv-cyRNC';
const stMap = { not_printed: 'Не напечатан', printed: 'Напечатан', archived: 'В архиве' };
let session = JSON.parse(localStorage.getItem('bs_session') || 'null');
let allDesigns = [], editingDesign = null, editImg = null;
let edState = { x: 0, y: 0, scale: 1, upscale: 1 };

const showErr = (id, msg) => { const el = document.getElementById(id); el.textContent = msg; el.classList.remove('hidden'); };
const headers = (extra = {}) => Object.assign({ 'apikey': API_KEY, 'Authorization': 'Bearer ' + (session?.access_token || API_KEY) }, extra);

function updateUI() {
  const logged = !!(session && session.access_token && session.user);
  document.getElementById('auth-screen').classList.toggle('hidden', logged);
  document.getElementById('app-screen').classList.toggle('hidden', !logged);
  if (logged) loadDesigns();
}

document.getElementById('login-form').onsubmit = async (e) => {
  e.preventDefault();
  const btn = document.getElementById('login-btn');
  btn.disabled = true; btn.textContent = 'Вход...';
  try {
    const res = await fetch(URL_BASE + '/auth/v1/token?grant_type=password', {
      method: 'POST', headers: { 'apikey': API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: document.getElementById('email').value.trim(), password: document.getElementById('password').value })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error_description || data.msg || JSON.stringify(data));
    session = data; localStorage.setItem('bs_session', JSON.stringify(session)); updateUI();
  } catch (err) { showErr('auth-error', err.message); }
  finally { btn.disabled = false; btn.textContent = 'Войти'; }
};

document.getElementById('logout-btn').onclick = () => { session = null; localStorage.removeItem('bs_session'); updateUI(); };

async function signPath(p) {
  if (!p) return '';
  const r = await fetch(URL_BASE + '/storage/v1/object/sign/button-designs/' + p, {
    method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify({ expiresIn: 3600 })
  });
  const s = await r.json();
  return s.signedURL ? (URL_BASE + '/storage/v1' + s.signedURL) : '';
}

async function loadDesigns() {
  document.getElementById('app-error').classList.add('hidden');
  const res = await fetch(URL_BASE + '/rest/v1/designs?select=*&order=created_at.desc', { headers: headers() });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401) { session = null; localStorage.removeItem('bs_session'); return updateUI(); }
    return showErr('app-error', data.message || JSON.stringify(data));
  }
  allDesigns = await Promise.all((data || []).map(async (d) => ({ ...d, thumbUrl: await signPath(d.preview_path || d.original_path) })));
  render();
}

function render() {
  const q = document.getElementById('search-input').value.toLowerCase().trim();
  const sort = document.getElementById('sort-select').value;
  let list = allDesigns.filter(d => (d.name || '').toLowerCase().includes(q));
  if (sort === 'name') list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  if (sort === 'stock') list.sort((a, b) => (b.stock_quantity || 0) - (a.stock_quantity || 0));
  document.getElementById('empty-state').classList.toggle('hidden', list.length > 0);
  document.getElementById('designs-grid').innerHTML = list.map(d => `
    <div class="design-card" onclick="openEditor('${d.id}')">
      <div class="thumb">${d.thumbUrl ? `<img src="${d.thumbUrl}" />` : 'Фото'}</div>
      <div style="font-weight:600; font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${d.name}</div>
      <span class="st ${d.status === 'printed' ? 'st-printed' : ''}">${stMap[d.status] || 'Не напечатан'}</span>
      <div class="meta"><span>Напеч: <b>${d.printed_total || 0}</b></span><span>Остаток: <b style="color:#059669">${d.stock_quantity || 0}</b></span></div>
    </div>`).join('');
}

document.getElementById('search-input').oninput = render;
document.getElementById('sort-select').onchange = render;
                 const modal = document.getElementById('add-modal');
document.getElementById('open-add-modal').onclick = () => { document.getElementById('add-design-form').reset(); document.getElementById('preview-wrap').classList.add('hidden'); document.getElementById('upload-error').classList.add('hidden'); modal.classList.remove('hidden'); };
document.getElementById('close-add-modal').onclick = () => modal.classList.add('hidden');
document.getElementById('design-file').onchange = (e) => {
  const f = e.target.files.item(0);
  if (f) { document.getElementById('file-preview').src = URL.createObjectURL(f); document.getElementById('preview-wrap').classList.remove('hidden'); }
};

document.getElementById('add-design-form').onsubmit = async (e) => {
  e.preventDefault();
  const f = document.getElementById('design-file').files.item(0);
  if (!f || !session?.user) return;
  const btn = document.getElementById('save-design-btn');
  document.getElementById('upload-error').classList.add('hidden');
  btn.disabled = true; btn.textContent = 'Загрузка...';
  const ext = (f.name.split('.').pop() || 'png').toLowerCase();
  const path = `${session.user.id}/${Date.now()}_orig.${ext}`;
  try {
    const upRes = await fetch(URL_BASE + '/storage/v1/object/button-designs/' + path, {
      method: 'POST', headers: headers({ 'Content-Type': f.type || 'image/jpeg' }), body: f
    });
    if (!upRes.ok) { const uErr = await upRes.json(); throw new Error(uErr.message || 'Ошибка загрузки фото'); }

    const dbRes = await fetch(URL_BASE + '/rest/v1/designs', {
      method: 'POST', headers: headers({ 'Content-Type': 'application/json', 'Prefer': 'return=representation' }),
      body: JSON.stringify({ user_id: session.user.id, name: document.getElementById('design-name').value.trim(), description: document.getElementById('design-desc').value.trim() || null, original_path: path, status: 'not_printed', printed_total: 0, stock_quantity: 0 })
    });
    const inserted = await dbRes.json();
    if (!dbRes.ok) {
      await fetch(URL_BASE + '/storage/v1/object/button-designs/' + path, { method: 'DELETE', headers: headers() });
      throw new Error(inserted.message || JSON.stringify(inserted));
    }
    const created = Array.isArray(inserted) ? inserted.at(0) : inserted;
    modal.classList.add('hidden');
    await loadDesigns();
    if (created?.id) openEditor(created.id);
  } catch (err) { showErr('upload-error', err.message || 'Ошибка соединения'); }
  finally { btn.disabled = false; btn.textContent = 'Сохранить и открыть редактор'; }
};

const canvas = document.getElementById('editor-canvas');
const ctx = canvas.getContext('2d');

window.openEditor = async (id) => {
  editingDesign = allDesigns.find(d => d.id === id);
  if (!editingDesign) return;
  document.getElementById('edit-title').textContent = editingDesign.name;
  document.getElementById('edit-error').classList.add('hidden');
  document.getElementById('edit-modal').classList.remove('hidden');
  const origUrl = await signPath(editingDesign.original_path);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    editImg = img;
    const c = editingDesign.composition || {};
    edState = { x: c.x || 0, y: c.y || 0, scale: c.scale || (220 / Math.min(img.width, img.height)), upscale: c.upscale || 1 };
    document.getElementById('zoom-slider').value = edState.scale;
    document.getElementById('upscale-btn').classList.toggle('active', edState.upscale > 1);
    document.getElementById('upscale-btn').textContent = edState.upscale > 1 ? `✨ Апскейл ${edState.upscale}x` : '✨ Апскейл 2x';
    drawEditor();
  };
  img.src = origUrl;
};

function drawEditor() {
  if (!editImg) return;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 260, 260);
  ctx.save(); ctx.translate(130 + edState.x, 130 + edState.y); ctx.scale(edState.scale, edState.scale);
  ctx.drawImage(editImg, -editImg.width / 2, -editImg.height / 2); ctx.restore();
  ctx.save(); ctx.fillStyle = 'rgba(15,23,42,0.45)'; ctx.beginPath(); ctx.rect(0, 0, 260, 260); ctx.arc(130, 130, 115, 0, Math.PI * 2, true); ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.setLineDash(new Array(6, 4)); ctx.beginPath(); ctx.arc(130, 130, 115, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash(new Array()); ctx.strokeStyle = '#10b981'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(130, 130, 91.5, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
}

let drag = false, sx = 0, sy = 0;
const pt = (e) => e.touches ? e.touches.item(0) : e;
canvas.onmousedown = canvas.ontouchstart = (e) => { drag = true; const p = pt(e); sx = p.clientX - edState.x; sy = p.clientY - edState.y; };
window.onmousemove = window.ontouchmove = (e) => { if (!drag) return; const p = pt(e); edState.x = p.clientX - sx; edState.y = p.clientY - sy; drawEditor(); };
window.onmouseup = window.ontouchend = () => { drag = false; };
document.getElementById('zoom-slider').oninput = (e) => { edState.scale = parseFloat(e.target.value); drawEditor(); };
document.getElementById('center-btn').onclick = () => { edState.x = 0; edState.y = 0; drawEditor(); };
document.getElementById('close-edit-modal').onclick = () => document.getElementById('edit-modal').classList.add('hidden');
document.getElementById('upscale-btn').onclick = () => {
  edState.upscale = edState.upscale === 1 ? 2 : (edState.upscale === 2 ? 4 : 1);
  document.getElementById('upscale-btn').classList.toggle('active', edState.upscale > 1);
  document.getElementById('upscale-btn').textContent = edState.upscale > 1 ? `✨ Апскейл ${edState.upscale}x` : '✨ Апскейл 2x';
};

document.getElementById('save-edit-btn').onclick = async () => {
  if (!editingDesign || !editImg) return;
  const btn = document.getElementById('save-edit-btn'); btn.disabled = true; btn.textContent = 'Сохранение...';
  try {
    const out = document.createElement('canvas'); out.width = 600; out.height = 600;
    const octx = out.getContext('2d'); octx.imageSmoothingQuality = 'high';
    const ratio = 600 / 230;
    octx.fillStyle = '#fff'; octx.fillRect(0, 0, 600, 600);
    octx.save(); octx.beginPath(); octx.arc(300, 300, 300, 0, Math.PI * 2); octx.clip();
    octx.translate(300 + edState.x * ratio, 300 + edState.y * ratio); octx.scale(edState.scale * ratio, edState.scale * ratio);
    if (edState.upscale > 1) octx.filter = 'contrast(106%) saturate(105%)';
    octx.drawImage(editImg, -editImg.width / 2, -editImg.height / 2); octx.restore();
    const blob = await new Promise(r => out.toBlob(r, 'image/png'));
    const prevPath = `${session.user.id}/${Date.now()}_print.png`;
    await fetch(URL_BASE + '/storage/v1/object/button-designs/' + prevPath, { method: 'POST', headers: headers({ 'Content-Type': 'image/png' }), body: blob });
    await fetch(URL_BASE + '/rest/v1/designs?id=eq.' + editingDesign.id, { method: 'PATCH', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify({ preview_path: prevPath, composition: edState, updated_at: new Date().toISOString() }) });
    document.getElementById('edit-modal').classList.add('hidden'); loadDesigns();
  } catch (err) { showErr('edit-error', err.message); }
  finally { btn.disabled = false; btn.textContent = 'Сохранить макет'; }
};
updateUI();
       
