'use strict';
// ============================================================
//  UI kit: toasts, modals, schema-driven forms, terminal, browser
// ============================================================
const UI = {
  stack: [],

  toast(msg, kind = 'info', ms = 3500) {
    let box = document.getElementById('toasts');
    if (!box) { box = U.el('div', { id: 'toasts' }); document.body.append(box); }
    const t = U.el('div', { class: 'toast ' + kind }, msg);
    box.append(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 400); }, ms);
  },

  modal({ title, body, buttons = [{ label: 'Close' }], wide = false, cls = '', onClose }) {
    const back = U.el('div', { class: 'modal-back' });
    const box = U.el('div', { class: 'modal ' + (wide ? 'wide ' : '') + cls, role: 'dialog', 'aria-modal': 'true' });
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      back.remove();
      UI.stack = UI.stack.filter(x => x !== close);
      onClose?.();
    };
    UI.stack.push(close);
    const head = U.el('div', { class: 'modal-head' }, U.el('h3', {}, title), U.el('button', { class: 'x', onclick: close, 'aria-label': 'Close' }, '×'));
    const content = U.el('div', { class: 'modal-body' });
    if (typeof body === 'string') content.innerHTML = body;
    else if (body) content.append(body);
    box.append(head, content);
    if (buttons.length) {
      const foot = U.el('div', { class: 'modal-foot' });
      for (const b of buttons) {
        foot.append(U.el('button', {
          class: 'btn ' + (b.kind || ''), type: 'button',
          onclick: async () => {
            if (b.onClick) { const keep = await b.onClick(close, content); if (keep === false) return; }
            close();
          },
        }, b.label));
      }
      box.append(foot);
    }
    back.append(box);
    back.addEventListener('mousedown', e => { if (e.target === back) close(); });
    document.body.append(back);
    return { close, content, box };
  },

  alert(title, msg, kind = '') {
    return UI.modal({ title, body: `<div class="msg ${kind}">${U.esc(msg).replace(/\n/g, '<br>')}</div>`, buttons: [{ label: 'OK', kind: 'primary' }] });
  },

  confirm(title, html, onYes, yesLabel = 'Delete') {
    UI.modal({ title, body: `<p>${html}</p>`, buttons: [{ label: 'Cancel' }, { label: yesLabel, kind: 'danger', onClick: () => { onYes(); } }] });
  },

  opts(f, ctx, S, row) {
    const o = typeof f.options === 'function' ? f.options(ctx, S, row) : (f.options || []);
    return o.map(x => (typeof x === 'object' ? x : { value: String(x), label: String(x) }));
  },

  // Render one input; `vals` is the object holding the value (form values or a list row).
  input(f, vals, rerender, parent) {
    const S = Store.S;
    const t = f.type || 'text';
    const ctx = parent || vals;
    if (t === 'select') {
      const opts = UI.opts(f, ctx, S, parent ? vals : undefined);
      const s = U.el('select', { 'aria-label': f.label });
      if (f.placeholder !== undefined) s.append(U.el('option', { value: '' }, f.placeholder));
      if (!opts.length && f.placeholder === undefined) {
        s.append(U.el('option', { value: '' }, f.empty || '— none available —'));
        vals[f.name] = '';
      } else if (!opts.some(o => o.value === vals[f.name])) {
        vals[f.name] = f.placeholder !== undefined ? '' : opts[0].value;
      }
      for (const o of opts) s.append(U.el('option', { value: o.value, selected: o.value === vals[f.name] }, o.label));
      s.addEventListener('change', () => { vals[f.name] = s.value; rerender(); });
      return s;
    }
    if (t === 'multiselect') {
      const box = U.el('div', { class: 'multi' });
      const opts = UI.opts(f, ctx, S);
      if (!opts.length) box.append(U.el('div', { class: 'muted' }, f.empty || '— none available —'));
      vals[f.name] = (vals[f.name] || []).filter(v => opts.some(o => o.value === v));
      for (const o of opts) {
        const cb = U.el('input', { type: 'checkbox', checked: vals[f.name].includes(o.value) });
        cb.addEventListener('change', () => {
          const a = vals[f.name];
          if (cb.checked) { if (!a.includes(o.value)) a.push(o.value); } else a.splice(a.indexOf(o.value), 1);
          if (f.rerender) rerender();
        });
        box.append(U.el('label', { class: 'chk' }, cb, ' ', o.label));
      }
      return box;
    }
    if (t === 'checkbox') {
      const cb = U.el('input', { type: 'checkbox', checked: !!vals[f.name] });
      cb.addEventListener('change', () => { vals[f.name] = cb.checked; rerender(); });
      return U.el('label', { class: 'chk' }, cb, ' ', f.text || 'Enabled');
    }
    if (t === 'textarea') {
      const ta = U.el('textarea', { rows: f.rows || 6, spellcheck: 'false', 'aria-label': f.label });
      ta.value = vals[f.name] ?? '';
      ta.addEventListener('input', () => { vals[f.name] = ta.value; });
      return ta;
    }
    if (t === 'list') {
      const box = U.el('div', { class: 'listf' });
      const rows = (vals[f.name] ||= []);
      if (rows.length) {
        const table = U.el('table', { class: 'lt' });
        table.append(U.el('tr', {}, ...f.fields.map(sf => U.el('th', {}, sf.label)), U.el('th')));
        rows.forEach((row, i) => {
          const tr = U.el('tr');
          for (const sf of f.fields) {
            const td = U.el('td');
            if (sf.show && !sf.show(row)) td.append(U.el('span', { class: 'muted' }, sf.na || '—'));
            else td.append(UI.input(sf, row, rerender, vals));
            tr.append(td);
          }
          tr.append(U.el('td', {}, U.el('button', { class: 'btn sm ghost', type: 'button', title: 'Remove', onclick: () => { rows.splice(i, 1); rerender(); } }, '✕')));
          table.append(tr);
        });
        box.append(table);
      } else box.append(U.el('div', { class: 'muted small' }, f.emptyText || 'No rows yet.'));
      box.append(U.el('button', {
        class: 'btn sm', type: 'button',
        onclick: () => {
          const r = {};
          for (const sf of f.fields) r[sf.name] = typeof sf.default === 'function' ? sf.default(vals, Store.S) : (sf.default ?? '');
          rows.push(r);
          rerender();
        },
      }, '+ ' + (f.addLabel || 'Add row')));
      return box;
    }
    const inp = U.el('input', {
      type: t === 'number' ? 'number' : t === 'password' ? 'password' : 'text',
      placeholder: f.placeholder || '', min: f.min, max: f.max, 'aria-label': f.label, spellcheck: 'false',
    });
    inp.value = vals[f.name] ?? '';
    inp.addEventListener('input', () => {
      vals[f.name] = t === 'number' ? (inp.value === '' ? '' : Number(inp.value)) : inp.value;
    });
    return inp;
  },

  form({ title, fields, values = {}, submitLabel = 'Create', onSubmit, wide, intro }) {
    const S = Store.S;
    const vals = {};
    for (const f of fields) {
      if (f.type === 'info') continue;
      let d = values[f.name];
      if (d === undefined) d = typeof f.default === 'function' ? f.default(S, values) : f.default;
      if (d === undefined) d = f.type === 'multiselect' || f.type === 'list' ? [] : f.type === 'checkbox' ? false : '';
      vals[f.name] = d !== null && typeof d === 'object' ? JSON.parse(JSON.stringify(d)) : d;
    }
    for (const [k, v] of Object.entries(values)) if (!(k in vals)) vals[k] = v;

    const wrap = U.el('div', { class: 'form' });
    const errBox = U.el('div', { class: 'form-err' });
    const visible = f => !f.show || f.show(vals, S);
    const render = () => {
      wrap.innerHTML = '';
      if (intro) wrap.append(U.el('div', { class: 'finfo', html: intro }));
      for (const f of fields) {
        if (!visible(f)) continue;
        if (f.type === 'info') { wrap.append(U.el('div', { class: 'finfo ' + (f.kind || ''), html: typeof f.html === 'function' ? f.html(vals, S) : f.html })); continue; }
        const row = U.el('div', { class: 'frow' });
        row.append(U.el('label', {}, f.label, f.required ? U.el('span', { class: 'req' }, ' *') : null));
        row.append(UI.input(f, vals, render));
        if (f.help) row.append(U.el('div', { class: 'fhelp', html: typeof f.help === 'function' ? f.help(vals, S) : f.help }));
        row.append(U.el('div', { class: 'ferr', 'data-err': f.name }));
        wrap.append(row);
      }
    };
    render();

    UI.modal({
      title, wide, body: U.el('div', {}, errBox, wrap),
      buttons: [{ label: 'Cancel' }, {
        label: submitLabel, kind: 'primary',
        onClick: () => {
          wrap.querySelectorAll('.ferr').forEach(e => { e.textContent = ''; });
          errBox.textContent = '';
          let bad = false;
          for (const f of fields) {
            if (f.type === 'info' || !visible(f)) continue;
            const v = vals[f.name];
            const empty = v === '' || v == null || (Array.isArray(v) && !v.length);
            let msg = null;
            if (f.required && empty) msg = 'This field is required';
            else if (f.validate && !empty) msg = f.validate(v, vals, S);
            else if (f.validate && f.validateEmpty) msg = f.validate(v, vals, S);
            if (!msg && f.type === 'list' && f.fields) {
              outer: for (const [i, row] of (v || []).entries()) {
                for (const sf of f.fields) {
                  if (sf.show && !sf.show(row)) continue;
                  const sv = row[sf.name];
                  if (sf.required && (sv === '' || sv == null)) { msg = `Row ${i + 1}: ${sf.label} is required`; break outer; }
                  const m = sf.validate && sf.validate(sv, row, vals, S);
                  if (m) { msg = `Row ${i + 1}: ${m}`; break outer; }
                }
              }
            }
            if (msg) {
              bad = true;
              const e = [...wrap.querySelectorAll('.ferr')].find(x => x.dataset.err === f.name);
              if (e) e.textContent = msg;
            }
          }
          if (bad) { errBox.textContent = 'Please fix the highlighted fields.'; return false; }
          const out = { ...vals };
          for (const f of fields) if (!visible(f)) delete out[f.name];
          let res;
          try { res = onSubmit(out); } catch (e) { console.error(e); res = 'Something went wrong: ' + e.message; }
          if (typeof res === 'string') { errBox.textContent = res; return false; }
        },
      }],
    });
  },

  terminal({ title, banner, prompt, onCommand }) {
    const out = U.el('div', { class: 'term-out' });
    const pr = U.el('span', { class: 'term-pr' });
    const inp = U.el('input', { class: 'term-in', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Terminal input' });
    const term = U.el('div', { class: 'term' }, out, U.el('div', { class: 'term-line' }, pr, inp));
    const hist = [];
    let hi = 0;
    const setPrompt = () => { pr.textContent = (typeof prompt === 'function' ? prompt() : prompt) + ' '; };
    const print = (txt, cls = '') => { out.append(U.el('div', { class: 'term-o ' + cls }, txt)); term.scrollTop = term.scrollHeight; };
    if (banner) print(banner, 'dim');
    setPrompt();
    const m = UI.modal({ title, body: term, wide: true, buttons: [], cls: 'term-modal' });
    term.addEventListener('click', () => inp.focus());
    setTimeout(() => inp.focus(), 50);
    inp.addEventListener('keydown', async e => {
      if (e.key === 'Enter') {
        const cmd = inp.value;
        inp.value = '';
        if (cmd.trim()) { hist.push(cmd); hi = hist.length; }
        print(pr.textContent + cmd);
        const c = cmd.trim();
        if (c === 'clear') { out.innerHTML = ''; return; }
        if (c === 'exit' || c === 'logout') { print('logout\nConnection closed.', 'dim'); setTimeout(m.close, 600); return; }
        let r;
        try { r = await onCommand(c); } catch (err) { r = 'error: ' + err.message; }
        if (r) print(r);
        setPrompt();
      } else if (e.key === 'ArrowUp') {
        if (hi > 0) { hi--; inp.value = hist[hi]; e.preventDefault(); }
      } else if (e.key === 'ArrowDown') {
        if (hi < hist.length) { hi++; inp.value = hist[hi] || ''; }
      }
    });
    return { print, close: m.close };
  },

  browser(url, html) {
    const frame = U.el('iframe', { class: 'bframe', sandbox: '', title: 'Simulated browser' });
    frame.srcdoc = html;
    const secure = url.startsWith('https');
    const bar = U.el('div', { class: 'bbar' }, U.el('span', { class: 'dots' }, '● ● ●'),
      U.el('div', { class: 'burl' }, U.el('span', { class: secure ? 'lock' : 'insecure' }, secure ? '🔒' : 'Not secure'), ' ', url));
    UI.modal({ title: 'Browser', body: U.el('div', { class: 'browser' }, bar, frame), wide: true, buttons: [] });
  },

  table(cols, rows) {
    const t = U.el('table', { class: 'grid' });
    t.append(U.el('tr', {}, ...cols.map(c => U.el('th', {}, c))));
    for (const r of rows) t.append(U.el('tr', {}, ...r.map(v => U.el('td', { html: v }))));
    return t;
  },
};
