/* Aurea Studio — AI: background image queue, "Presentation from AI" with an editable plan, assistant chat.
   Loaded after app.js and v5.js; uses the editor globals (P, cur, sel, ck, changed, TPL, api, h, icon, toast…). */
'use strict';
(() => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const errText = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  IC.chat = '<path d="M4 5h16v11H9l-5 4z"/>';
  IC.send = '<path d="M5 12h13M13 6l6 6-6 6"/>';
  IC.ext = '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>';

  // ---------------- background image queue ----------------
  // Images are drawn one after another while the person keeps editing. Each job writes into P.assets[key];
  // the slide already shows a placeholder under that key, so finished pictures simply appear in place.
  const placeholder = (text) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900"><rect width="1200" height="900" fill="#1e1e22"/><text x="600" y="462" fill="#9a9aa3" font-family="Segoe UI,sans-serif" font-size="40" text-anchor="middle">${text}</text></svg>`);
  const PH_WAIT = placeholder('Зображення готується'), PH_FAIL = placeholder('Зображення не вдалося, замініть його');
  const Q = { jobs: [], running: false, done: 0, total: 0, failed: 0, cancel: false, bar: null, hideT: 0 };

  function queueImage(key, prompt, ratio = '1:1') {
    if (!P) return;
    P.assets[key] = PH_WAIT;
    Q.jobs.push({ key, prompt, ratio, proj: P });
    Q.total++; Q.cancel = false;
    drawBar(); run();
  }
  function refreshCanvas() {
    if (editingId) { setTimeout(refreshCanvas, 700); return; } // never interrupt text editing
    renderCanvas(); renderStrip(); scheduleSave();
  }
  async function run() {
    if (Q.running) return;
    Q.running = true;
    let last = 0;
    while (Q.jobs.length && !Q.cancel) {
      const j = Q.jobs.shift();
      drawBar();
      if (j.proj !== P) { Q.done++; continue; }
      const cfg = await api.aiSettings?.() || {};
      const provider = cfg.provider === 'gemini' && cfg.hasKey ? 'gemini' : 'free';
      if (last) { const wait = 9000 - (Date.now() - last); if (wait > 0) await sleep(wait); } // the free service takes ~1 request per 10 s
      let data = null;
      for (let k = 0; k < 4 && !data && !Q.cancel; k++) {
        try { data = (await api.aiImage({ prompt: j.prompt + ', high quality, no text', ratio: j.ratio, provider })).data; }
        catch (err) { if (/HTTP (402|429|5\d\d)/.test(errText(err)) && k < 3) await sleep(10000 * (k + 1)); else break; }
      }
      last = Date.now();
      if (j.proj === P) {
        if (data) P.assets[j.key] = await shrinkImage(data, 1400);
        else { P.assets[j.key] = PH_FAIL; Q.failed++; }
        refreshCanvas();
      }
      Q.done++; drawBar();
    }
    if (Q.cancel) for (const j of Q.jobs.splice(0)) if (j.proj === P) P.assets[j.key] = PH_FAIL;
    Q.running = false; drawBar(true);
  }
  function drawBar(finished) {
    if (!Q.bar) { Q.bar = h('div', { id: 'aiq', role: 'status', 'aria-live': 'polite' }); document.body.append(Q.bar); }
    clearTimeout(Q.hideT);
    if (finished || (!Q.running && !Q.jobs.length)) {
      if (!Q.total) { Q.bar.classList.remove('on'); return; }
      const ok = Q.done - Q.failed;
      Q.bar.replaceChildren(h('span', {}, Q.cancel ? `Зупинено. Готових зображень: ${ok}` : Q.failed ? `Готово ${ok} з ${Q.total}, ${Q.failed} не вдалося` : `Усі зображення готові (${ok})`));
      Q.bar.classList.add('on');
      Q.hideT = setTimeout(() => { Q.bar.classList.remove('on'); Q.done = Q.total = Q.failed = 0; }, 4000);
      return;
    }
    const n = Math.min(Q.total, Q.done + 1);
    Q.bar.replaceChildren(h('span', { class: 'spinner sm' }), h('span', {}, `Зображення ${n} з ${Q.total} готується. Можна редагувати далі`),
      h('button', { class: 'btn sm', onclick: () => { Q.cancel = true; drawBar(); } }, 'Зупинити'));
    Q.bar.classList.add('on');
  }

  // ---------------- "Presentation from AI": topic + requirements → editable plan → deck ----------------
  const COUNTS = [[4, '4'], [5, '5'], [6, '6'], [8, '8'], [10, '10'], [12, '12']];
  async function aiDeck() {
    finishEdit();
    const cfg = await api.aiSettings?.() || { provider: 'free', hasKey: false };
    const st = { count: 5, style: 'dark', images: true, textAi: cfg.hasKey ? 'gemini' : 'free', plan: null, busy: false };
    const close = () => { if (!st.busy) m.remove(); };
    const chips = (list, get, set) => h('div', { class: 'aichips' }, ...list.map(([v, l]) => { const b = h('button', { class: 'aichip' + (get() === v ? ' on' : ''), onclick: () => { set(v); b.parentElement.querySelectorAll('.aichip').forEach(x => x.classList.toggle('on', x === b)); } }, l); return b; }));
    const topic = h('input', { class: 'inp aitopic', placeholder: 'Тема, наприклад: Фотосинтез, Козацтво, Сонячна система', maxlength: 200 });
    const reqs = h('textarea', { class: 'inp aireq', rows: 3, maxlength: 800, placeholder: 'Вимоги (необов’язково): для 7 класу, останній слайд про джерела, без складних термінів' });
    const keyInp = h('input', { class: 'inp', type: 'password', placeholder: cfg.hasKey ? 'Ключ Gemini збережено на цьому комп’ютері' : 'Вставте ключ Gemini API', onchange: async (e) => { const v = e.target.value.trim(); if (v) { await api.aiSettings({ geminiKey: v, provider: 'gemini' }); e.target.value = ''; e.target.placeholder = 'Ключ Gemini збережено на цьому комп’ютері'; toast('Ключ Gemini збережено'); } } });
    const keyRow = h('div', { class: 'airow', style: st.textAi === 'gemini' ? '' : 'display:none' }, h('span', { class: 'lbl' }, ''), keyInp,
      h('button', { class: 'btn', onclick: () => api.openLink?.('https://aistudio.google.com/apikey'), title: 'Безкоштовно, потрібен лише акаунт Google' }, 'Отримати ключ'));
    const steps = h('div', { class: 'aisteps' });
    const step = (t) => {
      const t0 = Date.now(), txt = h('span', {}, t), sec = h('small', { class: 'aisec' });
      const r = h('div', { class: 'aistep run' }, h('i'), txt, sec); steps.append(r);
      const tick = setInterval(() => { sec.textContent = Math.round((Date.now() - t0) / 1000) + ' с'; }, 1000);
      const end = (cls, x) => { clearInterval(tick); r.className = 'aistep ' + cls; if (x) txt.textContent = x; };
      return { ok: (x) => end('ok', x), fail: (x) => end('fail', x) };
    };
    const body = h('div', {});
    const foot = h('div', { class: 'row', style: 'margin-top:14px' });

    function formView() {
      const go = h('button', { class: 'btn-primary', onclick: makePlan }, 'Скласти план');
      body.replaceChildren(
        h('p', { class: 'hint', style: 'margin:-6px 0 12px' }, 'Напишіть тему й вимоги. Спершу ви побачите план і зможете його виправити. Зображення домальовуються у фоні, поки ви редагуєте слайди.'),
        topic, reqs,
        h('div', { class: 'airow' }, h('span', { class: 'lbl' }, 'Слайдів'), chips(COUNTS, () => st.count, v => { st.count = v; })),
        h('div', { class: 'airow' }, h('span', { class: 'lbl' }, 'Стиль'), chips(Object.entries(DECK_STYLES).map(([k, v]) => [k, v.name]), () => st.style, v => { st.style = v; })),
        h('div', { class: 'airow' }, h('span', { class: 'lbl' }, 'Текст'), chips([['gemini', 'Gemini (безкоштовний ключ)'], ['free', 'Простий, без ключа']], () => st.textAi, v => { st.textAi = v; keyRow.style.display = v === 'gemini' ? '' : 'none'; })),
        keyRow,
        h('div', { class: 'airow' }, h('span', { class: 'lbl' }, 'Зображення'), chips([[true, 'Згенерувати'], [false, 'Без зображень']], () => st.images, v => { st.images = v; })),
        steps);
      foot.replaceChildren(h('span', { class: 'hint' }, 'План готується до 30 секунд'), h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: close }, 'Закрити'), go);
      topic.onkeydown = (e) => { if (e.key === 'Enter') makePlan(); };
      setTimeout(() => (st.plan ? null : topic.focus()), 50);
    }

    async function makePlan() {
      const t = topic.value.trim(); if (!t) { topic.focus(); return; }
      if (st.busy) return;
      st.busy = true; foot.querySelectorAll('button').forEach(b => { b.disabled = true; });
      steps.replaceChildren();
      const s1 = step(st.textAi === 'gemini' ? 'Gemini складає план і тексти слайдів' : 'Складаю план і тексти слайдів');
      try {
        if (st.textAi === 'gemini' && !(await api.aiSettings()).hasKey) throw new Error('Вставте ключ Gemini або виберіть простий режим без ключа');
        const d = await api.aiOutline({ topic: t, count: st.count, provider: st.textAi, requirements: reqs.value.trim() });
        d.slides = (d.slides || []).filter(s => s && s.title).slice(0, st.count);
        if (!d.slides.length) throw new Error('План порожній, спробуйте ще раз');
        s1.ok(`План готовий: ${d.slides.length} слайдів`);
        st.plan = d; st.busy = false;
        planView();
      } catch (err) {
        s1.fail(errText(err));
        st.busy = false; foot.querySelectorAll('button').forEach(b => { b.disabled = false; });
      }
    }

    function planView() {
      const d = st.plan;
      const title = h('input', { class: 'inp', value: d.title || topic.value.trim(), 'aria-label': 'Назва презентації', oninput: (e) => { d.title = e.target.value; } });
      const sub = h('input', { class: 'inp', value: d.subtitle || '', placeholder: 'Підзаголовок', 'aria-label': 'Підзаголовок', oninput: (e) => { d.subtitle = e.target.value; } });
      const list = h('ol', { class: 'aiplan' });
      const draw = () => {
        list.replaceChildren(...d.slides.map((s, i) => h('li', {},
          h('div', { class: 'aiplan-head' },
            h('input', { class: 'inp', value: s.title || '', 'aria-label': `Заголовок слайда ${i + 2}`, oninput: (e) => { s.title = e.target.value; } }),
            h('button', { class: 'btn sm', title: 'Прибрати слайд', 'aria-label': 'Прибрати слайд', onclick: () => { d.slides.splice(i, 1); draw(); } }, icon('trash'))),
          h('textarea', { class: 'inp', rows: Math.max(2, (s.bullets || []).length), 'aria-label': `Тези слайда ${i + 2}`, oninput: (e) => { s.bullets = e.target.value.split('\n').map(x => x.trim()).filter(Boolean); } }, (s.bullets || []).join('\n')))));
      };
      draw();
      body.replaceChildren(
        h('p', { class: 'hint', style: 'margin:-6px 0 12px' }, 'Перевірте план. Одна теза на рядок. Зайве можна прибрати, бракує слайда — додайте.'),
        h('div', { class: 'airow' }, h('span', { class: 'lbl' }, 'Назва'), title),
        h('div', { class: 'airow' }, h('span', { class: 'lbl' }, ''), sub),
        list,
        h('button', { class: 'btn sm', style: 'margin-top:8px', onclick: () => { d.slides.push({ title: 'Новий слайд', bullets: ['Перша теза'], image: '' }); draw(); list.lastChild?.querySelector('input')?.focus(); } }, icon('plus'), 'Додати слайд'),
        steps);
      steps.replaceChildren();
      foot.replaceChildren(
        h('button', { class: 'btn', onclick: () => { formView(); } }, 'Назад'),
        h('button', { class: 'btn', onclick: () => { formView(); makePlan(); } }, 'Інший план'),
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn-primary', onclick: build }, 'Створити презентацію'));
    }

    function build() {
      const d = st.plan;
      d.slides = d.slides.filter(s => (s.title || '').trim());
      if (!d.slides.length) { toast('У плані немає слайдів'); return; }
      const prompts = [d.cover || `${d.title || topic.value}, cinematic photo`, ...d.slides.map(s => s.image || s.title)];
      const imgs = st.images ? prompts.map(() => PH_WAIT) : [];
      const proj = buildAiDeck(d, st.style, imgs);
      m.remove();
      loadProject(proj, null);
      if (st.images) {
        // buildAiDeck stores pictures under "cover", "img1", "img2"…
        queueImage('cover', prompts[0]);
        d.slides.forEach((s, i) => queueImage('img' + (i + 1), prompts[i + 1]));
      }
      toast(st.images ? 'Слайди готові. Зображення з’являться по черзі, редагуйте вже зараз' : 'Презентацію створено');
    }

    const m = h('div', { class: 'modal-bg', onclick: (e) => { if (e.target === m) close(); } },
      h('div', { class: 'modal glass aimodal', style: 'width:min(720px,94vw)' }, h('h2', {}, 'Презентація з ШІ'), body, foot));
    document.body.append(m);
    formView();
  }
  window.aiDeckDialog = aiDeck; aiDeckDialog = aiDeck; // eslint-disable-line no-global-assign

  // ---------------- assistant chat ----------------
  const chat = { el: null, log: null, inp: null, msgs: [], busy: false, provider: null };
  const ANIM_LIST = Object.keys(Aurea.ANIMS).filter(k => k !== 'none');

  function deckContext() {
    if (!P) return 'Презентація не відкрита.';
    const r = (v) => Math.round(v);
    const slides = P.slides.slice(0, 40).map((s, i) => ({
      n: i + 1, bg: s.bg && s.bg.color, transition: s.transition, notes: (s.notes || '').slice(0, 120),
      els: s.elements.filter(e => !e.hidden).slice(0, 40).map(e => {
        const o = { id: e.id, type: e.type, x: r(e.x), y: r(e.y), w: r(e.w), h: r(e.h) };
        if (e.type === 'text') Object.assign(o, { text: String(e.content || '').slice(0, 160), size: e.style.size, color: e.style.color, font: e.style.font });
        if (e.type === 'shape') Object.assign(o, { shape: e.shape, fill: e.style.fill });
        if (e.type === 'chart' || e.type === 'table') o.data = JSON.stringify(e.data || e.rows || []).slice(0, 160);
        if (e.anim && e.anim.type && e.anim.type !== 'none') o.anim = e.anim.type;
        return o;
      })
    }));
    return JSON.stringify({ title: P.title, slides, currentSlide: cur + 1, selected: sel });
  }
  function systemPrompt() {
    return `Ти асистент у редакторі презентацій Aurea Studio. Відповідай мовою користувача (за замовчуванням українською), коротко й по суті, як досвідчений дизайнер презентацій і вчитель.
Відповідай ЛИШЕ одним JSON-об'єктом без markdown: {"reply":"текст для користувача","actions":[]}. У reply пиши звичайний текст без зірочок; списки — рядки, що починаються з «• ».
Якщо користувач просить пораду або питає, дай пораду, actions порожній. Змінюй презентацію лише тоді, коли користувач прямо про це просить. Використовуй тільки дії з переліку нижче, з такими самими назвами полів.
Полотно слайда 1920×1080 px; x,y — лівий верхній кут. Номери слайдів починаються з 1. Використовуй лише id з опису нижче.
Дії (поля, яких не треба, пропускай):
{"do":"edit_text","slide":N,"id":"ID","text":"новий текст"}
{"do":"style","slide":N,"id":"ID","color":"#hex","size":число,"font":"назва шрифту","weight":400 або 700,"align":"left|center|right"}
{"do":"move","slide":N,"id":"ID","x":0,"y":0,"w":0,"h":0}
{"do":"add_text","slide":N,"text":"...","x":0,"y":0,"w":0,"h":0,"size":40,"color":"#hex"}
{"do":"add_slide","after":N,"title":"...","bullets":["...","..."],"image":"короткий англійський опис фото або порожньо"}
{"do":"delete","slide":N,"id":"ID"}
{"do":"delete_slide","slide":N}
{"do":"image","slide":N,"prompt":"short English photo description, no text","x":0,"y":0,"w":0,"h":0,"replace":"ID картинки, яку замінити, або порожньо"}
{"do":"background","slide":N або "all","color":"#hex","color2":"#hex або порожньо"}
{"do":"animate","slide":N,"id":"ID","anim":"одна з: ${ANIM_LIST.join(', ')}"}
{"do":"notes","slide":N,"text":"нотатки доповідача"}
{"do":"goto","slide":N}
У порадах щодо дизайну тримайся стриманого професійного стилю: чітка типографіка, мало кольорів, прості переходи. Не радь неон, світіння, градієнтний текст, розмиті плями чи зайві анімації.
Зображення малюються у фоні 10–30 секунд, так і скажи. Не вигадуй факти; якщо не впевнений, скажи про це.
Поточна презентація: ${deckContext()}`;
  }
  function parseReply(text) {
    const t = String(text || '').trim();
    const tryP = (s) => { try { return JSON.parse(s); } catch { return null; } };
    let o = tryP(t);
    if (!o) { const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a >= 0 && b > a) o = tryP(t.slice(a, b + 1)); }
    if (!o || typeof o !== 'object') return { reply: t.replace(/```(json)?/g, '').trim(), actions: [] };
    return { reply: String(o.reply || o.message || ''), actions: Array.isArray(o.actions) ? o.actions : [] };
  }

  // apply the assistant's actions as one undo step; returns human-readable lines
  function applyActions(actions) {
    if (!P || !actions.length) return [];
    const done = [];
    const sIdx = (n) => { const i = Math.round(+n) - 1; return i >= 0 && i < P.slides.length ? i : -1; };
    const num = (v, lo, hi) => Number.isFinite(+v) && v !== '' && v != null ? Math.max(lo, Math.min(hi, Math.round(+v))) : null;
    const hex = (c) => typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c.trim()) ? c.trim() : null;
    const find = (si, id) => si >= 0 ? P.slides[si].elements.find(e => e.id === id) : null;
    const textOf = (s) => s.elements.filter(e => e.type === 'text').sort((a, b) => (b.style.size || 0) - (a.style.size || 0));
    ck();
    for (const a of actions.slice(0, 40)) {
      try {
        const si = sIdx(a.slide);
        switch (a.do) {
          case 'edit_text': { const e = find(si, a.id); if (e && e.type === 'text' && typeof a.text === 'string') { e.content = a.text; done.push(`Слайд ${si + 1}: змінено текст`); } break; }
          case 'style': {
            const e = find(si, a.id); if (!e) break;
            const c = hex(a.color);
            if (e.type === 'text') {
              if (c) e.style.color = c;
              const sz = num(a.size, 8, 400); if (sz) e.style.size = sz;
              if (a.font && typeof a.font === 'string') e.style.font = a.font.slice(0, 60);
              if (a.weight) e.style.weight = +a.weight >= 600 ? 700 : 400;
              if (['left', 'center', 'right', 'justify'].includes(a.align)) e.style.align = a.align;
            } else if (e.type === 'shape' && c) e.style.fill = c;
            else if (e.type === 'icon' && c) e.style.color = c;
            done.push(`Слайд ${si + 1}: змінено оформлення`); break;
          }
          case 'move': {
            const e = find(si, a.id); if (!e) break;
            for (const k of ['x', 'y']) { const v = num(a[k], -W, W * 2); if (v != null) e[k] = v; }
            for (const k of ['w', 'h']) { const v = num(a[k], 8, W * 2); if (v != null) e[k] = v; }
            done.push(`Слайд ${si + 1}: переміщено елемент`); break;
          }
          case 'add_text': {
            if (si < 0 || !a.text) break;
            const ref = textOf(P.slides[si])[1] || textOf(P.slides[si])[0];
            const e = TPL.T(String(a.text), num(a.x, 0, W) ?? 140, num(a.y, 0, H) ?? 400, num(a.w, 40, W) ?? 1200, num(a.h, 30, H) ?? 120,
              { font: ref ? ref.style.font : 'Inter', size: num(a.size, 8, 400) || (ref ? ref.style.size : 40), color: hex(a.color) || (ref ? ref.style.color : '#ffffff'), lh: 1.25 }, { a: 'fadeUp', d: 200 });
            P.slides[si].elements.push(e); cur = si; done.push(`Слайд ${si + 1}: додано текст`); break;
          }
          case 'add_slide': {
            const after = a.after != null && a.after !== '' ? Math.min(P.slides.length, Math.max(0, Math.round(+a.after))) : cur + 1;
            const ref = P.slides[Math.max(0, after - 1)] || slideCur();
            const ts = textOf(ref), tt = ts[0], bt = ts[1] || ts[0];
            const col = tt ? tt.style.color : '#ffffff', bcol = bt ? bt.style.color : col;
            const withImg = !!(a.image && String(a.image).trim());
            const els = [TPL.T(String(a.title || 'Новий слайд'), 140, 130, withImg ? 900 : 1640, 180, { font: tt ? tt.style.font : 'Inter', size: Math.min(84, tt ? tt.style.size : 76), weight: tt ? tt.style.weight : 700, color: col, lh: 1.08 }, { a: 'fadeUp', d: 100 })];
            const bl = (Array.isArray(a.bullets) ? a.bullets : []).slice(0, 6).map(String).filter(Boolean);
            if (bl.length) els.push(TPL.T(bl.map(b => '• ' + b).join('\n'), 150, 360, withImg ? 860 : 1600, 600, { font: bt ? bt.style.font : 'Inter', size: 38, color: bcol, lh: 1.45 }, { a: 'lines', d: 400 }));
            let key = null;
            if (withImg) { key = 'ai_' + TPL.uid(); els.push(TPL.I(key, 1100, 280, 680, 620, { radius: 12, mask: 'rounded', pos: '50% 50%' }, { a: 'fadeUp', d: 250 })); }
            const s = TPL.slide(els, JSON.parse(JSON.stringify(ref.bg || { color: '#0b0b10' })), 'fade', '');
            P.slides.splice(after, 0, s);
            if (key) queueImage(key, String(a.image).slice(0, 300));
            cur = after; sel = [];
            done.push(`Додано слайд ${after + 1}${withImg ? ' (зображення готується)' : ''}`); break;
          }
          case 'delete': { if (si < 0) break; const s = P.slides[si], n = s.elements.length; s.elements = s.elements.filter(e => e.id !== a.id); if (s.elements.length < n) done.push(`Слайд ${si + 1}: видалено елемент`); break; }
          case 'delete_slide': { if (si < 0 || P.slides.length < 2) break; P.slides.splice(si, 1); done.push(`Видалено слайд ${si + 1}`); break; }
          case 'image': {
            if (si < 0 || !a.prompt) break;
            const key = 'ai_' + TPL.uid(), prompt = String(a.prompt).slice(0, 300);
            const old = find(si, a.replace);
            if (old && old.type === 'image') { old.src = key; done.push(`Слайд ${si + 1}: картинка замінюється`); }
            else {
              const w = num(a.w, 80, W) ?? 640, hh = num(a.h, 80, H) ?? 480;
              P.slides[si].elements.push(TPL.I(key, num(a.x, -W, W) ?? Math.round((W - w) / 2), num(a.y, -H, H) ?? Math.round((H - hh) / 2), w, hh, { radius: 12, mask: 'rounded', pos: '50% 50%' }, { a: 'fadeUp', d: 150 }));
              done.push(`Слайд ${si + 1}: додано зображення (готується)`);
            }
            const ratio = (num(a.w, 1, 9999) || 4) / (num(a.h, 1, 9999) || 3) > 1.4 ? '16:9' : '1:1';
            cur = si; queueImage(key, prompt, ratio); break;
          }
          case 'background': {
            const c = hex(a.color); if (!c) break;
            const list = a.slide === 'all' ? P.slides : si >= 0 ? [P.slides[si]] : [];
            for (const s of list) { s.bg = { ...(s.bg || {}), color: c }; const c2 = hex(a.color2); if (c2) { s.bg.color2 = c2; s.bg.grad = s.bg.grad && s.bg.grad !== 'none' ? s.bg.grad : 'linear'; } }
            if (list.length) done.push(a.slide === 'all' ? 'Змінено тло всіх слайдів' : `Слайд ${si + 1}: змінено тло`); break;
          }
          case 'animate': { const e = find(si, a.id); if (e && Aurea.ANIMS[a.anim]) { e.anim = { ...(e.anim || {}), type: a.anim }; done.push(`Слайд ${si + 1}: анімація «${Aurea.ANIMS[a.anim]}»`); } break; }
          case 'notes': { if (si >= 0 && typeof a.text === 'string') { P.slides[si].notes = a.text; done.push(`Слайд ${si + 1}: нотатки доповідача`); } break; }
          case 'goto': { if (si >= 0) { cur = si; sel = []; } break; }
        }
      } catch (err) { console.warn('ai action', a, err); }
    }
    if (!done.length) { undoStack.pop(); updateUndoBtns(); return done; }
    cur = Math.min(cur, P.slides.length - 1);
    sel = sel.filter(id => elById(id));
    changed('all');
    return done;
  }

  // bot text may still contain **bold** or "* item" lists: render them as text, never as HTML
  function rich(text) {
    const box = h('div', { class: 'aimsg-t' });
    String(text).replace(/^\s*[*-]\s+/gm, '• ').split(/(\*\*[^*]+\*\*)/g).forEach(part => {
      if (/^\*\*[^*]+\*\*$/.test(part)) box.append(h('b', {}, part.slice(2, -2))); else if (part) box.append(part.replace(/\*\*/g, ''));
    });
    return box;
  }
  function bubble(role, text, extra) {
    const b = h('div', { class: 'aimsg ' + role }, role.startsWith('bot') ? rich(text) : h('div', { class: 'aimsg-t' }, text));
    if (extra) b.append(extra);
    chat.log.append(b); chat.log.scrollTop = chat.log.scrollHeight;
    return b;
  }
  async function send(text) {
    text = String(text || '').trim();
    if (!text || chat.busy) return;
    chat.busy = true; chat.inp.value = ''; autoGrow(); syncSend();
    chat.log.querySelector('.aisugg')?.remove();
    bubble('me', text);
    chat.msgs.push({ role: 'user', content: text });
    const wait = bubble('bot pending', 'Думаю');
    try {
      const cfg = await api.aiSettings?.() || {};
      const provider = chat.provider || (cfg.hasKey ? 'gemini' : 'free');
      const r = await api.aiChat({ system: systemPrompt(), messages: chat.msgs, provider });
      const o = parseReply(r.text);
      chat.msgs.push({ role: 'assistant', content: JSON.stringify(o) });
      const lines = applyActions(o.actions);
      wait.remove();
      let extra = null;
      if (lines.length) {
        extra = h('div', { class: 'aimsg-acts' }, h('ul', {}, ...lines.map(l => h('li', {}, l))),
          h('button', { class: 'btn sm', onclick: (e) => { undo(); e.target.disabled = true; e.target.textContent = 'Скасовано'; } }, 'Скасувати зміни'));
      }
      bubble('bot', o.reply || (lines.length ? 'Готово.' : 'Не зрозумів запит. Спробуйте сформулювати інакше.'), extra);
    } catch (err) {
      wait.remove();
      chat.msgs.pop();
      bubble('bot err', 'Помилка: ' + errText(err));
    }
    chat.busy = false; syncSend(); chat.inp.focus();
  }
  function autoGrow() { const t = chat.inp; t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight) + 'px'; }
  function syncSend() { const b = chat.el && chat.el.querySelector('.aisend'); if (b) b.disabled = chat.busy || !chat.inp.value.trim(); }

  const SUGG = ['Порадь, як покращити цю презентацію', 'Перепиши тексти на цьому слайді простіше', 'Додай слайд з висновками', 'Додай зображення на цей слайд', 'Склади нотатки доповідача для всіх слайдів'];
  async function buildChat() {
    const cfg = await api.aiSettings?.() || {};
    chat.provider = cfg.hasKey ? 'gemini' : 'free';
    chat.log = h('div', { class: 'ailog' },
      h('div', { class: 'aimsg bot' }, h('div', { class: 'aimsg-t' }, 'Я допоможу з презентацією: пораджу, перепишу тексти, додам слайди чи зображення. Кожну мою зміну можна скасувати.')),
      h('div', { class: 'aisugg' }, ...SUGG.map(s => h('button', { class: 'aichip', onclick: () => send(s) }, s))));
    chat.inp = h('textarea', { class: 'inp aichat-inp', rows: 1, placeholder: 'Що зробити або про що порадитися', 'aria-label': 'Повідомлення асистенту',
      oninput: () => { autoGrow(); syncSend(); },
      onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(chat.inp.value); } if (e.key === 'Escape') toggleChat(false); } });
    const prov = h('select', { class: 'inp sm aiprov', 'aria-label': 'Модель', onchange: (e) => { chat.provider = e.target.value; if (e.target.value === 'gemini' && !cfg.hasKey) toast('Додайте ключ Gemini у вікні «Презентація з ШІ»'); } },
      h('option', { value: 'gemini', selected: chat.provider === 'gemini' }, 'Gemini'), h('option', { value: 'free', selected: chat.provider === 'free' }, 'Без ключа'));
    chat.el = h('section', { id: 'aichat', 'aria-label': 'Асистент' },
      h('header', {}, h('b', {}, 'Асистент'), h('div', { class: 'spacer' }), prov,
        h('button', { class: 'tbtn icon', title: 'Відкрити Gemini у браузері', 'aria-label': 'Відкрити Gemini у браузері', onclick: () => api.openLink?.('https://gemini.google.com/app') }, icon('ext')),
        h('button', { class: 'tbtn icon', title: 'Нова розмова', 'aria-label': 'Нова розмова', onclick: () => { chat.msgs = []; chat.el.remove(); chat.el = null; toggleChat(true); } }, icon('restore')),
        h('button', { class: 'tbtn icon', title: 'Закрити (Esc)', 'aria-label': 'Закрити', onclick: () => toggleChat(false) }, icon('x'))),
      chat.log,
      h('div', { class: 'aichat-in' }, chat.inp, h('button', { class: 'btn-primary aisend', disabled: true, title: 'Надіслати (Enter)', 'aria-label': 'Надіслати', onclick: () => send(chat.inp.value) }, icon('send'))));
    document.body.append(chat.el);
  }
  async function toggleChat(force) {
    const open = force ?? !(chat.el && chat.el.classList.contains('on'));
    if (open && !chat.el) await buildChat();
    if (!chat.el) return;
    chat.el.classList.toggle('on', open);
    document.querySelector('[data-act="ai-chat"]')?.classList.toggle('on', open);
    if (open) setTimeout(() => chat.inp.focus(), 60);
  }

  // top-bar button, shortcut, command palette
  ACTIONS['ai-chat'] = () => toggleChat();
  const rt = document.getElementById('rightTools');
  if (rt) rt.prepend(h('button', { class: 'tbtn', 'data-act': 'ai-chat', title: 'Асистент (Ctrl+Shift+J)' }, icon('chat'), 'Асистент'));
  addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyJ' && P) { e.preventDefault(); toggleChat(); } });
  const prevCmds = window.EXTRA_CMDS;
  window.EXTRA_CMDS = () => [...(typeof prevCmds === 'function' ? prevCmds() : []), ['Асистент', 'Ctrl+Shift+J', () => toggleChat(true)]];

  window.__ai = { toggleChat, send, applyActions, queueImage, parseReply, deckContext, aiDeck };
})();
