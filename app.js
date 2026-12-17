(() => {
  // === STATE ===
  const state = {
    demoMode: false,
    models: [],           // [{ id, name }]
    tags: [],             // [{ id, name }]
    // initialAssigned: Map<tagId, Set<modelId>>
    initialAssigned: new Map(),
    // currentAssigned: Map<tagId, Set<modelId>>
    currentAssigned: new Map(),
    lastClicked: null,    // { tagId, visibleIndex } for Shift+Click range toggle
    csvParsed: null,      // { headers, rows }
  };

  // === DOM REFS ===
  const $ = (id) => document.getElementById(id);
  const inpOrigin = $('inp-origin');
  const inpGuid = $('inp-guid');
  const inpView = $('inp-view');
  const inpToken = $('inp-token');
  const inpSearch = $('inp-search');
  const selFilter = $('sel-filter');
  const statsPill = $('stats-pill');
  const statusBanner = $('status-banner');
  const emptyState = $('empty-state');
  const matrixScroll = $('matrix-scroll');
  const matrixHead = $('matrix-head');
  const matrixBody = $('matrix-body');
  const btnLoad = $('btn-load');
  const btnDemo = $('btn-demo');
  const btnNewTag = $('btn-new-tag');
  const btnExport = $('btn-export');
  const btnRevert = $('btn-revert');
  const btnApply = $('btn-apply');
  const logDrawer = $('log-drawer');
  const logOutput = $('log-output');

  // === LOGGING & STATUS ===
  function log(msg, data) {
    const ts = new Date().toLocaleTimeString();
    const line = `[${ts}] ${msg}` + (data !== undefined ? `\n${JSON.stringify(data, null, 2)}` : '');
    logOutput.textContent += (logOutput.textContent ? '\n' : '') + line;
    logOutput.scrollTop = logOutput.scrollHeight;
  }

  function showStatus(msg, type = 'info') {
    statusBanner.textContent = msg;
    statusBanner.className = `status-banner ${type}`;
  }

  // === API CLIENT (via local /proxy to avoid CORS) ===
  function getToken() {
    return inpToken.value.replace(/^Bearer\s+/i, '').trim();
  }

  async function api(method, endpoint, body) {
    const origin = inpOrigin.value.trim().replace(/\/+$/, '');
    const guid = inpGuid.value.trim();
    const view = inpView.value;
    const token = getToken();
    if (!token) throw new Error('Please paste your Bearer Token first.');

    const sep = endpoint.includes('?') ? '&' : '?';
    const url = `/proxy/Projects/${encodeURIComponent(guid)}/${endpoint}${sep}view=${encodeURIComponent(view)}`;
    log(`${method} ${url}`, body);

    const res = await fetch(url, {
      method,
      headers: {
        'X-Target-Origin': origin,
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* plain text or empty */ }

    log(`-> HTTP ${res.status}`, json ?? (text ? text.slice(0, 300) : '(empty)'));
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} on ${method} ${endpoint}: ${text.slice(0, 200)}`);
    }
    return json;
  }

  function extractArray(data) {
    if (Array.isArray(data)) return data;
    if (!data || typeof data !== 'object') return [];
    for (const k of ['items', 'models', 'modelTags', 'tags', 'data', 'result']) {
      if (Array.isArray(data[k])) return data[k];
    }
    return [];
  }

  // === LOAD LIVE DATA ===
  async function loadLiveData() {
    try {
      btnLoad.disabled = true;
      showStatus('Loading models and tags from BIMcollab...', 'info');
      state.demoMode = false;

      const [tagsRaw, modelsRaw] = await Promise.all([
        api('GET', 'ModelTags'),
        api('GET', 'Models'),
      ]);

      const tagsArr = extractArray(tagsRaw);
      const modelsArr = extractArray(modelsRaw);

      state.models = modelsArr
        .map(m => ({
          id: m.id ?? m.modelId ?? m.Id ?? m.ModelId,
          name: (m.name ?? m.fileName ?? m.modelName ?? m.title ?? m.Name ?? String(m.id)).trim(),
          raw: m,
        }))
        .filter(m => m.id != null)
        .sort((a, b) => a.name.localeCompare(b.name));

      state.tags = tagsArr
        .map(t => ({
          id: t.id ?? t.modelTagId ?? t.tagId ?? t.Id,
          name: (t.name ?? t.tagName ?? t.Name ?? String(t.id)).trim(),
          raw: t,
        }))
        .filter(t => t.id != null)
        .sort((a, b) => a.name.localeCompare(b.name));

      // Build initial assignments from either tag objects or model objects
      state.initialAssigned = new Map();
      for (const t of state.tags) {
        const set = new Set();
        const r = t.raw;
        const ids = r.modelIds ?? r.modelIdList ?? r.assignedModelIdList ?? r.models ?? [];
        if (Array.isArray(ids)) {
          for (const item of ids) {
            const mid = typeof item === 'object' ? (item.id ?? item.modelId) : item;
            if (mid != null) set.add(mid);
          }
        }
        state.initialAssigned.set(t.id, set);
      }

      // Also check if models carry tagIds / modelTags
      for (const m of state.models) {
        const r = m.raw;
        const tids = r.tagIds ?? r.modelTagIds ?? r.tags ?? r.modelTags ?? [];
        if (Array.isArray(tids)) {
          for (const item of tids) {
            const tid = typeof item === 'object' ? (item.id ?? item.tagId ?? item.modelTagId) : item;
            if (tid != null && state.initialAssigned.has(tid)) {
              state.initialAssigned.get(tid).add(m.id);
            }
          }
        }
      }

      // If no assignments were embedded in GET ModelTags / GET Models, try fetching per-tag models
      const totalFound = [...state.initialAssigned.values()].reduce((s, set) => s + set.size, 0);
      if (totalFound === 0 && state.tags.length > 0 && state.models.length > 0) {
        log('No inline tag-model links found; checking GET ModelTags/{id}/Models...');
        for (const t of state.tags) {
          try {
            const tm = await api('GET', `ModelTags/${t.id}/Models`);
            const arr = extractArray(tm);
            for (const item of arr) {
              const mid = typeof item === 'object' ? (item.id ?? item.modelId) : item;
              if (mid != null) state.initialAssigned.get(t.id).add(mid);
            }
          } catch {
            // Stop probing if endpoint doesn't support GET
            break;
          }
        }
      }

      cloneInitialToCurrent();
      render();
      showStatus(`Loaded ${state.models.length} models and ${state.tags.length} tags.`, 'success');
    } catch (err) {
      showStatus(err.message, 'error');
      logDrawer.classList.remove('hidden');
    } finally {
      btnLoad.disabled = false;
    }
  }

  // === DEMO DATA ===
  function loadDemoData() {
    state.demoMode = true;
    state.models = [
      { id: 100101, name: 'PRJ_SEC1_ARC_3D_Building_A_001' },
      { id: 100102, name: 'PRJ_SEC1_STR_3D_Foundation_001' },
      { id: 100103, name: 'PRJ_SEC1_STR_3D_Bridge_001' },
      { id: 100104, name: 'PRJ_SEC2_MEP_3D_Drainage_001' },
      { id: 100105, name: 'PRJ_SEC2_MEP_3D_Electrical_001' },
      { id: 100106, name: 'PRJ_SEC2_CIV_3D_Alignment_001' },
      { id: 100107, name: 'PRJ_SEC2_CIV_3D_Earthworks_001' },
      { id: 100108, name: 'PRJ_SEC3_GEO_3D_Terrain_001' },
      { id: 100109, name: 'PRJ_SEC3_ENV_3D_NoiseBarrier_001' },
    ];
    state.tags = [
      { id: 5001, name: 'Section 1' },
      { id: 5002, name: 'Section 2' },
      { id: 5003, name: 'Section 3' },
      { id: 5004, name: 'Architecture' },
      { id: 5005, name: 'Structural' },
      { id: 5006, name: 'MEP' },
      { id: 5007, name: 'Civil' },
      { id: 5008, name: 'Existing' },
    ];
    state.initialAssigned = new Map([
      [5001, new Set([100101, 100102, 100103])],
      [5002, new Set([100104, 100105, 100106, 100107])],
      [5003, new Set([100108, 100109])],
      [5004, new Set([100101])],
      [5005, new Set([100102, 100103])],
      [5006, new Set([100104, 100105])],
      [5007, new Set([100106, 100107, 100109])],
      [5008, new Set([100108])],
    ]);
    cloneInitialToCurrent();
    render();
    showStatus('Demo mode active — click cells or Shift+Click ranges to test! Switch to Live Data anytime.', 'info');
  }

  function cloneInitialToCurrent() {
    state.currentAssigned = new Map();
    for (const [tid, set] of state.initialAssigned.entries()) {
      state.currentAssigned.set(tid, new Set(set));
    }
  }

  // === DIFF CALCULATION ===
  function computeDiffs() {
    const diffs = []; // [{ tagId, tagName, assign: [], unassign: [] }]
    let totalChanges = 0;
    for (const t of state.tags) {
      const init = state.initialAssigned.get(t.id) || new Set();
      const curr = state.currentAssigned.get(t.id) || new Set();
      const assign = [];
      const unassign = [];
      for (const mid of curr) if (!init.has(mid)) assign.push(mid);
      for (const mid of init) if (!curr.has(mid)) unassign.push(mid);
      if (assign.length || unassign.length) {
        diffs.push({ tagId: t.id, tagName: t.name, assign, unassign });
        totalChanges += assign.length + unassign.length;
      }
    }
    return { diffs, totalChanges };
  }

  function isModelModified(modelId) {
    for (const t of state.tags) {
      const a = state.initialAssigned.get(t.id)?.has(modelId) || false;
      const b = state.currentAssigned.get(t.id)?.has(modelId) || false;
      if (a !== b) return true;
    }
    return false;
  }

  function isModelUntagged(modelId) {
    for (const t of state.tags) {
      if (state.currentAssigned.get(t.id)?.has(modelId)) return false;
    }
    return true;
  }

  function getVisibleModels() {
    const q = inpSearch.value.trim().toLowerCase();
    const mode = selFilter.value;
    return state.models.filter(m => {
      if (q && !m.name.toLowerCase().includes(q) && !String(m.id).includes(q)) return false;
      if (mode === 'untagged' && !isModelUntagged(m.id)) return false;
      if (mode === 'modified' && !isModelModified(m.id)) return false;
      return true;
    });
  }

  // === RENDER MATRIX ===
  function render() {
    const hasData = state.models.length > 0 || state.tags.length > 0;
    emptyState.classList.toggle('hidden', hasData);
    matrixScroll.classList.toggle('hidden', !hasData);
    if (!hasData) return;

    const visibleModels = getVisibleModels();
    const { totalChanges } = computeDiffs();

    statsPill.textContent = `${visibleModels.length}/${state.models.length} models • ${state.tags.length} tags`;
    btnApply.disabled = totalChanges === 0;
    btnRevert.disabled = totalChanges === 0;
    btnApply.textContent = `Apply Changes (${totalChanges})`;

    // Header
    const headRow = document.createElement('tr');
    const thModel = document.createElement('th');
    thModel.className = 'col-model';
    thModel.textContent = 'Model Name';
    headRow.appendChild(thModel);

    for (const tag of state.tags) {
      const th = document.createElement('th');
      const currSet = state.currentAssigned.get(tag.id) || new Set();
      const allVisibleChecked = visibleModels.length > 0 && visibleModels.every(m => currSet.has(m.id));

      const wrap = document.createElement('div');
      wrap.className = 'tag-col-head';
      wrap.innerHTML = `
        <span class="tag-col-name" title="${escapeHtml(tag.name)}">${escapeHtml(tag.name)}</span>
        <span class="tag-col-meta">
          <input type="checkbox" ${allVisibleChecked ? 'checked' : ''} title="Toggle all visible models for ${escapeHtml(tag.name)}" />
          <span>${currSet.size}</span>
        </span>
      `;
      wrap.querySelector('input').addEventListener('change', (e) => {
        const checked = e.target.checked;
        const set = state.currentAssigned.get(tag.id);
        for (const m of visibleModels) {
          if (checked) set.add(m.id);
          else set.delete(m.id);
        }
        render();
      });
      th.appendChild(wrap);
      headRow.appendChild(th);
    }
    matrixHead.innerHTML = '';
    matrixHead.appendChild(headRow);

    // Body
    const frag = document.createDocumentFragment();
    visibleModels.forEach((model, rowIdx) => {
      const tr = document.createElement('tr');

      const tdModel = document.createElement('td');
      tdModel.className = 'col-model';
      tdModel.innerHTML = `
        <span title="${escapeHtml(model.name)}">${escapeHtml(model.name)}</span>
        <span class="model-id-badge">${model.id}</span>
      `;
      tr.appendChild(tdModel);

      for (const tag of state.tags) {
        const td = document.createElement('td');
        const was = state.initialAssigned.get(tag.id)?.has(model.id) || false;
        const now = state.currentAssigned.get(tag.id)?.has(model.id) || false;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cell-btn';
        if (now && was) {
          btn.classList.add('assigned');
          btn.textContent = 'X';
        } else if (now && !was) {
          btn.classList.add('pending-add');
          btn.textContent = '+X';
        } else if (!now && was) {
          btn.classList.add('pending-remove');
          btn.textContent = 'X';
        } else {
          btn.textContent = '·';
        }

        btn.addEventListener('click', (e) => {
          const set = state.currentAssigned.get(tag.id);
          const targetVal = !now;

          if (e.shiftKey && state.lastClicked && state.lastClicked.tagId === tag.id) {
            const from = Math.min(state.lastClicked.visibleIndex, rowIdx);
            const to = Math.max(state.lastClicked.visibleIndex, rowIdx);
            for (let i = from; i <= to; i++) {
              const mid = visibleModels[i].id;
              if (targetVal) set.add(mid);
              else set.delete(mid);
            }
          } else {
            if (targetVal) set.add(model.id);
            else set.delete(model.id);
          }

          state.lastClicked = { tagId: tag.id, visibleIndex: rowIdx };
          render();
        });

        td.appendChild(btn);
        tr.appendChild(td);
      }

      frag.appendChild(tr);
    });

    matrixBody.innerHTML = '';
    matrixBody.appendChild(frag);
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  // === APPLY CHANGES ===
  async function applyChanges() {
    const { diffs, totalChanges } = computeDiffs();
    if (!diffs.length) return;

    if (state.demoMode) {
      for (const d of diffs) {
        const init = state.initialAssigned.get(d.tagId);
        d.assign.forEach(id => init.add(id));
        d.unassign.forEach(id => init.delete(id));
      }
      render();
      showStatus(`[Demo] Applied ${totalChanges} change(s) across ${diffs.length} tag(s).`, 'success');
      return;
    }

    btnApply.disabled = true;
    let okCount = 0;
    const errors = [];

    for (const d of diffs) {
      try {
        showStatus(`Updating tag "${d.tagName}" (+${d.assign.length} / -${d.unassign.length})...`, 'info');
        await api('POST', `ModelTags/${d.tagId}/Models`, {
          assignedModelIdList: d.assign,
          unassignedModelIdList: d.unassign,
        });
        const init = state.initialAssigned.get(d.tagId);
        d.assign.forEach(id => init.add(id));
        d.unassign.forEach(id => init.delete(id));
        okCount++;
      } catch (err) {
        errors.push(`${d.tagName}: ${err.message}`);
      }
    }

    render();
    if (errors.length) {
      showStatus(`Updated ${okCount}/${diffs.length} tags. Errors: ${errors.join(' | ')}`, 'error');
      logDrawer.classList.remove('hidden');
    } else {
      showStatus(`Successfully applied ${totalChanges} change(s) across ${okCount} tag(s) in BIMcollab!`, 'success');
    }
  }

  // === CREATE NEW TAG ===
  async function createTag(name) {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (state.tags.some(t => t.name.toLowerCase() === trimmed.toLowerCase())) {
      showStatus(`Tag "${trimmed}" already exists.`, 'error');
      return;
    }

    if (state.demoMode) {
      const id = Math.max(37000, ...state.tags.map(t => Number(t.id) || 0)) + 1;
      state.tags.push({ id, name: trimmed });
      state.tags.sort((a, b) => a.name.localeCompare(b.name));
      state.initialAssigned.set(id, new Set());
      state.currentAssigned.set(id, new Set());
      render();
      showStatus(`[Demo] Created tag "${trimmed}".`, 'success');
      return;
    }

    try {
      showStatus(`Creating tag "${trimmed}"...`, 'info');
      const created = await api('POST', 'ModelTags', { name: trimmed });
      const newId = created?.id ?? created?.modelTagId ?? created?.tagId;
      if (newId != null) {
        state.tags.push({ id: newId, name: trimmed, raw: created });
        state.tags.sort((a, b) => a.name.localeCompare(b.name));
        state.initialAssigned.set(newId, new Set());
        state.currentAssigned.set(newId, new Set());
        render();
        showStatus(`Created tag "${trimmed}" (ID ${newId}).`, 'success');
      } else {
        await loadLiveData();
      }
    } catch (err) {
      showStatus(`Could not create tag via API: ${err.message}`, 'error');
      logDrawer.classList.remove('hidden');
    }
  }

  // === CSV MATRIX IMPORT ===
  function parseCsv(text) {
    const clean = text.replace(/^\uFEFF/, '');
    const lines = clean.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length < 2) return null;
    const first = lines[0];
    const sep = (first.match(/;/g)?.length || 0) >= (first.match(/,/g)?.length || 0)
      ? (first.includes('\t') ? '\t' : ';')
      : ',';
    const splitRow = (line) => line.split(sep).map(c => c.replace(/^"|"$/g, '').replace(/""/g, '"').trim());
    return { headers: splitRow(lines[0]), rows: lines.slice(1).map(splitRow) };
  }

  function applyCsvImport(modelColIdx, alsoUnassign) {
    const { headers, rows } = state.csvParsed;
    const stripExt = s => s.replace(/\.(ifc|ifczip|rvt)$/i, '').trim().toLowerCase();

    const modelLookup = new Map();
    for (const m of state.models) {
      modelLookup.set(m.name.toLowerCase(), m.id);
      modelLookup.set(stripExt(m.name), m.id);
    }

    const tagLookup = new Map(state.tags.map(t => [t.name.toLowerCase(), t.id]));

    // Map CSV column index -> tagId
    const colToTagId = new Map();
    const unmatchedTags = [];
    headers.forEach((h, idx) => {
      if (idx === modelColIdx || !h) return;
      const tid = tagLookup.get(h.toLowerCase());
      if (tid != null) colToTagId.set(idx, tid);
      else if (!/modellname|model/i.test(h)) unmatchedTags.push(h);
    });

    let matchedRows = 0;
    const unmatchedModels = [];

    for (const row of rows) {
      const mName = row[modelColIdx] || '';
      if (!mName) continue;
      const mid = modelLookup.get(mName.toLowerCase()) ?? modelLookup.get(stripExt(mName));
      if (mid == null) {
        unmatchedModels.push(mName);
        continue;
      }
      matchedRows++;
      for (const [colIdx, tid] of colToTagId.entries()) {
        const val = (row[colIdx] || '').trim().toLowerCase();
        const marked = val === 'x' || val === '1' || val === 'yes' || val === 'ja' || val === 'true';
        const set = state.currentAssigned.get(tid);
        if (marked) set.add(mid);
        else if (alsoUnassign) set.delete(mid);
      }
    }

    render();
    log('CSV Import summary', {
      matchedRows,
      matchedTagColumns: colToTagId.size,
      unmatchedTags,
      unmatchedModelsCount: unmatchedModels.length,
      unmatchedModelsSample: unmatchedModels.slice(0, 10),
    });
    showStatus(
      `Imported ${matchedRows} models across ${colToTagId.size} matching tag columns.` +
      (unmatchedModels.length ? ` (${unmatchedModels.length} models not found — see API Log)` : '') +
      ` Review green/red diffs and click Apply Changes.`,
      unmatchedModels.length ? 'info' : 'success'
    );
  }

  // === CSV MATRIX EXPORT ===
  function exportCsv() {
    if (!state.models.length) return;
    const header = ['Modellname', ...state.tags.map(t => t.name)];
    const rows = [header];
    for (const m of state.models) {
      const row = [m.name];
      for (const t of state.tags) {
        row.push(state.currentAssigned.get(t.id)?.has(m.id) ? 'X' : '');
      }
      rows.push(row);
    }
    const csv = '\uFEFF' + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n');
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' })),
      download: 'bimcollab-tag-matrix.csv',
    });
    a.click();
  }

  // === EVENT WIRING ===
  btnLoad.addEventListener('click', loadLiveData);
  btnDemo.addEventListener('click', loadDemoData);
  btnApply.addEventListener('click', applyChanges);
  btnRevert.addEventListener('click', () => {
    cloneInitialToCurrent();
    render();
    showStatus('Reverted all unsaved changes.', 'info');
  });
  btnExport.addEventListener('click', exportCsv);
  inpSearch.addEventListener('input', render);
  selFilter.addEventListener('change', render);

  $('btn-eye').addEventListener('click', () => {
    inpToken.type = inpToken.type === 'password' ? 'text' : 'password';
  });
  $('btn-toggle-log').addEventListener('click', () => logDrawer.classList.toggle('hidden'));
  $('btn-clear-log').addEventListener('click', () => { logOutput.textContent = ''; });

  // New Tag Modal
  const modalNewTag = $('modal-new-tag');
  const inpNewTagName = $('inp-new-tag-name');
  btnNewTag.addEventListener('click', () => {
    inpNewTagName.value = '';
    modalNewTag.classList.remove('hidden');
    inpNewTagName.focus();
  });
  $('btn-cancel-tag').addEventListener('click', () => modalNewTag.classList.add('hidden'));
  $('btn-confirm-tag').addEventListener('click', async () => {
    modalNewTag.classList.add('hidden');
    await createTag(inpNewTagName.value);
  });
  inpNewTagName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btn-confirm-tag').click();
    if (e.key === 'Escape') modalNewTag.classList.add('hidden');
  });

  // CSV Import Modal
  const modalCsv = $('modal-csv');
  const selCsvCol = $('sel-csv-model-col');
  $('inp-csv').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!state.models.length) {
      showStatus('Load your live data (or Demo) first before importing a CSV matrix.', 'error');
      return;
    }
    const parsed = parseCsv(await file.text());
    if (!parsed) {
      showStatus('Could not parse CSV file.', 'error');
      return;
    }
    state.csvParsed = parsed;
    $('csv-summary').textContent = `Found ${parsed.rows.length} rows and ${parsed.headers.length} columns in "${file.name}".`;
    selCsvCol.innerHTML = parsed.headers
      .map((h, i) => `<option value="${i}">${escapeHtml(h || `Column ${i + 1}`)}</option>`)
      .join('');
    // Auto-select "Modellname (neu)" if present
    const neuIdx = parsed.headers.findIndex(h => /neu/i.test(h));
    if (neuIdx >= 0) selCsvCol.value = String(neuIdx);
    modalCsv.classList.remove('hidden');
  });
  $('btn-cancel-csv').addEventListener('click', () => modalCsv.classList.add('hidden'));
  $('btn-confirm-csv').addEventListener('click', () => {
    modalCsv.classList.add('hidden');
    applyCsvImport(Number(selCsvCol.value), $('chk-csv-unassign').checked);
  });
})();
