/* 3500 汉字 — app.js (Giai đoạn 3, v2)
 * Browse + Flashcard SRS + Quiz + Progress tracking (localStorage)
 */
(() => {
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));

  const STORAGE_KEY = '3500hz_progress_v1';
  const DAY_MS = 86400 * 1000;
  const TEN_MIN_MS = 10 * 60 * 1000;

  const state = {
    index: null,
    chunkCache: new Map(),
    activeChunkIdx: 0,
    detailChar: null,
    searchAbort: 0,
    currentView: 'browse',
    progress: { version: 1, cards: {}, stats: { totalReviews: 0, lastReviewAt: 0 } },
    flash: { deck: [], pos: 0, revealed: false, reviewed: 0, sessionStats: { '1':0,'2':0,'3':0,'4':0 } },
    quiz: { qs: [], pos: 0, correct: 0, wrong: 0, wrongs: [], answered: false },
  };

  async function fetchJSON(path) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(`HTTP ${r.status} fetching ${path}`);
    return r.json();
  }

  async function getChunk(fileName) {
    if (state.chunkCache.has(fileName)) return state.chunkCache.get(fileName);
    const data = await fetchJSON(`data/${fileName}`);
    state.chunkCache.set(fileName, data);
    return data;
  }

  async function getCharData(ch) {
    const info = state.index.lookup[ch];
    if (!info) return null;
    const chunk = await getChunk(info.file);
    return { entry: chunk[info.idx], info };
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({
      '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
    }[c]));
  }

  function highlight(text, q) {
    if (!q) return escapeHtml(text);
    const esc = escapeHtml(text);
    const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    return esc.replace(re, '<mark>$1</mark>');
  }

  function normalize(s) {
    return String(s ?? '').toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd');
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function pickN(arr, n) { return shuffle(arr).slice(0, n); }

  function debounce(fn, ms) {
    let t = 0;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  }

  function fmtDur(ms) {
    if (ms <= 0) return 'ngay';
    const min = ms / 60000;
    if (min < 60) return `${Math.round(min)} phút`;
    const h = min / 60;
    if (h < 24) return `${Math.round(h)} giờ`;
    const d = h / 24;
    if (d < 30) return `${Math.round(d)} ngày`;
    return `${Math.round(d / 30)} tháng`;
  }

  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (p && p.cards) state.progress = Object.assign(state.progress, p);
    } catch (e) { console.warn('loadProgress failed', e); }
  }

  function saveProgress() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress)); }
    catch (e) { console.warn('saveProgress failed', e); }
  }

  function getCard(ch) { return state.progress.cards[ch] || null; }

  function ensureCard(ch) {
    let c = state.progress.cards[ch];
    if (!c) {
      c = { e: 2.5, i: 0, r: 0, d: Date.now(), l: 0, lr: 0, st: 'new' };
      state.progress.cards[ch] = c;
    }
    return c;
  }

  function rateCard(ch, rating) {
    const c = ensureCard(ch);
    const now = Date.now();
    c.lr = now;
    if (rating === 1) {
      c.l += 1; c.r = 0;
      c.e = Math.max(1.3, c.e - 0.2);
      c.i = 0; c.d = now + TEN_MIN_MS; c.st = 'learning';
    } else if (rating === 2) {
      c.e = Math.max(1.3, c.e - 0.15);
      c.i = c.r === 0 ? 1 : Math.max(1, c.i * 1.2);
      c.r += 1; c.d = now + c.i * DAY_MS;
      c.st = c.i >= 21 ? 'mature' : 'learning';
    } else if (rating === 3) {
      if (c.r === 0) c.i = 1;
      else if (c.r === 1) c.i = 6;
      else c.i = c.i * c.e;
      c.r += 1; c.d = now + c.i * DAY_MS;
      c.st = c.i >= 21 ? 'mature' : 'learning';
    } else if (rating === 4) {
      c.e = Math.min(2.8, c.e + 0.15);
      if (c.r === 0) c.i = 4;
      else c.i = c.i * c.e * 1.3;
      c.r += 1; c.d = now + c.i * DAY_MS;
      c.st = c.i >= 21 ? 'mature' : 'learning';
    }
    state.progress.stats.totalReviews += 1;
    state.progress.stats.lastReviewAt = now;
    saveProgress();
  }

  function countByStatus() {
    const now = Date.now();
    let due = 0, newC = 0, learning = 0, mature = 0;
    const totalChars = state.index ? state.index.total : 0;
    const trackedChars = Object.keys(state.progress.cards).length;
    newC = totalChars - trackedChars;
    for (const ch in state.progress.cards) {
      const c = state.progress.cards[ch];
      if (c.d <= now) due += 1;
      if (c.st === 'mature') mature += 1;
      else if (c.r > 0) learning += 1;
    }
    return { due, newC, learning, mature, totalChars, trackedChars };
  }

  function updateDueBadge() {
    const { due } = countByStatus();
    const el = $('#tab-badge-due');
    if (el) { el.textContent = due; el.dataset.zero = due === 0 ? '1' : '0'; }
  }

  function renderSidebar() {
    const nav = $('#chunk-nav');
    nav.innerHTML = '';
    state.index.files.forEach((f, i) => {
      const btn = document.createElement('button');
      btn.className = 'chunk-btn' + (i === state.activeChunkIdx ? ' active' : '');
      btn.type = 'button';
      btn.innerHTML = `<span>${f.start}–${f.end}</span><span class="count">${f.count}</span>`;
      btn.addEventListener('click', () => selectChunk(i));
      nav.appendChild(btn);
    });
  }

  async function selectChunk(i) {
    state.activeChunkIdx = i;
    renderSidebar();
    if (state.currentView === 'browse') await renderGrid();
  }

  async function getAllChunkChars(fileIdx) {
    const f = state.index.files[fileIdx];
    return await getChunk(f.file);
  }

  async function getAllChars() {
    const all = [];
    for (const f of state.index.files) {
      const ch = await getChunk(f.file);
      for (const e of ch) all.push(e);
    }
    return all;
  }

  function cardStatus(ch) {
    const c = getCard(ch);
    if (!c) return 'new';
    if (c.st === 'mature') return 'mature';
    if (c.r > 0) return 'learning';
    return 'seen';
  }

  async function renderGrid() {
    const status = $('#status');
    const grid = $('#grid');
    const results = $('#results');
    results.hidden = true; grid.hidden = true;
    status.hidden = false; status.textContent = 'Đang tải nhóm…';
    const f = state.index.files[state.activeChunkIdx];
    try {
      const data = await getChunk(f.file);
      grid.innerHTML = '';
      const now = Date.now();
      data.forEach((c, idx) => {
        const globalIdx = f.start + idx;
        const st = cardStatus(c.char);
        const card = document.createElement('div');
        card.className = 'card card-st-' + st;
        card.dataset.char = c.char;
        const cardObj = getCard(c.char);
        const isDue = cardObj && cardObj.d <= now;
        const dot = `<span class="card-dot dot-${st}" title="${st}"></span>`;
        const dueTag = isDue ? `<span class="card-due">●</span>` : '';
        card.innerHTML = `
          <span class="card-idx">#${globalIdx}${dueTag}</span>
          ${dot}
          <span class="card-char">${escapeHtml(c.char)}</span>
          <span class="card-pinyin">${escapeHtml(c.pinyin || '')}</span>
          <span class="card-hv">${escapeHtml(c.hanviet || '')}</span>
        `;
        card.addEventListener('click', () => openDetail(c.char));
        grid.appendChild(card);
      });
      status.hidden = true; grid.hidden = false;
    } catch (e) { status.textContent = `Lỗi: ${e.message}`; }
  }

  function refreshGridBadges() {
    const now = Date.now();
    $$('#grid .card').forEach(card => {
      const ch = card.dataset.char;
      const st = cardStatus(ch);
      card.className = 'card card-st-' + st;
      const dot = card.querySelector('.card-dot');
      if (dot) dot.className = 'card-dot dot-' + st;
      const idxEl = card.querySelector('.card-idx');
      if (idxEl) {
        const c = getCard(ch);
        const isDue = c && c.d <= now;
        const baseTxt = idxEl.textContent.replace(/●/g, '').trim();
        idxEl.innerHTML = baseTxt + (isDue ? ' <span class="card-due">●</span>' : '');
      }
    });
  }

  async function openDetail(ch) {
    state.detailChar = ch;
    const detail = $('#detail');
    const body = $('#detail-body');
    const overlay = $('#overlay');
    body.innerHTML = '<div class="status">Đang tải…</div>';
    detail.hidden = false; overlay.hidden = false;
    const got = await getCharData(ch);
    if (!got) { body.innerHTML = '<div class="status">Không tìm thấy chữ.</div>'; return; }
    const { entry, info } = got;
    const altHtml = (entry.hanviet_alt && entry.hanviet_alt.length)
      ? `<div class="d-hv-alt">Hán-Việt khác: ${entry.hanviet_alt.map(escapeHtml).join(', ')}</div>` : '';
    const compoundsHtml = (entry.compounds && entry.compounds.length)
      ? entry.compounds.map(cp => `
          <div class="d-compound" data-w="${escapeHtml(cp.word)}">
            <div>
              <span class="d-compound-w">${escapeHtml(cp.word)}</span>
              <span class="d-compound-p">${escapeHtml(cp.pinyin || '')}</span>
            </div>
            <div class="d-compound-m">${escapeHtml(cp.meaning || '')}</div>
          </div>`).join('')
      : '<div class="status" style="padding:8px 0">Chưa có từ ghép.</div>';
    const card = getCard(ch);
    const stLabel = !card ? 'Chưa học'
                  : card.st === 'mature' ? 'Thuộc'
                  : card.r > 0 ? `Đang học (${card.r} lượt)` : 'Đã chạm';
    const dueTxt = card
      ? (card.d <= Date.now() ? 'Tới hạn ôn' : `Kế tiếp sau ${fmtDur(card.d - Date.now())}`) : '';
    const srsHtml = `<div class="d-srs"><span class="d-srs-tag srs-${card ? card.st : 'new'}">${stLabel}</span> ${dueTxt ? `<span class="d-srs-due">${dueTxt}</span>` : ''}</div>`;
    const srsActionsHtml = `
      <div class="d-srs-actions">
        <button class="btn-srs btn-srs-master" id="d-srs-master" type="button">✓ Đánh dấu thuộc</button>
        <button class="btn-srs btn-srs-learn" id="d-srs-learn" type="button">+ Bắt đầu học</button>
        ${card ? '<button class="btn-srs btn-srs-reset" id="d-srs-reset" type="button">↺ Reset chữ này</button>' : ''}
      </div>`;
    body.innerHTML = `
      <div class="d-head">
        <div class="d-char">${escapeHtml(entry.char)}</div>
        <div class="d-summary">
          <div class="d-pinyin">${escapeHtml(entry.pinyin || '')}</div>
          <div class="d-hv">${escapeHtml(entry.hanviet || '')}</div>
          ${altHtml}
          <div>
            <span class="d-strokes">${entry.strokes ?? '?'} nét</span>
            <span class="d-global">#${info.global} / ${state.index.total}</span>
          </div>
          ${srsHtml}
          ${srsActionsHtml}
        </div>
      </div>
      <div class="d-section"><div class="d-label">Nghĩa</div><div class="d-meaning">${escapeHtml(entry.meaning || '—')}</div></div>
      <div class="d-section"><div class="d-label">Từ ghép thông dụng</div><div class="d-compounds">${compoundsHtml}</div></div>
      <div class="d-nav">
        <button id="d-prev" type="button">← Chữ trước</button>
        <button id="d-next" type="button">Chữ sau →</button>
      </div>`;
    const total = state.index.total;
    $('#d-prev').disabled = info.global <= 1;
    $('#d-next').disabled = info.global >= total;
    $('#d-prev').addEventListener('click', () => navByOffset(-1));
    $('#d-next').addEventListener('click', () => navByOffset(1));
    const btnMaster = $('#d-srs-master');
    if (btnMaster) btnMaster.addEventListener('click', () => { markMastered(ch); openDetail(ch); });
    const btnLearn = $('#d-srs-learn');
    if (btnLearn) btnLearn.addEventListener('click', () => { rateCard(ch, 3); updateDueBadge(); refreshGridBadges(); openDetail(ch); });
    const btnReset = $('#d-srs-reset');
    if (btnReset) btnReset.addEventListener('click', () => {
      if (!confirm(`Reset tiến độ của chữ ${ch}?`)) return;
      delete state.progress.cards[ch]; saveProgress();
      updateDueBadge(); refreshGridBadges(); openDetail(ch);
    });
  }

  function markMastered(ch) {
    const c = ensureCard(ch);
    c.st = 'mature';
    c.r = Math.max(c.r, 3);
    c.i = Math.max(c.i, 30);
    c.e = Math.max(c.e, 2.5);
    c.lr = Date.now();
    c.d = Date.now() + c.i * DAY_MS;
    state.progress.stats.lastReviewAt = Date.now();
    saveProgress();
    updateDueBadge();
    refreshGridBadges();
  }

  async function navByOffset(delta) {
    if (!state.detailChar) return;
    const info = state.index.lookup[state.detailChar];
    if (!info) return;
    const target = info.global + delta;
    if (target < 1 || target > state.index.total) return;
    const f = state.index.files.find(x => target >= x.start && target <= x.end);
    if (!f) return;
    const chunk = await getChunk(f.file);
    const entry = chunk[target - f.start];
    if (entry) openDetail(entry.char);
  }

  function closeDetail() {
    state.detailChar = null;
    $('#detail').hidden = true;
    $('#overlay').hidden = true;
  }

  async function doSearch(qRaw) {
    const q = qRaw.trim();
    const hint = $('#search-hint');
    const results = $('#results');
    const grid = $('#grid');
    const status = $('#status');
    if (!q) {
      hint.textContent = ''; results.hidden = true; results.innerHTML = '';
      grid.hidden = false; status.hidden = true; return;
    }
    const myToken = ++state.searchAbort;
    hint.textContent = 'Đang tìm…';
    results.hidden = false; grid.hidden = true; status.hidden = true;
    const isHan = /[一-鿿]/.test(q);
    const qNorm = normalize(q);
    const hits = [];
    const seen = new Set();
    if (isHan && state.index.lookup[q]) {
      const got = await getCharData(q);
      if (got) { hits.push({ entry: got.entry, info: got.info, field: 'char' }); seen.add(q); }
    }
    for (const f of state.index.files) {
      if (myToken !== state.searchAbort) return;
      const chunk = await getChunk(f.file);
      for (let i = 0; i < chunk.length; i++) {
        const e = chunk[i];
        if (seen.has(e.char)) continue;
        let matched = false; let field = '';
        if (isHan) {
          if (e.char.includes(q)) { matched = true; field = 'char'; }
          else if (e.compounds && e.compounds.some(cp => cp.word.includes(q))) { matched = true; field = 'compound'; }
        } else {
          if (normalize(e.pinyin).includes(qNorm)) { matched = true; field = 'pinyin'; }
          else if (normalize(e.hanviet).includes(qNorm)) { matched = true; field = 'hanviet'; }
          else if ((e.hanviet_alt || []).some(a => normalize(a).includes(qNorm))) { matched = true; field = 'hanviet_alt'; }
          else if (normalize(e.meaning).includes(qNorm)) { matched = true; field = 'meaning'; }
          else if (e.compounds && e.compounds.some(cp =>
            normalize(cp.pinyin).includes(qNorm) || normalize(cp.meaning).includes(qNorm)
          )) { matched = true; field = 'compound'; }
        }
        if (matched) {
          hits.push({ entry: e, info: { file: f.file, idx: i, global: f.start + i }, field });
          seen.add(e.char);
          if (hits.length >= 200) break;
        }
      }
      if (hits.length >= 200) break;
    }
    if (myToken !== state.searchAbort) return;
    hint.textContent = `${hits.length}${hits.length >= 200 ? '+' : ''} kết quả`;
    if (!hits.length) { results.innerHTML = '<div class="result-empty">Không tìm thấy.</div>'; return; }
    results.innerHTML = hits.map(h => {
      const e = h.entry;
      return `
        <div class="result-row" data-char="${escapeHtml(e.char)}">
          <div class="result-char">${escapeHtml(e.char)}</div>
          <div class="result-pinyin">${highlight(e.pinyin || '', isHan ? '' : q)}</div>
          <div class="result-hv">${highlight(e.hanviet || '', isHan ? '' : q)}</div>
          <div class="result-mean">${highlight(e.meaning || '', isHan ? '' : q)}</div>
        </div>`;
    }).join('');
    results.querySelectorAll('.result-row').forEach(row =>
      row.addEventListener('click', () => openDetail(row.dataset.char)));
  }

  async function randomChar() {
    const keys = Object.keys(state.index.lookup);
    const ch = keys[Math.floor(Math.random() * keys.length)];
    openDetail(ch);
  }

  function switchView(name) {
    state.currentView = name;
    $$('.view-tabs .tab').forEach(b => b.classList.toggle('active', b.dataset.view === name));
    $$('.view').forEach(v => {
      const active = v.id === `view-${name}`;
      v.classList.toggle('active', active);
      v.hidden = !active;
    });
    $('#search-wrap').style.visibility = name === 'browse' ? 'visible' : 'hidden';
    if (name === 'flash') renderFlashSetup();
    else if (name === 'quiz') resetQuizSetup();
    else if (name === 'progress') renderProgress();
  }

  function renderFlashSetup() {
    $('#flash-setup').hidden = false;
    $('#flash-session').hidden = true;
    $('#flash-done').hidden = true;
    const s = countByStatus();
    $('#fs-due').textContent = s.due;
    $('#fs-new').textContent = s.newC;
    $('#fs-learning').textContent = s.learning;
    $('#fs-mature').textContent = s.mature;
  }

  async function buildFlashDeck(source, limit) {
    const now = Date.now();
    if (source === 'chunk') {
      const chunk = await getAllChunkChars(state.activeChunkIdx);
      return pickN(chunk.map(e => e.char), limit);
    }
    if (source === 'due') {
      const due = Object.entries(state.progress.cards)
        .filter(([, c]) => c.d <= now).sort((a, b) => a[1].d - b[1].d).map(([ch]) => ch);
      return due.slice(0, limit);
    }
    if (source === 'new') {
      const tracked = new Set(Object.keys(state.progress.cards));
      const all = Object.keys(state.index.lookup);
      const newOnes = all.filter(ch => !tracked.has(ch));
      const ordered = newOnes.map(ch => ({ ch, g: state.index.lookup[ch].global }))
        .sort((a, b) => a.g - b.g).map(x => x.ch);
      return ordered.slice(0, limit);
    }
    if (source === 'all') {
      const due = Object.entries(state.progress.cards)
        .filter(([, c]) => c.d <= now).map(([ch]) => ch);
      const tracked = new Set(Object.keys(state.progress.cards));
      const newOnes = Object.keys(state.index.lookup).filter(ch => !tracked.has(ch));
      const newOrdered = newOnes.map(ch => ({ ch, g: state.index.lookup[ch].global }))
        .sort((a, b) => a.g - b.g).map(x => x.ch);
      const mixed = [];
      const dueShuf = shuffle(due);
      const half = Math.min(Math.ceil(limit / 2), dueShuf.length);
      mixed.push(...dueShuf.slice(0, half));
      mixed.push(...newOrdered.slice(0, limit - mixed.length));
      return mixed.slice(0, limit);
    }
    return [];
  }

  async function startFlash() {
    const source = $('#flash-source').value;
    const limit = Math.max(1, Math.min(3500, parseInt($('#flash-limit').value, 10) || 20));
    const deck = await buildFlashDeck(source, limit);
    if (!deck.length) { alert('Không có chữ phù hợp trong nguồn này.'); return; }
    state.flash = { deck, pos: 0, revealed: false, reviewed: 0, sessionStats: { '1':0,'2':0,'3':0,'4':0 } };
    $('#flash-setup').hidden = true;
    $('#flash-done').hidden = true;
    $('#flash-session').hidden = false;
    showFlashCard();
  }

  async function showFlashCard() {
    const { deck, pos } = state.flash;
    if (pos >= deck.length) return finishFlash();
    $('#flash-progress').textContent = `${pos + 1} / ${deck.length}`;
    const ch = deck[pos];
    const got = await getCharData(ch);
    if (!got) { state.flash.pos++; return showFlashCard(); }
    const e = got.entry;
    $('#flash-front').textContent = e.char;
    const altHtml = (e.hanviet_alt && e.hanviet_alt.length)
      ? `<div class="fb-hv" style="font-size:14px;color:var(--ink-mute);font-weight:400">Khác: ${e.hanviet_alt.map(escapeHtml).join(', ')}</div>` : '';
    const cpHtml = (e.compounds || []).slice(0, 3).map(cp =>
      `<div class="fbc"><b>${escapeHtml(cp.word)}</b><i>${escapeHtml(cp.pinyin || '')}</i> — ${escapeHtml(cp.meaning || '')}</div>`).join('');
    $('#flash-back').innerHTML = `
      <div class="fb-pinyin">${escapeHtml(e.pinyin || '')}</div>
      <div class="fb-hv">${escapeHtml(e.hanviet || '')}</div>
      ${altHtml}
      <div class="fb-mean">${escapeHtml(e.meaning || '')}</div>
      ${cpHtml ? `<div class="fb-compounds">${cpHtml}</div>` : ''}`;
    $('#flash-back').hidden = true;
    $('#flash-rate').hidden = true;
    $('#btn-show').style.display = '';
    state.flash.revealed = false;
  }

  function revealFlash() {
    if (state.flash.revealed) return;
    state.flash.revealed = true;
    $('#flash-back').hidden = false;
    $('#btn-show').style.display = 'none';
    $('#flash-rate').hidden = false;
  }

  function rateFlash(rating) {
    if (!state.flash.revealed) return;
    const ch = state.flash.deck[state.flash.pos];
    rateCard(ch, rating);
    state.flash.sessionStats[String(rating)] += 1;
    state.flash.reviewed += 1;
    state.flash.pos += 1;
    if (rating === 1) state.flash.deck.push(ch);
    updateDueBadge();
    refreshGridBadges();
    showFlashCard();
  }

  function finishFlash() {
    $('#flash-session').hidden = true;
    $('#flash-done').hidden = false;
    const s = state.flash.sessionStats;
    $('#flash-done-stats').innerHTML = `
      Đã ôn <b>${state.flash.reviewed}</b> chữ ·
      Quên ${s['1']} · Khó ${s['2']} · Tốt ${s['3']} · Dễ ${s['4']}`;
    updateDueBadge();
  }

  function resetQuizSetup() {
    $('#quiz-setup').hidden = false;
    $('#quiz-session').hidden = true;
    $('#quiz-done').hidden = true;
  }

  async function buildQuizPool(source) {
    if (source === 'chunk') return await getAllChunkChars(state.activeChunkIdx);
    if (source === 'all') return await getAllChars();
    if (source === 'learned') {
      const tracked = Object.keys(state.progress.cards);
      if (!tracked.length) return [];
      const out = [];
      for (const ch of tracked) {
        const got = await getCharData(ch);
        if (got) out.push(got.entry);
      }
      return out;
    }
    return [];
  }

  function quizFieldForType(type) {
    if (type === 'mix') {
      const opts = ['char2mean', 'mean2char', 'char2pinyin', 'char2hv'];
      return opts[Math.floor(Math.random() * opts.length)];
    }
    return type;
  }

  function makeQuizQuestion(target, pool, type) {
    const t = quizFieldForType(type);
    const ansField = (t === 'char2mean') ? 'meaning'
                    : (t === 'char2pinyin') ? 'pinyin'
                    : (t === 'char2hv') ? 'hanviet' : 'char';
    const promptField = (t === 'mean2char') ? 'meaning' : 'char';
    const correctAns = target[ansField] || '';
    const distractors = [];
    const seen = new Set([correctAns]);
    const shuffled = shuffle(pool);
    for (const e of shuffled) {
      if (e.char === target.char) continue;
      const v = e[ansField] || '';
      if (!v || seen.has(v)) continue;
      seen.add(v);
      distractors.push({ text: v, char: e.char });
      if (distractors.length === 3) break;
    }
    while (distractors.length < 3) {
      const e = pool[Math.floor(Math.random() * pool.length)];
      if (e.char !== target.char) distractors.push({ text: e[ansField] || '?', char: e.char });
    }
    const options = shuffle([{ text: correctAns, char: target.char }, ...distractors]);
    const correctIdx = options.findIndex(o => o.char === target.char);
    return {
      prompt: target[promptField],
      promptKind: promptField === 'char' ? 'char' : 'text',
      promptLabel: (t === 'char2mean') ? 'Nghĩa của chữ này là?'
                : (t === 'mean2char') ? 'Chữ Hán nào ứng với nghĩa này?'
                : (t === 'char2pinyin') ? 'Pinyin của chữ này là?'
                : 'Hán-Việt của chữ này là?',
      options, correctIdx, targetChar: target.char, ansField,
    };
  }

  async function startQuiz() {
    const type = $('#quiz-type').value;
    const source = $('#quiz-source').value;
    const count = Math.max(1, Math.min(500, parseInt($('#quiz-count').value, 10) || 20));
    const pool = await buildQuizPool(source);
    if (pool.length < 4) { alert('Cần ít nhất 4 chữ trong nguồn để tạo quiz.'); return; }
    const targets = pickN(pool, Math.min(count, pool.length));
    const qs = targets.map(t => makeQuizQuestion(t, pool, type));
    state.quiz = { qs, pos: 0, correct: 0, wrong: 0, wrongs: [], answered: false };
    $('#quiz-setup').hidden = true;
    $('#quiz-done').hidden = true;
    $('#quiz-session').hidden = false;
    renderQuizQuestion();
  }

  function renderQuizQuestion() {
    const q = state.quiz.qs[state.quiz.pos];
    if (!q) return finishQuiz();
    $('#quiz-progress').textContent = `${state.quiz.pos + 1} / ${state.quiz.qs.length}`;
    $('#quiz-score').textContent = `✓ ${state.quiz.correct} · ✗ ${state.quiz.wrong}`;
    const promptHtml = q.promptKind === 'char'
      ? `<span class="qp-label">${q.promptLabel}</span><span class="qp-char">${escapeHtml(q.prompt)}</span>`
      : `<span class="qp-label">${q.promptLabel}</span><span class="qp-text">${escapeHtml(q.prompt)}</span>`;
    $('#quiz-prompt').innerHTML = promptHtml;
    const optsEl = $('#quiz-options');
    optsEl.innerHTML = '';
    const keys = ['A', 'B', 'C', 'D'];
    q.options.forEach((o, idx) => {
      const btn = document.createElement('button');
      btn.className = 'quiz-opt';
      btn.type = 'button';
      const text = q.ansField === 'char'
        ? `<span style="font-family:'PingFang SC','Microsoft YaHei',serif;font-size:24px;color:var(--accent);margin-right:8px">${escapeHtml(o.text)}</span>`
        : escapeHtml(o.text);
      btn.innerHTML = `<span class="opt-key">${keys[idx]}</span>${text}`;
      btn.addEventListener('click', () => answerQuiz(idx, btn));
      optsEl.appendChild(btn);
    });
    $('#quiz-feedback').hidden = true;
    $('#quiz-feedback').className = 'quiz-feedback';
    state.quiz.answered = false;
  }

  function answerQuiz(chosenIdx, btn) {
    if (state.quiz.answered) return;
    state.quiz.answered = true;
    const q = state.quiz.qs[state.quiz.pos];
    const opts = $$('#quiz-options .quiz-opt');
    const isCorrect = chosenIdx === q.correctIdx;
    opts.forEach((el, idx) => {
      el.disabled = true;
      if (idx === q.correctIdx) el.classList.add('correct');
      else if (idx === chosenIdx) el.classList.add('wrong');
    });
    const fb = $('#quiz-feedback');
    fb.hidden = false;
    if (isCorrect) {
      state.quiz.correct += 1;
      fb.classList.add('ok');
      fb.textContent = `✓ Đúng. (${q.targetChar})`;
    } else {
      state.quiz.wrong += 1;
      state.quiz.wrongs.push({ q, chosenIdx });
      fb.classList.add('bad');
      fb.textContent = `✗ Sai. Đáp án: ${q.options[q.correctIdx].text}`;
    }
    $('#quiz-score').textContent = `✓ ${state.quiz.correct} · ✗ ${state.quiz.wrong}`;
    setTimeout(() => { state.quiz.pos += 1; renderQuizQuestion(); }, isCorrect ? 700 : 1500);
  }

  function finishQuiz() {
    $('#quiz-session').hidden = true;
    $('#quiz-done').hidden = false;
    const total = state.quiz.qs.length;
    const pct = total ? Math.round(100 * state.quiz.correct / total) : 0;
    $('#quiz-final').innerHTML = `Điểm: <b>${state.quiz.correct} / ${total}</b> (${pct}%)`;
    const wrongs = state.quiz.wrongs;
    if (!wrongs.length) { $('#quiz-wrongs').innerHTML = '<div class="muted">Trả lời đúng hết — tuyệt!</div>'; }
    else {
      $('#quiz-wrongs').innerHTML = wrongs.map(w => {
        const q = w.q;
        const got = q.options[w.chosenIdx].text;
        const right = q.options[q.correctIdx].text;
        return `
          <div class="qw-row" data-char="${escapeHtml(q.targetChar)}">
            <div class="qw-char">${escapeHtml(q.targetChar)}</div>
            <div class="qw-detail">
              <span class="got">${escapeHtml(got)}</span>
              <span class="right">${escapeHtml(right)}</span>
            </div>
          </div>`;
      }).join('');
      $$('#quiz-wrongs .qw-row').forEach(r =>
        r.addEventListener('click', () => openDetail(r.dataset.char)));
    }
  }

  async function renderProgress() {
    const s = countByStatus();
    const totalReviews = state.progress.stats.totalReviews;
    $('#prog-summary').innerHTML = `
      <div><span class="num">${s.trackedChars}</span><span class="lbl">đã chạm</span></div>
      <div><span class="num">${s.mature}</span><span class="lbl">thuộc (≥21 ngày)</span></div>
      <div><span class="num">${s.learning}</span><span class="lbl">đang học</span></div>
      <div><span class="num">${s.due}</span><span class="lbl">tới hạn ôn</span></div>
      <div><span class="num">${s.newC}</span><span class="lbl">chưa học</span></div>
      <div><span class="num">${totalReviews}</span><span class="lbl">lượt ôn tổng</span></div>`;
    const rows = [];
    for (const f of state.index.files) {
      const chunk = await getChunk(f.file);
      let touched = 0, mature = 0;
      for (const e of chunk) {
        const c = getCard(e.char);
        if (c) { touched += 1; if (c.st === 'mature') mature += 1; }
      }
      const pct = Math.round(100 * touched / chunk.length);
      const pctMature = Math.round(100 * mature / chunk.length);
      rows.push(`
        <div class="pc-row">
          <div class="pc-label">${f.start}–${f.end}</div>
          <div class="pc-bar">
            <div class="fill" style="width:${pct}%"></div>
            <div class="fill-mature" style="width:${pctMature}%"></div>
          </div>
          <div class="pc-pct">${touched}/${chunk.length}</div>
        </div>`);
    }
    $('#prog-chunks').innerHTML = rows.join('');
    const now = Date.now();
    const horizon = now + 24 * 3600 * 1000;
    const upcoming = Object.entries(state.progress.cards)
      .filter(([, c]) => c.d > now && c.d <= horizon)
      .sort((a, b) => a[1].d - b[1].d).slice(0, 40);
    if (!upcoming.length) {
      $('#prog-upcoming').innerHTML = '<div class="muted">Không có chữ nào sắp tới hạn trong 24h tới.</div>';
    } else {
      $('#prog-upcoming').innerHTML = upcoming.map(([ch, c]) =>
        `<div class="pu" data-char="${escapeHtml(ch)}"><b>${escapeHtml(ch)}</b><span>${fmtDur(c.d - now)}</span></div>`).join('');
      $$('#prog-upcoming .pu').forEach(el =>
        el.addEventListener('click', () => openDetail(el.dataset.char)));
    }
  }

  function exportProgress() {
    const blob = new Blob([JSON.stringify(state.progress, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `3500hz_progress_${new Date().toISOString().slice(0,10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function importProgressFromFile(file) {
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const data = JSON.parse(e.target.result);
        if (!data || !data.cards) throw new Error('JSON không đúng định dạng (thiếu cards)');
        if (!confirm('Ghi đè tiến độ hiện tại bằng file này?')) return;
        state.progress = Object.assign({ version: 1, stats: { totalReviews: 0, lastReviewAt: 0 } }, data);
        saveProgress();
        updateDueBadge();
        renderProgress();
        alert('Đã nhập tiến độ.');
      } catch (err) { alert('Lỗi: ' + err.message); }
    };
    reader.readAsText(file);
  }

  function resetProgress() {
    if (!confirm('Xoá toàn bộ tiến độ? Không thể hoàn tác.')) return;
    state.progress = { version: 1, cards: {}, stats: { totalReviews: 0, lastReviewAt: 0 } };
    saveProgress();
    updateDueBadge();
    renderProgress();
  }

  async function init() {
    loadProgress();
    try {
      state.index = await fetchJSON('chars_index.json');
    } catch (e) {
      $('#status').textContent = `Không tải được chars_index.json: ${e.message}`;
      return;
    }
    $('#meta-total').textContent = `${state.index.total} chữ · ${state.index.files.length} nhóm`;
    renderSidebar();
    await renderGrid();
    updateDueBadge();

    $$('.view-tabs .tab').forEach(b =>
      b.addEventListener('click', () => switchView(b.dataset.view)));

    $('#search').addEventListener('input', debounce(e => doSearch(e.target.value), 180));
    $('#search').addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.target.value = ''; doSearch(''); }
    });
    $('#detail-close').addEventListener('click', closeDetail);
    $('#overlay').addEventListener('click', closeDetail);
    $('#btn-random').addEventListener('click', randomChar);

    $('#flash-start').addEventListener('click', startFlash);
    $('#btn-show').addEventListener('click', revealFlash);
    $('#flash-front').addEventListener('click', revealFlash);
    $('#flash-end').addEventListener('click', finishFlash);
    $('#flash-again').addEventListener('click', renderFlashSetup);
    $$('#flash-rate .rate').forEach(b =>
      b.addEventListener('click', () => rateFlash(parseInt(b.dataset.r, 10))));

    $('#quiz-start').addEventListener('click', startQuiz);
    $('#quiz-end').addEventListener('click', resetQuizSetup);
    $('#quiz-again').addEventListener('click', resetQuizSetup);

    $('#prog-export').addEventListener('click', exportProgress);
    $('#prog-import').addEventListener('click', () => $('#prog-import-file').click());
    $('#prog-import-file').addEventListener('change', e => {
      const f = e.target.files?.[0];
      if (f) importProgressFromFile(f);
      e.target.value = '';
    });
    $('#prog-reset').addEventListener('click', resetProgress);

    $$('.num-presets').forEach(group => {
      const target = group.dataset.target;
      group.querySelectorAll('button').forEach(btn => {
        btn.addEventListener('click', () => {
          const el = document.getElementById(target);
          if (el) { el.value = btn.dataset.v; el.dispatchEvent(new Event('input', { bubbles: true })); }
          group.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === btn));
        });
      });
    });

    document.addEventListener('keydown', e => {
      if (document.activeElement?.matches('input, textarea, select')) return;
      if (state.detailChar) {
        if (e.key === 'Escape') return closeDetail();
        if (e.key === 'ArrowLeft') return navByOffset(-1);
        if (e.key === 'ArrowRight') return navByOffset(1);
      }
      if (state.currentView === 'flash' && !$('#flash-session').hidden) {
        if (e.code === 'Space') { e.preventDefault(); return revealFlash(); }
        if (state.flash.revealed && ['1','2','3','4'].includes(e.key)) {
          e.preventDefault();
          return rateFlash(parseInt(e.key, 10));
        }
      }
      if (state.currentView === 'quiz' && !$('#quiz-session').hidden && !state.quiz.answered) {
        const map = { '1':0,'2':1,'3':2,'4':3,'a':0,'b':1,'c':2,'d':3,'A':0,'B':1,'C':2,'D':3 };
        if (e.key in map) {
          const idx = map[e.key];
          const btn = $$('#quiz-options .quiz-opt')[idx];
          if (btn) { e.preventDefault(); answerQuiz(idx, btn); }
        }
      }
    });
  }

  init();
})();
