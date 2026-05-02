/**
 * みどり訪問クリニック ナレッジベース
 * フロントエンド SPA ロジック
 */

const App = (() => {
  // ==============================
  // 状態管理
  // ==============================
  let state = {
    manifest: null,       // { files: [{id, title, path, updated}] }
    articles: {},         // { id: article }
    graphData: null,      // { nodes, edges }
    currentId: null,
    theme: localStorage.getItem('kb-theme') || 'dark',
    searchIndex: [],      // [{ id, title, content }]
    searchFocus: -1,
  };

  // ==============================
  // 初期化
  // ==============================
  async function init() {
    applyTheme(state.theme);

    try {
      const res = await fetch('data/manifest.json');
      if (!res.ok) throw new Error('manifest.json not found');
      state.manifest = await res.json();
    } catch {
      showError('data/manifest.json が見つかりません。<br>まず <code>python scripts/build.py</code> を実行してください。');
      return;
    }

    buildFileTree();
    buildSearchIndex();
    setupKeyboard();

    // URLパラメータからページ復元
    const params = new URLSearchParams(location.search);
    const page = params.get('page');
    if (page) {
      await openArticle(page);
    }

    // popstate
    window.addEventListener('popstate', async (e) => {
      if (e.state?.id) await openArticle(e.state.id, false);
      else showWelcome();
    });
  }

  // ==============================
  // ファイルツリー
  // ==============================
  function buildFileTree() {
    const tree = document.getElementById('file-tree');
    tree.innerHTML = '';

    const files = [...(state.manifest?.files || [])].sort((a, b) =>
      a.title.localeCompare(b.title, 'ja')
    );

    if (files.length === 0) {
      tree.innerHTML = '<div class="empty-state" style="padding:12px 16px">記事がありません</div>';
      return;
    }

    files.forEach(f => {
      const item = document.createElement('div');
      item.className = 'tree-item';
      item.dataset.id = f.id;
      item.innerHTML = `
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
        </svg>
        <span class="tree-item-name">${escHtml(f.title)}</span>
      `;
      item.addEventListener('click', () => openArticle(f.id));
      tree.appendChild(item);
    });
  }

  function updateTreeActive(id) {
    document.querySelectorAll('.tree-item').forEach(el => {
      el.classList.toggle('active', el.dataset.id === id);
    });
    // アクティブ項目をスクロール表示
    const active = document.querySelector('.tree-item.active');
    if (active) active.scrollIntoView({ block: 'nearest' });
  }

  // ==============================
  // 記事を開く
  // ==============================
  async function openArticle(id, pushHistory = true) {
    if (!state.articles[id]) {
      await loadArticle(id);
    }
    const art = state.articles[id];
    if (!art) {
      showError(`記事 "${id}" が見つかりません。`);
      return;
    }

    state.currentId = id;
    renderArticle(art);
    updateTreeActive(id);
    renderLocalGraph(id);
    renderTOC();
    renderBacklinks(art);

    if (pushHistory) {
      const url = `?page=${encodeURIComponent(id)}`;
      history.pushState({ id }, art.title, url);
    }
    document.title = `${art.title} | みどり ナレッジベース`;
  }

  async function loadArticle(id) {
    try {
      const res = await fetch(`data/${encodeURIComponent(id)}.json`);
      if (!res.ok) throw new Error();
      state.articles[id] = await res.json();
    } catch {
      state.articles[id] = null;
    }
  }

  // ==============================
  // 記事レンダリング
  // ==============================
  function renderArticle(art) {
    const el = document.getElementById('page-content');

    // wikiリンクを HTML に変換してから marked に渡す
    const processedMd = preprocessWikiLinks(art.content);

    marked.use({
      renderer: buildMarkedRenderer(),
      gfm: true,
      breaks: false,
    });

    const html = marked.parse(processedMd);

    el.innerHTML = `
      <div id="page-meta">
        <span id="page-updated">最終更新: ${art.updated || ''}</span>
      </div>
      <div class="markdown-body">${html}</div>
      <div id="backlinks-section" style="margin-top:48px; padding-top:24px; border-top:1px solid var(--border)">
        <div class="panel-title" style="font-size:13px; margin-bottom:8px; text-transform:none; letter-spacing:0">
          🔗 バックリンク
        </div>
        <div id="inline-backlinks"></div>
      </div>
    `;

    // コードブロックをハイライト
    el.querySelectorAll('pre code').forEach(block => {
      hljs.highlightElement(block);
    });

    // wikiリンクのクリック
    el.querySelectorAll('[data-wiki]').forEach(a => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        openArticle(a.dataset.wiki);
      });
    });

    // インラインバックリンク
    renderInlineBacklinks(art);

    // スクロール先頭
    document.getElementById('main').scrollTop = 0;
  }

  function preprocessWikiLinks(md) {
    return md.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => {
      const exists = state.manifest?.files.some(f => f.id === target);
      const cls = exists ? 'wiki-link' : 'wiki-link unresolved';
      const text = label || target;
      return `<a class="${cls}" data-wiki="${escAttr(target)}" href="?page=${encodeURIComponent(target)}">${escHtml(text)}</a>`;
    });
  }

  function buildMarkedRenderer() {
    const renderer = new marked.Renderer();
    // 見出しにアンカー付与
    renderer.heading = function(text, level) {
      const rawText = text.replace(/<[^>]+>/g, '');
      const anchor = rawText.replace(/\s+/g, '-').replace(/[^\w　-鿿゠-ヿ぀-ゟ-]/g, '');
      return `<h${level} id="${escAttr(anchor)}">${text}</h${level}>`;
    };
    return renderer;
  }

  function renderInlineBacklinks(art) {
    const container = document.getElementById('inline-backlinks');
    if (!container) return;
    const bls = art.backlinks || [];
    if (bls.length === 0) {
      container.innerHTML = '<div class="empty-state">この記事へのリンク元はありません</div>';
      return;
    }
    container.innerHTML = bls.map(id => {
      const f = state.manifest?.files.find(f => f.id === id);
      const title = f?.title || id;
      return `<a class="backlink-item" data-wiki="${escAttr(id)}" href="?page=${encodeURIComponent(id)}">${escHtml(title)}</a>`;
    }).join('');
    container.querySelectorAll('[data-wiki]').forEach(a => {
      a.addEventListener('click', (e) => { e.preventDefault(); openArticle(a.dataset.wiki); });
    });
  }

  // ==============================
  // 目次 (TOC)
  // ==============================
  function renderTOC() {
    const list = document.getElementById('toc-list');
    const headings = document.querySelectorAll('.markdown-body h2, .markdown-body h3, .markdown-body h4');
    if (headings.length === 0) {
      list.innerHTML = '<li class="empty-state">見出しなし</li>';
      return;
    }
    list.innerHTML = '';
    headings.forEach(h => {
      const li = document.createElement('li');
      const level = parseInt(h.tagName[1]);
      li.className = `toc-item level-${level}`;
      li.textContent = h.textContent;
      li.addEventListener('click', () => h.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      list.appendChild(li);
    });

    // スクロールで現在位置をハイライト
    const main = document.getElementById('main');
    main.addEventListener('scroll', updateTOCActive, { passive: true });
  }

  function updateTOCActive() {
    const headings = [...document.querySelectorAll('.markdown-body h2, .markdown-body h3, .markdown-body h4')];
    const scrollTop = document.getElementById('main').scrollTop + 60;
    let current = null;
    for (const h of headings) {
      if (h.offsetTop <= scrollTop) current = h;
    }
    document.querySelectorAll('.toc-item').forEach((li, i) => {
      li.classList.toggle('active', headings[i] === current);
    });
  }

  // ==============================
  // バックリンク (右サイドバー)
  // ==============================
  function renderBacklinks(art) {
    const container = document.getElementById('backlinks-list');
    const bls = art.backlinks || [];
    if (bls.length === 0) {
      container.innerHTML = '<div class="empty-state">なし</div>';
      return;
    }
    container.innerHTML = bls.map(id => {
      const f = state.manifest?.files.find(f => f.id === id);
      const title = f?.title || id;
      return `<a class="backlink-item" data-wiki="${escAttr(id)}">${escHtml(title)}</a>`;
    }).join('');
    container.querySelectorAll('[data-wiki]').forEach(a => {
      a.addEventListener('click', () => openArticle(a.dataset.wiki));
    });
  }

  // ==============================
  // ローカルグラフ
  // ==============================
  async function renderLocalGraph(centerId) {
    if (!state.graphData) await loadGraphData();
    const gd = state.graphData;
    if (!gd) return;

    const svgEl = document.getElementById('local-graph-svg');
    svgEl.innerHTML = '';

    const container = document.getElementById('local-graph-container');
    const W = container.clientWidth || 216;
    const H = container.clientHeight || 200;

    // 現在ノードとその隣接ノードだけ抽出
    const neighborIds = new Set([centerId]);
    gd.edges.forEach(e => {
      if (e.source === centerId) neighborIds.add(e.target);
      if (e.target === centerId) neighborIds.add(e.source);
    });

    const nodes = gd.nodes.filter(n => neighborIds.has(n.id)).map(n => ({ ...n }));
    const edges = gd.edges.filter(e => neighborIds.has(e.source) && neighborIds.has(e.target)).map(e => ({ ...e }));

    drawForceGraph(svgEl, nodes, edges, centerId, W, H, true);
  }

  async function loadGraphData() {
    try {
      const res = await fetch('data/graph.json');
      if (res.ok) state.graphData = await res.json();
    } catch { /* ignore */ }
  }

  function drawForceGraph(svgEl, nodes, edges, centerId, W, H, isLocal) {
    const svg = d3.select(svgEl)
      .attr('viewBox', `0 0 ${W} ${H}`)
      .attr('width', W).attr('height', H);

    const g = svg.append('g');

    // ズーム
    svg.call(d3.zoom()
      .scaleExtent([0.3, 4])
      .on('zoom', (event) => g.attr('transform', event.transform))
    );

    const sim = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(edges).id(d => d.id).distance(isLocal ? 60 : 80))
      .force('charge', d3.forceManyBody().strength(isLocal ? -120 : -80))
      .force('center', d3.forceCenter(W / 2, H / 2))
      .force('collision', d3.forceCollide(18));

    const link = g.append('g').selectAll('line')
      .data(edges).enter().append('line')
      .attr('class', 'graph-link');

    const node = g.append('g').selectAll('g')
      .data(nodes).enter().append('g')
      .attr('class', d => `graph-node${d.id === centerId ? ' current' : ''}`)
      .call(d3.drag()
        .on('start', (event, d) => { if (!event.active) sim.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; })
        .on('drag', (event, d) => { d.fx = event.x; d.fy = event.y; })
        .on('end', (event, d) => { if (!event.active) sim.alphaTarget(0); d.fx = null; d.fy = null; })
      )
      .on('click', (event, d) => { event.stopPropagation(); openArticle(d.id); });

    node.append('circle').attr('r', d => d.id === centerId ? 10 : 7);

    node.append('text')
      .attr('dy', d => d.id === centerId ? 18 : 15)
      .text(d => d.title.length > 8 ? d.title.slice(0, 7) + '…' : d.title);

    sim.on('tick', () => {
      link
        .attr('x1', d => d.source.x).attr('y1', d => d.source.y)
        .attr('x2', d => d.target.x).attr('y2', d => d.target.y);
      node.attr('transform', d => `translate(${d.x},${d.y})`);
    });
  }

  // ==============================
  // グローバルグラフ
  // ==============================
  async function openGlobalGraph() {
    if (!state.graphData) await loadGraphData();
    const gd = state.graphData;
    if (!gd || !gd.nodes.length) {
      alert('グラフデータがありません。先に記事を開いてください。');
      return;
    }

    document.getElementById('global-graph-overlay').classList.add('visible');

    // 少し遅延してサイズ確定後に描画
    setTimeout(() => {
      const svgEl = document.getElementById('global-graph-svg');
      svgEl.innerHTML = '';
      const container = document.getElementById('global-graph-container');
      const W = container.clientWidth;
      const H = container.clientHeight;
      const nodes = gd.nodes.map(n => ({ ...n }));
      const edges = gd.edges.map(e => ({ ...e }));
      drawForceGraph(svgEl, nodes, edges, state.currentId, W, H, false);
    }, 50);
  }

  function closeGlobalGraph(e) {
    if (!e || e.target === document.getElementById('global-graph-overlay')) {
      document.getElementById('global-graph-overlay').classList.remove('visible');
    }
  }

  // ==============================
  // 検索
  // ==============================
  function buildSearchIndex() {
    state.searchIndex = (state.manifest?.files || []).map(f => ({
      id: f.id,
      title: f.title,
      content: '', // 遅延ロード
    }));
  }

  function openSearch() {
    document.getElementById('search-overlay').classList.add('visible');
    const input = document.getElementById('search-modal-input');
    input.value = '';
    input.focus();
    renderSearchResults([]);
    state.searchFocus = -1;
  }

  function closeSearch(e) {
    if (!e || e.target === document.getElementById('search-overlay')) {
      document.getElementById('search-overlay').classList.remove('visible');
    }
  }

  async function onSearch(query) {
    state.searchFocus = -1;
    if (!query.trim()) { renderSearchResults([]); return; }

    const q = query.toLowerCase();
    const results = [];

    for (const item of state.searchIndex) {
      // タイトル一致
      if (item.title.toLowerCase().includes(q)) {
        results.push({ ...item, snippet: item.title, match: 'title' });
        continue;
      }
      // 本文一致（遅延ロード）
      if (!item.content && state.articles[item.id]) {
        item.content = state.articles[item.id].content || '';
      }
      if (!item.content) {
        // 未ロードの場合はタイトルのみで判断済み → skip
        // バックグラウンドでロードは行わない（UX優先）
      }
      if (item.content) {
        const idx = item.content.toLowerCase().indexOf(q);
        if (idx !== -1) {
          const start = Math.max(0, idx - 30);
          const end = Math.min(item.content.length, idx + q.length + 60);
          let snippet = item.content.slice(start, end).replace(/[#*`>\[\]]/g, '');
          snippet = snippet.replace(new RegExp(escRegex(query), 'gi'), m => `<mark>${escHtml(m)}</mark>`);
          results.push({ ...item, snippet, match: 'content' });
        }
      }
    }

    renderSearchResults(results.slice(0, 20));
  }

  function renderSearchResults(results) {
    const container = document.getElementById('search-results');
    if (results.length === 0) {
      container.innerHTML = '<div id="search-no-result">結果なし</div>';
      return;
    }
    container.innerHTML = results.map((r, i) =>
      `<div class="search-result-item" data-id="${escAttr(r.id)}" data-idx="${i}">
        <div class="search-result-title">${escHtml(r.title)}</div>
        <div class="search-result-snippet">${r.snippet}</div>
      </div>`
    ).join('');
    container.querySelectorAll('.search-result-item').forEach(el => {
      el.addEventListener('click', () => {
        openArticle(el.dataset.id);
        closeSearch();
      });
    });
  }

  function onSearchKey(e) {
    const items = document.querySelectorAll('.search-result-item');
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      state.searchFocus = Math.min(state.searchFocus + 1, items.length - 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      state.searchFocus = Math.max(state.searchFocus - 1, 0);
    } else if (e.key === 'Enter' && state.searchFocus >= 0) {
      const item = items[state.searchFocus];
      if (item) { openArticle(item.dataset.id); closeSearch(); }
      return;
    } else if (e.key === 'Escape') {
      closeSearch();
      return;
    }
    items.forEach((el, i) => el.classList.toggle('focused', i === state.searchFocus));
    if (items[state.searchFocus]) items[state.searchFocus].scrollIntoView({ block: 'nearest' });
  }

  // ==============================
  // キーボードショートカット
  // ==============================
  function setupKeyboard() {
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        openSearch();
      }
      if (e.key === 'Escape') {
        closeSearch();
        closeGlobalGraph();
      }
    });
  }

  // ==============================
  // テーマ切替
  // ==============================
  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('kb-theme', state.theme);
    applyTheme(state.theme);
  }

  function applyTheme(theme) {
    document.body.classList.toggle('light', theme === 'light');
  }

  // ==============================
  // サイドバー
  // ==============================
  function toggleSidebar() {
    document.getElementById('left-sidebar').classList.toggle('open');
  }

  // ==============================
  // ウェルカム画面
  // ==============================
  function showWelcome() {
    state.currentId = null;
    document.getElementById('page-content').innerHTML = `
      <div id="welcome">
        <h1>🌿 みどり ナレッジベース</h1>
        <p>院内ナレッジベースへようこそ</p>
        <p>左のサイドバーから記事を選択してください</p>
        <div class="hint">
          <kbd>Ctrl</kbd>+<kbd>K</kbd> で検索
          &nbsp;·&nbsp;
          右上のグラフアイコンで全体グラフを表示
        </div>
      </div>
    `;
    document.getElementById('toc-list').innerHTML = '<li class="empty-state">記事を開いてください</li>';
    document.getElementById('backlinks-list').innerHTML = '<div class="empty-state">なし</div>';
    document.getElementById('local-graph-svg').innerHTML = '';
    document.title = 'みどり訪問クリニック ナレッジベース';
    updateTreeActive(null);
  }

  function showError(msg) {
    document.getElementById('page-content').innerHTML =
      `<div style="padding:40px; color:var(--text-secondary)">
        <h2 style="color:var(--accent); margin-bottom:12px">⚠️ エラー</h2>
        <p>${msg}</p>
      </div>`;
  }

  // ==============================
  // ユーティリティ
  // ==============================
  function escHtml(s) {
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
  function escAttr(s) { return String(s).replace(/"/g, '&quot;'); }
  function escRegex(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  // ==============================
  // 公開 API
  // ==============================
  return {
    init,
    openArticle,
    openSearch,
    closeSearch,
    onSearch,
    onSearchKey,
    openGlobalGraph,
    closeGlobalGraph,
    toggleTheme,
    toggleSidebar,
  };
})();

// DOMContentLoaded で起動
document.addEventListener('DOMContentLoaded', () => App.init());
