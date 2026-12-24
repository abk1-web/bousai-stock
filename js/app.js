/**
 * 家庭内 防災備蓄管理アプリ - メインコントローラ (app.js)
 */
(function (global) {
  const Bousai = (global.Bousai = global.Bousai || {});
  const KEYS = Bousai.STORAGE_KEYS;
  const esc = Bousai.esc;
  const icon = Bousai.icon;

  const state = {
    view: 'dashboard', // 'dashboard' | 'inventory' | 'map' | 'shopping' | 'settings'
    dataset: {
      items: [],
      locations: [],
      settings: Bousai.normalizeSettings({}),
      logs: [],
      serverTime: '',
    },
    actor: localStorage.getItem(KEYS.CURRENT_ACTOR) || 'パパ',
    lastSyncAt: localStorage.getItem(KEYS.LAST_SYNC_AT) || '',
    online: navigator.onLine,
    isBusy: false,
    isSyncing: false,
    busyMessage: '',
    // Inventory filters
    filters: {
      q: '',
      category: '',
      location_id: '',
      carry_type: '',
      expiry: '', // '' | 'expired' | 'soon' | 'warn' | 'ok' | 'none'
      sort: 'expiry', // 'expiry' | 'name' | 'qty' | 'updated'
      showDeleted: false,
    },
    // Shopping options
    includeSoonInShopping: true,
    // Map UI state
    map: {
      selectedLocId: '',
      highlightLocId: '',
      isAddPinMode: false,
      isBlockEdit: false,
      selectedBlockId: '',
      floorplanDataUrl: '',
      locPhotoUrls: {},
    },
    // Print view mode
    printGroupBy: 'category', // 'category' | 'location'
    pendingImportJson: null,
  };

  /* ==================== Toast / Loading ==================== */

  let toastTimer = null;
  function showToast(msg, type) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast is-visible' + (type ? ' toast-' + type : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('is-visible');
    }, 3200);
  }

  function setBusy(busy, message) {
    state.isBusy = busy;
    state.busyMessage = message || '更新中...';
    const overlay = document.getElementById('busyOverlay');
    const text = document.getElementById('busyText');
    if (overlay) overlay.hidden = !busy;
    if (text) text.textContent = state.busyMessage;
  }

  function setSyncing(syncing) {
    state.isSyncing = syncing;
    const btn = document.getElementById('syncBtn');
    if (btn) {
      btn.disabled = syncing;
      btn.classList.toggle('is-spinning', syncing);
    }
  }

  /* ==================== Modals ==================== */

  function openModal(title, bodyHtml, opts) {
    const root = document.getElementById('modalRoot');
    if (!root) return;
    const sizeClass = opts && opts.wide ? ' modal-wide' : '';
    root.innerHTML =
      '<div class="modal-backdrop" data-close-modal="1">' +
      '<div class="modal-dialog' +
      sizeClass +
      '" role="dialog" aria-modal="true" aria-labelledby="modalTitle">' +
      '<div class="modal-header">' +
      '<h3 id="modalTitle">' +
      esc(title) +
      '</h3>' +
      '<button type="button" class="icon-btn" data-close-modal="1" aria-label="閉じる">' +
      icon('close') +
      '</button>' +
      '</div>' +
      '<div class="modal-body">' +
      bodyHtml +
      '</div>' +
      '</div>' +
      '</div>';
    root.hidden = false;
    root.querySelectorAll('[data-close-modal]').forEach(function (el) {
      el.addEventListener('click', function (e) {
        if (e.target === el || el.tagName === 'BUTTON') closeModal();
      });
    });
  }

  function closeModal() {
    const root = document.getElementById('modalRoot');
    if (!root) return;
    root.hidden = true;
    root.innerHTML = '';
  }

  /* ==================== Helpers ==================== */

  function getActiveItems() {
    return (state.dataset.items || []).filter(function (it) {
      return !it.deleted;
    });
  }

  function getLocationById(locId) {
    return (state.dataset.locations || []).find(function (l) {
      return l.location_id === locId;
    });
  }

  function getShoppingItems() {
    return getActiveItems()
      .filter(function (it) {
        return Bousai.isNeedsRestock(it, state.includeSoonInShopping);
      })
      .sort(function (a, b) {
        const ea = Bousai.getExpiryStatus(a.expiry_date);
        const eb = Bousai.getExpiryStatus(b.expiry_date);
        if (ea.rank !== eb.rank) return ea.rank - eb.rank;
        const qa = (Number(a.quantity) || 0) - (Number(a.threshold) || 0);
        const qb = (Number(b.quantity) || 0) - (Number(b.threshold) || 0);
        return qa - qb;
      });
  }

  function ensureActorValid() {
    const members = state.dataset.settings.members || ['パパ', 'ママ'];
    if (members.indexOf(state.actor) === -1) {
      state.actor = members[0] || '家族';
      localStorage.setItem(KEYS.CURRENT_ACTOR, state.actor);
    }
  }

  function applyDataset(ds) {
    state.dataset = ds;
    state.lastSyncAt = localStorage.getItem(KEYS.LAST_SYNC_AT) || Bousai.nowStr();
    ensureActorValid();
    document.title = (ds.settings.app_title || 'わが家の防災備蓄') + ' | 防災備蓄管理';
    // 間取り図画像の非同期解決
    resolveFloorplanImage();
    if (state.map.selectedLocId && !getLocationById(state.map.selectedLocId)) {
      state.map.selectedLocId = '';
    }
  }

  async function resolveFloorplanImage() {
    const s = state.dataset.settings;
    if (s.floorplan_mode !== 'image' || (!s.floorplan_file_id && !s.floorplan_url)) {
      if (state.map.floorplanDataUrl) {
        state.map.floorplanDataUrl = '';
        if (state.view === 'map') renderView();
      }
      return;
    }
    const url = await Bousai.api.resolveImageUrl(s.floorplan_file_id, s.floorplan_url);
    if (url && url !== state.map.floorplanDataUrl) {
      state.map.floorplanDataUrl = url;
      if (state.view === 'map') renderView();
    }
  }

  async function resolveLocationPhoto(loc) {
    if (!loc || (!loc.photo_file_id && !loc.photo_url)) return null;
    const key = loc.location_id + '|' + (loc.photo_file_id || loc.photo_url);
    if (state.map.locPhotoUrls[key]) return state.map.locPhotoUrls[key];
    const url = await Bousai.api.resolveImageUrl(loc.photo_file_id, loc.photo_url);
    if (url) {
      state.map.locPhotoUrls[key] = url;
      if (state.view === 'map' && state.map.selectedLocId === loc.location_id) renderView();
    }
    return url;
  }

  /* ==================== Shell Rendering ==================== */

  function renderHeader() {
    const isCloud = Bousai.api.isCloud();
    const titleEl = document.getElementById('brandTitle');
    if (titleEl) titleEl.textContent = state.dataset.settings.app_title || 'わが家の防災備蓄';

    const modeBadge = document.getElementById('modeBadge');
    if (modeBadge) {
      if (!state.online) {
        modeBadge.textContent = 'オフライン';
        modeBadge.className = 'status-pill is-offline';
      } else if (isCloud) {
        modeBadge.textContent = 'クラウド同期';
        modeBadge.className = 'status-pill is-cloud';
      } else {
        modeBadge.textContent = 'モックモード';
        modeBadge.className = 'status-pill is-mock';
      }
    }

    const syncTimeEl = document.getElementById('lastSyncLabel');
    if (syncTimeEl) {
      syncTimeEl.textContent = '最終同期: ' + Bousai.formatShortDateTime(state.lastSyncAt);
    }

    const actorSelect = document.getElementById('actorSelect');
    if (actorSelect) {
      const members = state.dataset.settings.members || ['パパ', 'ママ'];
      actorSelect.innerHTML = members
        .map(function (m) {
          return '<option value="' + esc(m) + '"' + (m === state.actor ? ' selected' : '') + '>' + esc(m) + '</option>';
        })
        .join('');
    }

    const sideModeNote = document.getElementById('sidebarSyncInfo');
    if (sideModeNote) {
      sideModeNote.innerHTML =
        '<div class="side-sync-title">' +
        (isCloud ? 'Googleスプレッドシート連携中' : 'ローカルモックで動作中') +
        '</div>' +
        '<div class="side-sync-meta">' +
        (state.online ? 'オンライン' : 'オフライン閲覧モード') +
        ' ・ ' +
        esc(Bousai.formatShortDateTime(state.lastSyncAt)) +
        '</div>';
    }
  }

  function renderNavBadges() {
    const shoppingCount = getShoppingItems().length;
    document.querySelectorAll('[data-nav-badge="shopping"]').forEach(function (el) {
      el.textContent = shoppingCount > 0 ? String(shoppingCount) : '';
      el.hidden = shoppingCount === 0;
    });
    document.querySelectorAll('[data-nav]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-nav') === state.view);
    });
  }

  function render() {
    renderHeader();
    renderNavBadges();
    renderView();
  }

  function navigate(viewName) {
    state.view = viewName;
    if (viewName !== 'map') {
      state.map.isAddPinMode = false;
      state.map.isBlockEdit = false;
    }
    renderNavBadges();
    renderView();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  /* ==================== Views ==================== */

  function renderView() {
    const main = document.getElementById('mainView');
    if (!main) return;
    switch (state.view) {
      case 'dashboard':
        main.innerHTML = buildDashboardHtml();
        bindDashboardEvents(main);
        break;
      case 'inventory':
        main.innerHTML = buildInventoryHtml();
        bindInventoryEvents(main);
        break;
      case 'map':
        main.innerHTML = buildMapHtml();
        bindMapEvents(main);
        break;
      case 'shopping':
        main.innerHTML = buildShoppingHtml();
        bindShoppingEvents(main);
        break;
      case 'settings':
        main.innerHTML = buildSettingsHtml();
        bindSettingsEvents(main);
        break;
    }
  }

  /* ---------- 1. ダッシュボード ---------- */

  function buildDashboardHtml() {
    const active = getActiveItems();
    const s = state.dataset.settings;
    const readiness = Bousai.calcReadiness(active, s);
    const shopping = getShoppingItems();

    // 期限ステータス集計
    const expCounts = { expired: 0, soon: 0, warn: 0, ok: 0, none: 0 };
    active.forEach(function (it) {
      const st = Bousai.getExpiryStatus(it.expiry_date);
      expCounts[st.code] = (expCounts[st.code] || 0) + 1;
    });

    // カテゴリ集計
    const catStats = Bousai.CATEGORIES.map(function (c) {
      const list = active.filter(function (it) {
        return it.category === c.id;
      });
      let alertCount = 0;
      let totalQty = 0;
      list.forEach(function (it) {
        totalQty += Number(it.quantity) || 0;
        if (Bousai.isNeedsRestock(it, false)) alertCount++;
      });
      return {
        cat: c,
        itemCount: list.length,
        totalQty: totalQty,
        alertCount: alertCount,
      };
    });

    const offlineBanner = !state.online
      ? '<div class="banner banner-offline">' +
        icon('alert') +
        '<div><strong>オフライン閲覧中</strong>：最後に同期した時点（' +
        esc(Bousai.formatShortDateTime(state.lastSyncAt)) +
        '）の在庫と間取り図を表示しています。</div></div>'
      : '';

    const mockBanner = !Bousai.api.isCloud()
      ? '<div class="banner banner-info">' +
        icon('share') +
        '<div>サンプルデータで動作中です。家族で共有する場合は <button type="button" class="link-btn" data-jump-settings="cloud">設定からGoogleスプレッドシート連携</button> を行ってください。</div></div>'
      : '';

    const overallColor =
      readiness.overallPct >= 80 ? 'var(--ok)' : readiness.overallPct >= 50 ? 'var(--warn)' : 'var(--soon)';

    const gaugesHtml = readiness.metrics
      .map(function (m) {
        const barColor = m.pct >= 100 ? 'var(--ok)' : m.pct >= 60 ? 'var(--primary)' : 'var(--soon)';
        return (
          '<div class="gauge-item">' +
          '<div class="gauge-head">' +
          '<span class="gauge-label">' +
          esc(m.label) +
          '</span>' +
          '<span class="gauge-value"><strong>' +
          esc(m.have) +
          '</strong> / ' +
          esc(m.target) +
          ' ' +
          esc(m.unit) +
          ' <span class="gauge-pct">(' +
          m.pct +
          '%)</span></span>' +
          '</div>' +
          '<div class="gauge-track"><div class="gauge-fill" style="width:' +
          m.pct +
          '%;background:' +
          barColor +
          ';"></div></div>' +
          '<div class="gauge-note">' +
          esc(m.note) +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    const expCards = [
      { code: 'expired', label: '期限切れ', count: expCounts.expired, cls: 'is-expired' },
      { code: 'soon', label: '1か月以内', count: expCounts.soon, cls: 'is-soon' },
      { code: 'warn', label: '3か月以内', count: expCounts.warn, cls: 'is-warn' },
      { code: 'ok', label: '余裕あり', count: expCounts.ok, cls: 'is-ok' },
    ]
      .map(function (e) {
        return (
          '<button type="button" class="exp-stat-card ' +
          e.cls +
          '" data-filter-expiry="' +
          e.code +
          '">' +
          '<span class="exp-stat-num">' +
          e.count +
          '</span>' +
          '<span class="exp-stat-label">' +
          e.label +
          '</span>' +
          '</button>'
        );
      })
      .join('');

    const catCardsHtml = catStats
      .map(function (st) {
        return (
          '<button type="button" class="cat-card" data-filter-cat="' +
          esc(st.cat.id) +
          '">' +
          '<div class="cat-card-icon" style="color:' +
          st.cat.color +
          ';background:' +
          st.cat.bg +
          ';">' +
          icon(st.cat.icon) +
          '</div>' +
          '<div class="cat-card-body">' +
          '<div class="cat-card-name">' +
          esc(st.cat.label) +
          '</div>' +
          '<div class="cat-card-meta">' +
          st.itemCount +
          '品目・計 ' +
          st.totalQty +
          '</div>' +
          '</div>' +
          (st.alertCount > 0 ? '<span class="cat-alert-dot" title="要確認">' + st.alertCount + '</span>' : '') +
          '</button>'
        );
      })
      .join('');

    const urgentPreview = shopping.slice(0, 5);
    const urgentHtml =
      urgentPreview.length === 0
        ? '<div class="empty-inline">現在、要買い足し・期限切れのアイテムはありません。</div>'
        : '<ul class="mini-list">' +
          urgentPreview
            .map(function (it) {
              const reasons = Bousai.getRestockReasons(it);
              const badgeHtml = reasons
                .map(function (r) {
                  return '<span class="chip chip-' + r.type + '">' + esc(r.label) + '</span>';
                })
                .join('');
              return (
                '<li class="mini-list-row">' +
                '<div class="mini-row-main">' +
                '<div class="mini-row-title">' +
                esc(it.name) +
                '</div>' +
                '<div class="mini-row-meta">残 ' +
                it.quantity +
                esc(it.unit) +
                ' / 目安 ' +
                it.threshold +
                esc(it.unit) +
                ' ' +
                badgeHtml +
                '</div>' +
                '</div>' +
                '<button type="button" class="btn btn-sm btn-outline" data-restock-id="' +
                esc(it.id) +
                '">補充</button>' +
                '</li>'
              );
            })
            .join('') +
          '</ul>';

    const logsPreview = (state.dataset.logs || []).slice(0, 5);
    const logsHtml =
      logsPreview.length === 0
        ? '<div class="empty-inline">まだ更新履歴がありません。</div>'
        : '<ul class="log-list">' +
          logsPreview
            .map(function (lg) {
              return (
                '<li class="log-row">' +
                '<span class="log-time">' +
                esc(Bousai.formatShortDateTime(lg.timestamp)) +
                '</span>' +
                '<span class="log-actor">' +
                esc(lg.actor) +
                '</span>' +
                '<span class="log-text"><strong>' +
                esc(lg.item_name) +
                '</strong> を' +
                esc(lg.action) +
                (lg.detail ? '（' + esc(lg.detail) + '）' : '') +
                '</span>' +
                '</li>'
              );
            })
            .join('') +
          '</ul>';

    return (
      '<section class="page">' +
      '<div class="page-header">' +
      '<div><h1>ダッシュボード</h1><p class="page-sub">家族' +
      readiness.totalPeople +
      '人（大人' +
      readiness.adults +
      '・子/他' +
      readiness.children +
      '） / 目標 ' +
      readiness.targetDays +
      '日分 ・ 全' +
      active.length +
      '品目</p></div>' +
      '<button type="button" class="btn btn-primary" data-action="new-item">' +
      icon('plus') +
      '<span>登録</span></button>' +
      '</div>' +
      offlineBanner +
      mockBanner +
      '<div class="grid-dash-top">' +
      '<div class="card readiness-card">' +
      '<div class="card-head">' +
      '<h2>備蓄の達成率</h2>' +
      '<span class="overall-badge" style="color:' +
      overallColor +
      ';">総合 ' +
      readiness.overallPct +
      '%</span>' +
      '</div>' +
      '<div class="gauges-grid">' +
      gaugesHtml +
      '</div>' +
      '<p class="helper-note">※期限切れ・在庫0のアイテムは達成率カウントから除外しています。水は品名（2L・500ml・6本入り等）から自動換算します。</p>' +
      '</div>' +
      '<div class="card">' +
      '<div class="card-head"><h2>使用期限ステータス</h2>' +
      '<span class="muted-small">期限なし ' +
      expCounts.none +
      '件</span></div>' +
      '<div class="exp-stat-grid">' +
      expCards +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="card">' +
      '<div class="card-head"><h2>カテゴリ別サマリー</h2>' +
      '<button type="button" class="link-btn" data-nav-go="inventory">一覧を見る →</button></div>' +
      '<div class="cat-grid">' +
      catCardsHtml +
      '</div>' +
      '</div>' +
      '<div class="grid-dash-bottom">' +
      '<div class="card">' +
      '<div class="card-head"><h2>要買い足し・期限アラート (' +
      shopping.length +
      '件)</h2>' +
      '<button type="button" class="link-btn" data-nav-go="shopping">買い足しリスト →</button></div>' +
      urgentHtml +
      '</div>' +
      '<div class="card">' +
      '<div class="card-head"><h2>最近の更新履歴</h2>' +
      '<button type="button" class="link-btn" data-jump-settings="logs">すべて見る →</button></div>' +
      logsHtml +
      '</div>' +
      '</div>' +
      '</section>'
    );
  }

  function bindDashboardEvents(root) {
    root.querySelectorAll('[data-filter-expiry]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filters.expiry = btn.getAttribute('data-filter-expiry');
        state.filters.category = '';
        state.filters.showDeleted = false;
        navigate('inventory');
      });
    });
    root.querySelectorAll('[data-filter-cat]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filters.category = btn.getAttribute('data-filter-cat');
        state.filters.expiry = '';
        state.filters.showDeleted = false;
        navigate('inventory');
      });
    });
    root.querySelectorAll('[data-nav-go]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        navigate(btn.getAttribute('data-nav-go'));
      });
    });
    root.querySelectorAll('[data-jump-settings]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const target = btn.getAttribute('data-jump-settings');
        navigate('settings');
        setTimeout(function () {
          const el = document.getElementById('sec-' + target);
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 50);
      });
    });
    root.querySelectorAll('[data-restock-id]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openRestockModal(btn.getAttribute('data-restock-id'));
      });
    });
    const newBtn = root.querySelector('[data-action="new-item"]');
    if (newBtn) newBtn.addEventListener('click', function () { openItemModal(null); });
  }

  /* ---------- 2. アイテム在庫・使用期限管理 ---------- */

  function getFilteredItems() {
    const f = state.filters;
    const q = f.q.trim().toLowerCase();
    const list = (state.dataset.items || []).filter(function (it) {
      if (f.showDeleted ? !it.deleted : it.deleted) return false;
      if (f.category && it.category !== f.category) return false;
      if (f.location_id && it.location_id !== f.location_id) return false;
      if (f.carry_type && it.carry_type !== f.carry_type) return false;
      if (f.expiry) {
        const st = Bousai.getExpiryStatus(it.expiry_date);
        if (st.code !== f.expiry) return false;
      }
      if (q) {
        const loc = getLocationById(it.location_id);
        const hay = [it.name, it.category, it.memo, it.storage_detail, loc ? loc.name : ''].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    list.sort(function (a, b) {
      if (f.sort === 'name') return String(a.name).localeCompare(String(b.name), 'ja');
      if (f.sort === 'qty') return (Number(a.quantity) || 0) - (Number(b.quantity) || 0);
      if (f.sort === 'updated') return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
      // expiry default
      const ea = Bousai.getExpiryStatus(a.expiry_date);
      const eb = Bousai.getExpiryStatus(b.expiry_date);
      if (ea.rank !== eb.rank) return ea.rank - eb.rank;
      if (ea.daysLeft !== null && eb.daysLeft !== null) return ea.daysLeft - eb.daysLeft;
      return String(a.name).localeCompare(String(b.name), 'ja');
    });
    return list;
  }

  function buildItemCardHtml(it) {
    const cat = Bousai.CATEGORY_MAP[it.category] || Bousai.CATEGORIES[Bousai.CATEGORIES.length - 1];
    const exp = Bousai.getExpiryStatus(it.expiry_date);
    const loc = getLocationById(it.location_id);
    const isLow = !it.deleted && (Number(it.quantity) || 0) <= (Number(it.threshold) || 0);

    const statusChips = [];
    if (it.deleted) {
      statusChips.push('<span class="chip chip-muted">削除済み</span>');
    } else {
      if (exp.code === 'expired') statusChips.push('<span class="chip chip-expired">期限切れ</span>');
      else if (exp.code === 'soon') statusChips.push('<span class="chip chip-soon">' + esc(exp.label) + '</span>');
      else if (exp.code === 'warn') statusChips.push('<span class="chip chip-warn">' + esc(exp.label) + '</span>');
      if (isLow) statusChips.push('<span class="chip chip-soon">要補充</span>');
    }
    statusChips.push('<span class="chip chip-cat" style="color:' + cat.color + ';background:' + cat.bg + ';">' + esc(it.category) + '</span>');
    statusChips.push('<span class="chip chip-plain">' + esc(it.carry_type) + '</span>');

    return (
      '<article class="item-card' +
      (exp.code === 'expired' && !it.deleted ? ' is-expired' : isLow && !it.deleted ? ' is-low' : '') +
      (it.deleted ? ' is-deleted' : '') +
      '">' +
      '<div class="item-main">' +
      '<div class="item-chips">' +
      statusChips.join('') +
      '</div>' +
      '<h3 class="item-title">' +
      esc(it.name) +
      '</h3>' +
      '<div class="item-meta-grid">' +
      '<span>期限: <strong>' +
      (it.expiry_date ? esc(it.expiry_date) : 'なし') +
      '</strong></span>' +
      '<span>目安: ' +
      it.threshold +
      esc(it.unit) +
      '</span>' +
      '<span class="item-loc-meta">' +
      icon('pin', 'icon-xs') +
      ' ' +
      (loc ? esc(loc.name) : '場所未設定') +
      (it.storage_detail ? '（' + esc(it.storage_detail) + '）' : '') +
      '</span>' +
      '</div>' +
      (it.memo ? '<p class="item-memo">' + esc(it.memo) + '</p>' : '') +
      '<div class="item-footer-meta">最終更新: ' +
      esc(it.updated_by || '—') +
      ' / ' +
      esc(Bousai.formatShortDateTime(it.updated_at)) +
      '</div>' +
      '</div>' +
      '<div class="item-side">' +
      '<div class="qty-control">' +
      (it.deleted
        ? ''
        : '<button type="button" class="qty-btn" data-qty-delta="-1" data-id="' +
          esc(it.id) +
          '" aria-label="1減らす"' +
          (Number(it.quantity) <= 0 ? ' disabled' : '') +
          '>' +
          icon('minus') +
          '</button>') +
      '<div class="qty-display"><span class="qty-num">' +
      Number(it.quantity) +
      '</span><span class="qty-unit">' +
      esc(it.unit) +
      '</span></div>' +
      (it.deleted
        ? ''
        : '<button type="button" class="qty-btn qty-plus" data-qty-delta="1" data-id="' +
          esc(it.id) +
          '" aria-label="1増やす">' +
          icon('plus') +
          '</button>') +
      '</div>' +
      '<div class="item-actions">' +
      (loc
        ? '<button type="button" class="btn btn-xs btn-ghost" data-jump-loc="' +
          esc(loc.location_id) +
          '">' +
          icon('pin', 'icon-xs') +
          '場所を見る</button>'
        : '') +
      (it.deleted
        ? '<button type="button" class="btn btn-xs btn-outline" data-restore-id="' +
          esc(it.id) +
          '">復元</button>'
        : '<button type="button" class="btn btn-xs btn-outline" data-edit-id="' +
          esc(it.id) +
          '">' +
          icon('edit', 'icon-xs') +
          '編集</button>') +
      '</div>' +
      '</div>' +
      '</article>'
    );
  }

  function buildInventoryHtml() {
    const f = state.filters;
    const filtered = getFilteredItems();
    const locations = state.dataset.locations || [];

    const hasActiveFilter = Boolean(f.q || f.category || f.location_id || f.carry_type || f.expiry || f.showDeleted);

    return (
      '<section class="page">' +
      '<div class="page-header">' +
      '<div><h1>在庫・使用期限</h1><p class="page-sub">該当 ' +
      filtered.length +
      '件 / ワンタップで +1 / -1（ローリングストック対応）</p></div>' +
      '<button type="button" class="btn btn-primary" data-action="new-item">' +
      icon('plus') +
      '<span>追加</span></button>' +
      '</div>' +
      '<div class="card filter-card">' +
      '<div class="search-row">' +
      '<div class="search-box">' +
      icon('search') +
      '<input type="search" id="invSearch" placeholder="品名・場所・メモで検索..." value="' +
      esc(f.q) +
      '">' +
      '</div>' +
      '<div class="sort-row">' +
      '<label class="sort-label" for="invSort">並び替え</label>' +
      '<select id="invSort" aria-label="並び替え">' +
      '<option value="expiry"' + (f.sort === 'expiry' ? ' selected' : '') + '>期限が近い順</option>' +
      '<option value="qty"' + (f.sort === 'qty' ? ' selected' : '') + '>数量が少ない順</option>' +
      '<option value="name"' + (f.sort === 'name' ? ' selected' : '') + '>品名順</option>' +
      '<option value="updated"' + (f.sort === 'updated' ? ' selected' : '') + '>更新が新しい順</option>' +
      '</select>' +
      '</div>' +
      '</div>' +
      '<div class="filter-row">' +
      '<select id="invCat" aria-label="カテゴリ">' +
      '<option value="">全カテゴリ</option>' +
      Bousai.CATEGORIES.map(function (c) {
        return '<option value="' + esc(c.id) + '"' + (f.category === c.id ? ' selected' : '') + '>' + esc(c.label) + '</option>';
      }).join('') +
      '</select>' +
      '<select id="invLoc" aria-label="保管場所">' +
      '<option value="">全保管場所</option>' +
      locations
        .map(function (l) {
          return '<option value="' + esc(l.location_id) + '"' + (f.location_id === l.location_id ? ' selected' : '') + '>' + esc(l.name) + '</option>';
        })
        .join('') +
      '</select>' +
      '<select id="invCarry" aria-label="持ち出し区分">' +
      '<option value="">全持ち出し区分</option>' +
      Bousai.CARRY_TYPES.map(function (t) {
        return '<option value="' + esc(t) + '"' + (f.carry_type === t ? ' selected' : '') + '>' + esc(t) + '</option>';
      }).join('') +
      '</select>' +
      '<select id="invExp" aria-label="期限ステータス">' +
      '<option value="">全期限</option>' +
      '<option value="expired"' + (f.expiry === 'expired' ? ' selected' : '') + '>期限切れ</option>' +
      '<option value="soon"' + (f.expiry === 'soon' ? ' selected' : '') + '>1か月以内</option>' +
      '<option value="warn"' + (f.expiry === 'warn' ? ' selected' : '') + '>3か月以内</option>' +
      '<option value="ok"' + (f.expiry === 'ok' ? ' selected' : '') + '>余裕あり</option>' +
      '<option value="none"' + (f.expiry === 'none' ? ' selected' : '') + '>期限なし</option>' +
      '</select>' +
      '</div>' +
      '<div class="filter-footer">' +
      '<label class="toggle-inline"><input type="checkbox" id="invShowDel"' +
      (f.showDeleted ? ' checked' : '') +
      '> 削除済みアイテムを表示</label>' +
      (hasActiveFilter
        ? '<button type="button" class="link-btn" id="invClearFilter">フィルタをクリア</button>'
        : '') +
      '</div>' +
      '</div>' +
      (filtered.length === 0
        ? '<div class="card empty-state"><p>条件に合うアイテムが見つかりません。</p>' +
          '<button type="button" class="btn btn-outline" data-action="new-item">アイテムを新規登録</button></div>'
        : '<div class="item-list">' + filtered.map(buildItemCardHtml).join('') + '</div>') +
      '</section>'
    );
  }

  function bindInventoryEvents(root) {
    const newBtns = root.querySelectorAll('[data-action="new-item"]');
    newBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        openItemModal(null);
      });
    });

    const search = root.querySelector('#invSearch');
    if (search) {
      search.addEventListener('input', function () {
        state.filters.q = search.value;
        const pos = search.selectionStart;
        renderView();
        const next = document.getElementById('invSearch');
        if (next) {
          next.focus();
          try { next.setSelectionRange(pos, pos); } catch (_) {}
        }
      });
    }

    const bindSel = function (id, key) {
      const el = root.querySelector(id);
      if (el) {
        el.addEventListener('change', function () {
          state.filters[key] = el.value;
          renderView();
        });
      }
    };
    bindSel('#invSort', 'sort');
    bindSel('#invCat', 'category');
    bindSel('#invLoc', 'location_id');
    bindSel('#invCarry', 'carry_type');
    bindSel('#invExp', 'expiry');

    const delChk = root.querySelector('#invShowDel');
    if (delChk) {
      delChk.addEventListener('change', function () {
        state.filters.showDeleted = delChk.checked;
        renderView();
      });
    }

    const clr = root.querySelector('#invClearFilter');
    if (clr) {
      clr.addEventListener('click', function () {
        state.filters = {
          q: '',
          category: '',
          location_id: '',
          carry_type: '',
          expiry: '',
          sort: 'expiry',
          showDeleted: false,
        };
        renderView();
      });
    }

    bindItemActionButtons(root);
  }

  function bindItemActionButtons(root) {
    root.querySelectorAll('[data-qty-delta]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        if (state.isBusy) return;
        const id = btn.getAttribute('data-id');
        const delta = Number(btn.getAttribute('data-qty-delta'));
        await handleAdjustQty(id, delta);
      });
    });

    root.querySelectorAll('[data-edit-id]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openItemModal(btn.getAttribute('data-edit-id'));
      });
    });

    root.querySelectorAll('[data-restore-id]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        if (state.isBusy) return;
        await handleDeleteItem(btn.getAttribute('data-restore-id'), true);
      });
    });

    root.querySelectorAll('[data-jump-loc]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        jumpToLocationPin(btn.getAttribute('data-jump-loc'));
      });
    });
  }

  /* ---------- 3. 間取り図＆保管場所マップ ---------- */

  function jumpToLocationPin(locId) {
    state.map.selectedLocId = locId;
    state.map.highlightLocId = locId;
    state.map.isAddPinMode = false;
    state.map.isBlockEdit = false;
    navigate('map');
    setTimeout(function () {
      state.map.highlightLocId = '';
      const pinEl = document.querySelector('.map-pin[data-loc-id="' + locId + '"]');
      if (pinEl) pinEl.classList.remove('is-highlighted');
    }, 3500);
  }

  function buildMapHtml() {
    const s = state.dataset.settings;
    const locations = state.dataset.locations || [];
    const activeItems = getActiveItems();
    const isImageMode = s.floorplan_mode === 'image' && Boolean(state.map.floorplanDataUrl);
    const selectedLoc = getLocationById(state.map.selectedLocId);

    // 選択中ピンの詳細パネル
    let detailHtml = '';
    if (state.map.isBlockEdit) {
      const blocks = s.floorplan_blocks || [];
      const selBlock = blocks.find(function (b) {
        return b.id === state.map.selectedBlockId;
      });
      detailHtml =
        '<div class="card map-side-panel">' +
        '<div class="card-head"><h2>部屋ブロック編集</h2>' +
        '<button type="button" class="btn btn-sm btn-primary" id="btnAddBlock">' +
        icon('plus', 'icon-xs') +
        '部屋を追加</button></div>' +
        '<p class="helper-note">間取り図上で部屋をドラッグして移動、右下の青い四角でサイズを変更できます。</p>' +
        (selBlock
          ? '<form id="blockEditForm" class="form-stack">' +
            '<label class="field"><span>部屋名</span><input type="text" name="name" value="' +
            esc(selBlock.name) +
            '" required></label>' +
            '<div class="field"><span>背景色</span><div class="swatch-row">' +
            Bousai.ROOM_COLORS.map(function (c) {
              return (
                '<button type="button" class="swatch' +
                (selBlock.color === c.value ? ' is-active' : '') +
                '" data-block-color="' +
                c.value +
                '" style="background:' +
                c.value +
                ';" title="' +
                c.label +
                '"></button>'
              );
            }).join('') +
            '</div></div>' +
            '<div class="btn-row">' +
            '<button type="submit" class="btn btn-primary btn-sm">名前を保存</button>' +
            '<button type="button" class="btn btn-danger-outline btn-sm" id="btnDelBlock">この部屋を削除</button>' +
            '</div>' +
            '</form>'
          : '<div class="empty-inline">編集したい部屋ブロックをタップして選択してください。</div>') +
        '<div class="panel-footer-bar"><button type="button" class="btn btn-outline btn-block" id="btnFinishBlockEdit">編集を終了して戻る</button></div>' +
        '</div>';
    } else if (selectedLoc) {
      const stored = activeItems.filter(function (it) {
        return it.location_id === selectedLoc.location_id;
      });
      const photoKey = selectedLoc.location_id + '|' + (selectedLoc.photo_file_id || selectedLoc.photo_url);
      const photoUrl = state.map.locPhotoUrls[photoKey] || '';
      if ((selectedLoc.photo_file_id || selectedLoc.photo_url) && !photoUrl) {
        setTimeout(function () {
          resolveLocationPhoto(selectedLoc);
        }, 0);
      }

      detailHtml =
        '<div class="card map-side-panel">' +
        '<div class="card-head">' +
        '<div><h2>' +
        esc(selectedLoc.name) +
        '</h2><div class="muted-small">座標: ' +
        selectedLoc.x_pct +
        '%, ' +
        selectedLoc.y_pct +
        '%</div></div>' +
        '<div class="btn-row-tight">' +
        '<button type="button" class="icon-btn" id="btnEditLoc" title="場所名・メモを編集">' +
        icon('edit') +
        '</button>' +
        '<button type="button" class="icon-btn" id="btnCloseLoc" title="閉じる">' +
        icon('close') +
        '</button>' +
        '</div>' +
        '</div>' +
        (selectedLoc.detail_memo
          ? '<p class="loc-memo">' + esc(selectedLoc.detail_memo) + '</p>'
          : '<p class="muted-small">収納メモなし（右上の編集ボタンから追加できます）</p>') +
        '<div class="loc-photo-box">' +
        (photoUrl
          ? '<img src="' + esc(photoUrl) + '" alt="' + esc(selectedLoc.name) + 'の収納写真" class="loc-photo-img">'
          : '<div class="loc-photo-empty">収納写真（任意）</div>') +
        '<label class="btn btn-xs btn-outline loc-photo-btn">' +
        icon('camera', 'icon-xs') +
        (photoUrl ? '写真を変更' : '収納写真を追加') +
        '<input type="file" id="locPhotoInput" accept="image/png,image/jpeg,image/webp" hidden>' +
        '</label>' +
        '</div>' +
        '<div class="card-head sub-head"><h3>保管アイテム (' +
        stored.length +
        '件)</h3>' +
        '<button type="button" class="btn btn-xs btn-primary" id="btnAddItemHere">' +
        icon('plus', 'icon-xs') +
        'ここに追加</button></div>' +
        (stored.length === 0
          ? '<div class="empty-inline">この場所にはまだアイテムが登録されていません。</div>'
          : '<ul class="mini-list">' +
            stored
              .map(function (it) {
                const exp = Bousai.getExpiryStatus(it.expiry_date);
                const low = Number(it.quantity) <= Number(it.threshold);
                const badges = [];
                if (exp.code === 'expired') badges.push('<span class="chip chip-expired">期限切れ</span>');
                else if (exp.code === 'soon') badges.push('<span class="chip chip-soon">' + esc(exp.label) + '</span>');
                if (low) badges.push('<span class="chip chip-soon">要補充</span>');
                const metaParts = [];
                if (it.storage_detail) metaParts.push(esc(it.storage_detail));
                if (badges.length > 0) metaParts.push(badges.join(' '));
                return (
                  '<li class="mini-list-row">' +
                  '<div class="mini-row-main">' +
                  '<div class="mini-row-title">' +
                  esc(it.name) +
                  '</div>' +
                  (metaParts.length > 0
                    ? '<div class="mini-row-meta">' + metaParts.join(' ・ ') + '</div>'
                    : '') +
                  '</div>' +
                  '<div class="qty-inline">' +
                  '<button type="button" class="qty-btn-sm" data-qty-delta="-1" data-id="' + esc(it.id) + '"' +
                  (Number(it.quantity) <= 0 ? ' disabled' : '') +
                  '>-</button>' +
                  '<span>' + it.quantity + esc(it.unit) + '</span>' +
                  '<button type="button" class="qty-btn-sm" data-qty-delta="1" data-id="' + esc(it.id) + '">+</button>' +
                  '</div>' +
                  '</li>'
                );
              })
              .join('') +
            '</ul>') +
        '</div>';
    } else {
      detailHtml =
        '<div class="card map-side-panel">' +
        '<div class="card-head"><h2>保管場所一覧 (' +
        locations.length +
        ')</h2></div>' +
        '<p class="helper-note">ピンをタップすると中身を確認できます。ピンをドラッグすると位置を移動できます（位置は相対%で保存されるため、スマホとPCでズレません）。</p>' +
        (locations.length === 0
          ? '<div class="empty-inline">「＋ピン追加」から保管場所を配置してください。</div>'
          : '<ul class="loc-list">' +
            locations
              .map(function (loc) {
                const info = Bousai.map.getPinAlertLevel(loc.location_id, activeItems);
                return (
                  '<li><button type="button" class="loc-list-btn" data-select-loc="' +
                  esc(loc.location_id) +
                  '">' +
                  '<span class="loc-dot dot-' +
                  info.level +
                  '"></span>' +
                  '<span class="loc-list-name">' +
                  esc(loc.name) +
                  '</span>' +
                  '<span class="loc-list-count">' +
                  info.count +
                  '件</span>' +
                  '</button></li>'
                );
              })
              .join('') +
            '</ul>') +
        '</div>';
    }

    return (
      '<section class="page">' +
      '<div class="page-header">' +
      '<div><h1>間取り図・保管マップ</h1><p class="page-sub">どこに何があるかをピンで可視化（相対％座標保存）</p></div>' +
      '<button type="button" class="btn ' +
      (state.map.isAddPinMode ? 'btn-danger-outline' : 'btn-primary') +
      '" id="btnToggleAddPin">' +
      icon(state.map.isAddPinMode ? 'close' : 'pin') +
      '<span>' +
      (state.map.isAddPinMode ? 'キャンセル' : 'ピン追加') +
      '</span></button>' +
      '</div>' +
      '<div class="card map-toolbar">' +
      '<div class="seg-group">' +
      '<button type="button" class="seg-btn' +
      (s.floorplan_mode === 'blocks' ? ' is-active' : '') +
      '" data-map-mode="blocks">簡易間取り</button>' +
      '<button type="button" class="seg-btn' +
      (s.floorplan_mode === 'image' ? ' is-active' : '') +
      '" data-map-mode="image">画像間取り図</button>' +
      '</div>' +
      '<div class="toolbar-actions">' +
      (s.floorplan_mode === 'blocks'
        ? '<button type="button" class="btn btn-sm ' +
          (state.map.isBlockEdit ? 'btn-primary' : 'btn-outline') +
          '" id="btnToggleBlockEdit">' +
          icon('edit', 'icon-xs') +
          (state.map.isBlockEdit ? '編集中' : '部屋を編集') +
          '</button>'
        : '') +
      '<label class="btn btn-sm btn-outline">' +
      icon('upload', 'icon-xs') +
      (isImageMode ? '画像を差替' : '間取り図を取込') +
      '<input type="file" id="floorplanUpload" accept="image/png,image/jpeg,image/webp" hidden>' +
      '</label>' +
      '</div>' +
      '</div>' +
      '<div class="map-layout">' +
      '<div class="card map-canvas-card">' +
      (s.floorplan_mode === 'image' && !state.map.floorplanDataUrl
        ? '<div class="empty-state"><p>間取り図画像がまだ登録されていません。</p>' +
          '<label class="btn btn-primary">' +
          icon('upload') +
          ' PNG / JPG / WebP を選択' +
          '<input type="file" id="floorplanUploadEmpty" accept="image/png,image/jpeg,image/webp" hidden>' +
          '</label></div>'
        : Bousai.map.renderStageHtml({
            settings: s,
            locations: locations,
            items: activeItems,
            floorplanDataUrl: state.map.floorplanDataUrl,
            selectedLocId: state.map.selectedLocId,
            highlightLocId: state.map.highlightLocId,
            isBlockEdit: state.map.isBlockEdit,
            isAddPinMode: state.map.isAddPinMode,
            selectedBlockId: state.map.selectedBlockId,
          })) +
      '<div class="map-legend">' +
      '<span><i class="loc-dot dot-expired"></i>期限切れ/在庫0</span>' +
      '<span><i class="loc-dot dot-soon"></i>1か月以内/要補充</span>' +
      '<span><i class="loc-dot dot-warn"></i>3か月以内</span>' +
      '<span><i class="loc-dot dot-ok"></i>余裕あり</span>' +
      '<span><i class="loc-dot dot-empty"></i>空</span>' +
      '</div>' +
      '</div>' +
      detailHtml +
      '</div>' +
      '</section>'
    );
  }

  function bindMapEvents(root) {
    const stageEl = root.querySelector('#mapStage');
    if (stageEl) {
      Bousai.map.bindInteractions(stageEl, {
        isAddPinMode: state.map.isAddPinMode,
        isBlockEdit: state.map.isBlockEdit,
        onSelectPin: function (locId) {
          state.map.selectedLocId = locId;
          renderView();
        },
        onMovePin: async function (locId, xPct, yPct) {
          const loc = getLocationById(locId);
          if (!loc || state.isBusy) return;
          setBusy(true, 'ピンの位置を保存中...');
          try {
            const res = await Bousai.api.saveLocation(
              Object.assign({}, loc, { x_pct: xPct, y_pct: yPct }),
              state.actor,
              state.dataset
            );
            applyDataset(res.dataset);
            state.map.selectedLocId = locId;
            showToast('ピンの位置を更新しました', 'ok');
          } catch (err) {
            showToast('位置保存エラー: ' + err.message, 'error');
          } finally {
            setBusy(false);
            render();
          }
        },
        onAddPinAt: function (xPct, yPct) {
          state.map.isAddPinMode = false;
          openLocationModal(null, { x_pct: xPct, y_pct: yPct });
        },
        onSelectBlock: function (blockId) {
          if (state.map.selectedBlockId !== blockId) {
            state.map.selectedBlockId = blockId;
            renderView();
          }
        },
        onUpdateBlockRect: async function (blockId, rect) {
          const blocks = (state.dataset.settings.floorplan_blocks || []).map(function (b) {
            return b.id === blockId ? Object.assign({}, b, rect) : b;
          });
          await saveSettingsSilently({ floorplan_blocks: blocks }, '部屋の配置を更新しました');
        },
      });
    }

    const addPinBtn = root.querySelector('#btnToggleAddPin');
    if (addPinBtn) {
      addPinBtn.addEventListener('click', function () {
        state.map.isAddPinMode = !state.map.isAddPinMode;
        if (state.map.isAddPinMode) state.map.isBlockEdit = false;
        renderView();
      });
    }

    root.querySelectorAll('[data-map-mode]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const mode = btn.getAttribute('data-map-mode');
        if (mode === state.dataset.settings.floorplan_mode) return;
        state.map.isBlockEdit = false;
        await saveSettingsSilently({ floorplan_mode: mode }, mode === 'image' ? '画像間取り図モードに切替' : '簡易間取りモードに切替');
      });
    });

    const toggleBlockBtn = root.querySelector('#btnToggleBlockEdit');
    if (toggleBlockBtn) {
      toggleBlockBtn.addEventListener('click', function () {
        state.map.isBlockEdit = !state.map.isBlockEdit;
        state.map.isAddPinMode = false;
        renderView();
      });
    }

    const finishBlockBtn = root.querySelector('#btnFinishBlockEdit');
    if (finishBlockBtn) {
      finishBlockBtn.addEventListener('click', function () {
        state.map.isBlockEdit = false;
        renderView();
      });
    }

    const addBlockBtn = root.querySelector('#btnAddBlock');
    if (addBlockBtn) {
      addBlockBtn.addEventListener('click', async function () {
        const blocks = (state.dataset.settings.floorplan_blocks || []).slice();
        const newId = Bousai.genId('rm');
        blocks.push({ id: newId, name: '新しい部屋', x: 10, y: 10, w: 28, h: 24, color: '#e8f2f1' });
        state.map.selectedBlockId = newId;
        await saveSettingsSilently({ floorplan_blocks: blocks }, '部屋ブロックを追加しました');
      });
    }

    const blockForm = root.querySelector('#blockEditForm');
    if (blockForm) {
      blockForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        const name = blockForm.name.value.trim() || '部屋';
        const blocks = (state.dataset.settings.floorplan_blocks || []).map(function (b) {
          return b.id === state.map.selectedBlockId ? Object.assign({}, b, { name: name }) : b;
        });
        await saveSettingsSilently({ floorplan_blocks: blocks }, '部屋名を保存しました');
      });
    }

    root.querySelectorAll('[data-block-color]').forEach(function (sw) {
      sw.addEventListener('click', async function () {
        const color = sw.getAttribute('data-block-color');
        const blocks = (state.dataset.settings.floorplan_blocks || []).map(function (b) {
          return b.id === state.map.selectedBlockId ? Object.assign({}, b, { color: color }) : b;
        });
        await saveSettingsSilently({ floorplan_blocks: blocks });
      });
    });

    const delBlockBtn = root.querySelector('#btnDelBlock');
    if (delBlockBtn) {
      delBlockBtn.addEventListener('click', async function () {
        const blocks = (state.dataset.settings.floorplan_blocks || []).filter(function (b) {
          return b.id !== state.map.selectedBlockId;
        });
        state.map.selectedBlockId = '';
        await saveSettingsSilently({ floorplan_blocks: blocks }, '部屋ブロックを削除しました');
      });
    }

    const bindFloorplanInput = function (id) {
      const inp = root.querySelector(id);
      if (!inp) return;
      inp.addEventListener('change', async function () {
        const file = inp.files && inp.files[0];
        if (!file) return;
        setBusy(true, '間取り図画像を圧縮・アップロード中...');
        try {
          const compressed = await Bousai.compressImageFile(file, 1600, 0.82);
          const res = await Bousai.api.uploadImage(compressed, 'floorplan', '', state.actor, state.dataset);
          state.map.floorplanDataUrl = res.dataUrl;
          applyDataset(res.dataset);
          showToast(
            Bousai.api.isCloud()
              ? '間取り図をGoogle Driveに保存しました'
              : '間取り図をローカルキャッシュに保存しました',
            'ok'
          );
        } catch (err) {
          showToast('画像保存エラー: ' + err.message, 'error');
        } finally {
          setBusy(false);
          render();
        }
      });
    };
    bindFloorplanInput('#floorplanUpload');
    bindFloorplanInput('#floorplanUploadEmpty');

    const locPhotoInput = root.querySelector('#locPhotoInput');
    if (locPhotoInput && state.map.selectedLocId) {
      locPhotoInput.addEventListener('change', async function () {
        const file = locPhotoInput.files && locPhotoInput.files[0];
        if (!file) return;
        const locId = state.map.selectedLocId;
        setBusy(true, '収納写真を圧縮・保存中...');
        try {
          const compressed = await Bousai.compressImageFile(file, 1000, 0.78);
          const res = await Bousai.api.uploadImage(compressed, 'location', locId, state.actor, state.dataset);
          const loc = res.dataset.locations.find(function (l) {
            return l.location_id === locId;
          });
          if (loc) {
            const key = locId + '|' + (loc.photo_file_id || loc.photo_url);
            state.map.locPhotoUrls[key] = res.dataUrl;
          }
          applyDataset(res.dataset);
          showToast('収納写真を保存しました', 'ok');
        } catch (err) {
          showToast('写真保存エラー: ' + err.message, 'error');
        } finally {
          setBusy(false);
          render();
        }
      });
    }

    root.querySelectorAll('[data-select-loc]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.map.selectedLocId = btn.getAttribute('data-select-loc');
        renderView();
      });
    });

    const closeLoc = root.querySelector('#btnCloseLoc');
    if (closeLoc) {
      closeLoc.addEventListener('click', function () {
        state.map.selectedLocId = '';
        renderView();
      });
    }

    const editLoc = root.querySelector('#btnEditLoc');
    if (editLoc) {
      editLoc.addEventListener('click', function () {
        openLocationModal(state.map.selectedLocId);
      });
    }

    const addItemHere = root.querySelector('#btnAddItemHere');
    if (addItemHere) {
      addItemHere.addEventListener('click', function () {
        openItemModal(null, state.map.selectedLocId);
      });
    }

    bindItemActionButtons(root);
  }

  /* ---------- 4. 買い足しリスト ---------- */

  function buildShoppingHtml() {
    const list = getShoppingItems();
    return (
      '<section class="page">' +
      '<div class="page-header">' +
      '<div><h1>買い足しリスト</h1><p class="page-sub">数量がしきい値以下、または期限切れのアイテムを自動抽出（' +
      list.length +
      '件）</p></div>' +
      '<button type="button" class="btn btn-outline btn-sm" id="btnPrintShopping">' +
      icon('print', 'icon-xs') +
      '印刷</button>' +
      '</div>' +
      '<div class="card filter-card">' +
      '<label class="toggle-inline"><input type="checkbox" id="chkIncludeSoon"' +
      (state.includeSoonInShopping ? ' checked' : '') +
      '> 期限「1か月以内」のアイテムも含める</label>' +
      '</div>' +
      (list.length === 0
        ? '<div class="card empty-state">' +
          '<div class="empty-ok-icon">' +
          icon('check') +
          '</div>' +
          '<p>素晴らしい！現在、買い足しが必要なアイテムはありません。</p></div>'
        : '<div class="shopping-list">' +
          list
            .map(function (it) {
              const reasons = Bousai.getRestockReasons(it);
              const loc = getLocationById(it.location_id);
              const needDiff = Math.max(0, (Number(it.threshold) || 0) - (Number(it.quantity) || 0));
              return (
                '<article class="card shopping-card">' +
                '<div class="shopping-main">' +
                '<div class="item-chips">' +
                reasons
                  .map(function (r) {
                    return '<span class="chip chip-' + r.type + '">' + esc(r.label) + '</span>';
                  })
                  .join('') +
                '<span class="chip chip-plain">' +
                esc(it.category) +
                '</span>' +
                '</div>' +
                '<h3>' +
                esc(it.name) +
                '</h3>' +
                '<div class="shopping-meta">' +
                '現在 <strong>' +
                it.quantity +
                esc(it.unit) +
                '</strong> ／ しきい値 ' +
                it.threshold +
                esc(it.unit) +
                (needDiff > 0 ? '（目安不足 ' + needDiff + esc(it.unit) + '）' : '') +
                '</div>' +
                '<div class="shopping-sub">' +
                '期限: ' +
                (it.expiry_date ? esc(it.expiry_date) : 'なし') +
                ' ・ 場所: ' +
                (loc ? esc(loc.name) : '未設定') +
                '</div>' +
                '</div>' +
                '<div class="shopping-actions">' +
                '<button type="button" class="btn btn-primary btn-sm" data-restock-id="' +
                esc(it.id) +
                '">' +
                icon('check', 'icon-xs') +
                '補充済み</button>' +
                '<button type="button" class="btn btn-ghost btn-xs" data-edit-id="' +
                esc(it.id) +
                '">編集</button>' +
                '</div>' +
                '</article>'
              );
            })
            .join('') +
          '</div>') +
      '</section>'
    );
  }

  function bindShoppingEvents(root) {
    const chk = root.querySelector('#chkIncludeSoon');
    if (chk) {
      chk.addEventListener('change', function () {
        state.includeSoonInShopping = chk.checked;
        renderNavBadges();
        renderView();
      });
    }
    const prt = root.querySelector('#btnPrintShopping');
    if (prt) {
      prt.addEventListener('click', function () {
        window.print();
      });
    }
    root.querySelectorAll('[data-restock-id]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openRestockModal(btn.getAttribute('data-restock-id'));
      });
    });
    root.querySelectorAll('[data-edit-id]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openItemModal(btn.getAttribute('data-edit-id'));
      });
    });
  }

  /* ---------- 5. 設定・バックアップ・印刷・履歴 ---------- */

  function buildSettingsHtml() {
    const s = state.dataset.settings;
    const isCloud = Bousai.api.isCloud();
    const apiUrl = Bousai.api.getApiUrl();
    const hasLocalPass = Boolean(Bousai.api.getPasscode());
    const logs = (state.dataset.logs || []).slice(0, 60);

    return (
      '<section class="page">' +
      '<div class="page-header">' +
      '<div><h1>設定・共有・バックアップ</h1><p class="page-sub">クラウド連携・家族人数目標・JSON入出力・印刷用一覧</p></div>' +
      '</div>' +
      // クラウド連携
      '<div class="card" id="sec-cloud">' +
      '<div class="card-head"><h2>Googleスプレッドシート連携（GAS）</h2>' +
      '<span class="status-pill ' +
      (isCloud ? 'is-cloud' : 'is-mock') +
      '">' +
      (isCloud ? '接続中' : 'モックモード') +
      '</span></div>' +
      '<p class="helper-note">同梱の <code>gas/Code.gs</code> をスプレッドシートに貼り付け、<code>setupSpreadsheet()</code> を実行後、ウェブアプリとしてデプロイした URL を貼り付けてください。</p>' +
      '<form id="cloudForm" class="form-stack">' +
      '<label class="field"><span>GAS ウェブアプリ URL</span>' +
      '<input type="url" id="gasUrlInput" placeholder="https://script.google.com/macros/s/.../exec" value="' +
      esc(apiUrl) +
      '"></label>' +
      '<label class="field"><span>家族パスコード（設定している場合のみ）</span>' +
      '<input type="password" id="gasPassInput" placeholder="未設定なら空欄" value="' +
      esc(Bousai.api.getPasscode()) +
      '"></label>' +
      '<div class="btn-row">' +
      '<button type="submit" class="btn btn-primary">接続テストしてクラウド同期</button>' +
      (isCloud
        ? '<button type="button" class="btn btn-outline" id="btnSwitchMock">モックモードに戻す</button>'
        : '') +
      '</div>' +
      '</form>' +
      (isCloud
        ? '<div class="share-box">' +
          '<div><strong>家族共有リンク</strong><p class="muted-small">このリンクを家族に送ると、URL入力不要で同じスプレッドシートに接続できます（パスコードはURLに含みません）。</p></div>' +
          '<button type="button" class="btn btn-sm btn-outline" id="btnCopyShareLink">' +
          icon('share', 'icon-xs') +
          'リンクをコピー</button>' +
          '</div>' +
          '<form id="serverPassForm" class="inline-form-row">' +
          '<input type="password" id="newServerPass" placeholder="新しいパスコード（空欄で解除）">' +
          '<button type="submit" class="btn btn-sm btn-outline">サーバー側のパスコード変更</button>' +
          '</form>' +
          (hasLocalPass ? '<p class="muted-small">現在の端末にパスコードが保存されています。</p>' : '')
        : '') +
      '</div>' +
      // 家族構成・目標設定
      '<div class="card" id="sec-family">' +
      '<div class="card-head"><h2>家族構成・備蓄目標・メンバー</h2></div>' +
      '<form id="familyForm" class="form-grid">' +
      '<label class="field full"><span>アプリ表示タイトル</span>' +
      '<input type="text" name="app_title" value="' +
      esc(s.app_title) +
      '" required></label>' +
      '<label class="field"><span>大人の人数</span>' +
      '<input type="number" name="household_adults" min="0" max="20" value="' +
      s.household_adults +
      '"></label>' +
      '<label class="field"><span>子ども・高齢者の人数</span>' +
      '<input type="number" name="household_children" min="0" max="20" value="' +
      s.household_children +
      '"></label>' +
      '<label class="field"><span>目標備蓄日数</span>' +
      '<input type="number" name="target_days" min="1" max="60" value="' +
      s.target_days +
      '"></label>' +
      '<label class="field"><span>飲料水（L / 人・日）</span>' +
      '<input type="number" name="water_per_person_day" min="1" max="10" step="0.5" value="' +
      s.water_per_person_day +
      '"></label>' +
      '<label class="field"><span>非常食（食 / 人・日）</span>' +
      '<input type="number" name="meals_per_person_day" min="1" max="6" value="' +
      s.meals_per_person_day +
      '"></label>' +
      '<label class="field"><span>簡易トイレ（回 / 人・日）</span>' +
      '<input type="number" name="toilets_per_person_day" min="1" max="15" value="' +
      s.toilets_per_person_day +
      '"></label>' +
      '<label class="field full"><span>利用者切替メンバー（カンマ区切り）</span>' +
      '<input type="text" name="members" value="' +
      esc((s.members || []).join(', ')) +
      '" placeholder="例: パパ, ママ, 長男, 長女"></label>' +
      '<div class="full"><button type="submit" class="btn btn-primary">設定を保存</button></div>' +
      '</form>' +
      '</div>' +
      // バックアップ＆印刷
      '<div class="card" id="sec-backup">' +
      '<div class="card-head"><h2>バックアップ・印刷・PDF保存</h2></div>' +
      '<div class="btn-row">' +
      '<button type="button" class="btn btn-outline" id="btnExportJson">' +
      icon('download', 'icon-xs') +
      'JSONエクスポート</button>' +
      '<label class="btn btn-outline">' +
      icon('upload', 'icon-xs') +
      'JSONインポート' +
      '<input type="file" id="importJsonInput" accept="application/json,.json" hidden>' +
      '</label>' +
      '<button type="button" class="btn btn-primary" id="btnOpenPrintView">' +
      icon('print', 'icon-xs') +
      '印刷 / PDF保存用ビュー</button>' +
      '</div>' +
      (!isCloud
        ? '<div class="divider"></div><div class="btn-row-between"><span class="muted-small">モックのサンプルデータを初期状態に戻します。</span>' +
          '<button type="button" class="btn btn-danger-outline btn-sm" id="btnResetMock">サンプルデータを初期化</button></div>'
        : '') +
      '</div>' +
      // 更新履歴
      '<div class="card" id="sec-logs">' +
      '<div class="card-head"><h2>更新履歴（logs）</h2><span class="muted-small">最新' +
      logs.length +
      '件</span></div>' +
      (logs.length === 0
        ? '<div class="empty-inline">まだ履歴がありません。</div>'
        : '<div class="table-wrap"><table class="data-table"><thead><tr><th>日時</th><th>更新者</th><th>品名/対象</th><th>操作</th><th>詳細</th></tr></thead><tbody>' +
          logs
            .map(function (lg) {
              return (
                '<tr><td class="nowrap">' +
                esc(Bousai.formatShortDateTime(lg.timestamp)) +
                '</td><td class="nowrap">' +
                esc(lg.actor) +
                '</td><td>' +
                esc(lg.item_name) +
                '</td><td class="nowrap">' +
                esc(lg.action) +
                '</td><td>' +
                esc(lg.detail || '') +
                '</td></tr>'
              );
            })
            .join('') +
          '</tbody></table></div>') +
      '</div>' +
      '</section>'
    );
  }

  function bindSettingsEvents(root) {
    const cloudForm = root.querySelector('#cloudForm');
    if (cloudForm) {
      cloudForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        const url = root.querySelector('#gasUrlInput').value.trim();
        const pass = root.querySelector('#gasPassInput').value;
        setBusy(true, 'GASウェブアプリに接続テスト中...');
        try {
          await Bousai.api.testConnection(url, pass);
          Bousai.api.setApiUrl(url);
          Bousai.api.setPasscode(pass);
          const ds = await Bousai.api.sync();
          state.map.floorplanDataUrl = '';
          state.map.locPhotoUrls = {};
          applyDataset(ds);
          showToast('Googleスプレッドシートに接続・同期しました！', 'ok');
        } catch (err) {
          showToast('接続失敗: ' + err.message, 'error');
        } finally {
          setBusy(false);
          render();
        }
      });
    }

    const mockBtn = root.querySelector('#btnSwitchMock');
    if (mockBtn) {
      mockBtn.addEventListener('click', async function () {
        if (!confirm('モックモードに切り替えますか？（スプレッドシート上のデータは消えません）')) return;
        Bousai.api.setApiUrl('');
        state.map.floorplanDataUrl = '';
        state.map.locPhotoUrls = {};
        const ds = await Bousai.api.loadCached();
        applyDataset(ds);
        showToast('モックモードに切り替えました', 'ok');
        render();
      });
    }

    const shareBtn = root.querySelector('#btnCopyShareLink');
    if (shareBtn) {
      shareBtn.addEventListener('click', async function () {
        const base = window.location.origin + window.location.pathname;
        const shareUrl = base + '?api=' + encodeURIComponent(Bousai.api.getApiUrl());
        try {
          await navigator.clipboard.writeText(shareUrl);
          showToast('家族共有リンクをコピーしました', 'ok');
        } catch (_) {
          openModal(
            '家族共有リンク',
            '<p class="helper-note">以下のURLをコピーして家族に送ってください。</p>' +
              '<textarea class="share-textarea" readonly>' +
              esc(shareUrl) +
              '</textarea>'
          );
        }
      });
    }

    const serverPassForm = root.querySelector('#serverPassForm');
    if (serverPassForm) {
      serverPassForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        const newPass = root.querySelector('#newServerPass').value.trim();
        setBusy(true, 'パスコードを更新中...');
        try {
          const ds = await Bousai.api.saveSettings({ new_passcode: newPass }, state.actor, state.dataset);
          Bousai.api.setPasscode(newPass);
          applyDataset(ds);
          showToast(newPass ? 'パスコードを変更しました' : 'パスコードを解除しました', 'ok');
        } catch (err) {
          showToast('変更失敗: ' + err.message, 'error');
        } finally {
          setBusy(false);
          render();
        }
      });
    }

    const famForm = root.querySelector('#familyForm');
    if (famForm) {
      famForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        const members = famForm.members.value
          .split(/[,、]/)
          .map(function (s) { return s.trim(); })
          .filter(Boolean);
        const partial = {
          app_title: famForm.app_title.value.trim() || 'わが家の防災備蓄',
          household_adults: Number(famForm.household_adults.value) || 0,
          household_children: Number(famForm.household_children.value) || 0,
          target_days: Math.max(1, Number(famForm.target_days.value) || 7),
          water_per_person_day: Math.max(1, Number(famForm.water_per_person_day.value) || 3),
          meals_per_person_day: Math.max(1, Number(famForm.meals_per_person_day.value) || 3),
          toilets_per_person_day: Math.max(1, Number(famForm.toilets_per_person_day.value) || 5),
          members: members.length > 0 ? members : ['パパ', 'ママ'],
        };
        await saveSettingsSilently(partial, '家族・目標設定を保存しました');
      });
    }

    const expBtn = root.querySelector('#btnExportJson');
    if (expBtn) {
      expBtn.addEventListener('click', function () {
        const payload = {
          exported_at: Bousai.nowStr(),
          app: 'bousai-stock',
          version: 1,
          items: state.dataset.items,
          locations: state.dataset.locations,
          settings: Object.assign({}, state.dataset.settings),
        };
        delete payload.settings.passcode;
        delete payload.settings.passcode_enabled;
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'bousai_backup_' + Bousai.todayStr() + '.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(a.href);
        showToast('JSONバックアップを保存しました', 'ok');
      });
    }

    const impInput = root.querySelector('#importJsonInput');
    if (impInput) {
      impInput.addEventListener('change', function () {
        const file = impInput.files && impInput.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = function () {
          try {
            const data = JSON.parse(String(reader.result));
            if (!Array.isArray(data.items) && !Array.isArray(data.locations)) {
              throw new Error('有効なバックアップJSONではありません');
            }
            openImportConfirmModal(data);
          } catch (err) {
            showToast('読み込み失敗: ' + err.message, 'error');
          }
        };
        reader.readAsText(file);
        impInput.value = '';
      });
    }

    const prtBtn = root.querySelector('#btnOpenPrintView');
    if (prtBtn) {
      prtBtn.addEventListener('click', openPrintModal);
    }

    const resetBtn = root.querySelector('#btnResetMock');
    if (resetBtn) {
      resetBtn.addEventListener('click', async function () {
        if (!confirm('モックデータを初期サンプル状態に戻しますか？')) return;
        setBusy(true, 'サンプルデータを初期化中...');
        try {
          const fresh = await Bousai.api.resetMockData();
          state.map.floorplanDataUrl = '';
          state.map.locPhotoUrls = {};
          state.map.selectedLocId = '';
          applyDataset(fresh);
          showToast('サンプルデータを初期化しました', 'ok');
        } finally {
          setBusy(false);
          render();
        }
      });
    }
  }

  /* ==================== CRUD Actions ==================== */

  async function saveSettingsSilently(partial, successMsg) {
    if (state.isBusy) return;
    setBusy(true, '設定を保存中...');
    try {
      const ds = await Bousai.api.saveSettings(partial, state.actor, state.dataset);
      applyDataset(ds);
      if (successMsg) showToast(successMsg, 'ok');
    } catch (err) {
      showToast('設定保存エラー: ' + err.message, 'error');
    } finally {
      setBusy(false);
      render();
    }
  }

  async function handleAdjustQty(id, delta) {
    setBusy(true, '在庫数を更新中...');
    try {
      const ds = await Bousai.api.adjustQuantity(id, delta, state.actor, state.dataset);
      applyDataset(ds);
      showToast(delta > 0 ? '在庫を +1 しました' : '在庫を -1 しました', 'ok');
    } catch (err) {
      showToast('更新エラー: ' + err.message, 'error');
    } finally {
      setBusy(false);
      render();
    }
  }

  async function handleDeleteItem(id, restore) {
    setBusy(true, restore ? 'アイテムを復元中...' : 'アイテムを削除中...');
    try {
      const ds = await Bousai.api.deleteItem(id, restore, state.actor, state.dataset);
      applyDataset(ds);
      closeModal();
      showToast(restore ? 'アイテムを復元しました' : 'アイテムを削除しました（論理削除）', 'ok');
    } catch (err) {
      showToast('操作エラー: ' + err.message, 'error');
    } finally {
      setBusy(false);
      render();
    }
  }

  /* ==================== Modal Forms ==================== */

  function openItemModal(itemId, presetLocationId) {
    const existing = itemId
      ? (state.dataset.items || []).find(function (x) { return x.id === itemId; })
      : null;
    const it = existing || {
      id: '',
      name: '',
      category: Bousai.CATEGORIES[0].id,
      quantity: 1,
      unit: '個',
      threshold: 1,
      expiry_date: '',
      location_id: presetLocationId || '',
      storage_detail: '',
      carry_type: Bousai.CARRY_TYPES[0],
      memo: '',
    };

    const locs = state.dataset.locations || [];
    const html =
      '<form id="itemModalForm" class="form-grid">' +
      '<label class="field full"><span>品名 *</span>' +
      '<input type="text" name="name" value="' + esc(it.name) + '" placeholder="例: 保存水 2L（6本入りケース）" required></label>' +
      '<label class="field"><span>カテゴリ</span>' +
      '<select name="category">' +
      Bousai.CATEGORIES.map(function (c) {
        return '<option value="' + esc(c.id) + '"' + (it.category === c.id ? ' selected' : '') + '>' + esc(c.label) + '</option>';
      }).join('') +
      '</select></label>' +
      '<label class="field"><span>持ち出し区分</span>' +
      '<select name="carry_type">' +
      Bousai.CARRY_TYPES.map(function (t) {
        return '<option value="' + esc(t) + '"' + (it.carry_type === t ? ' selected' : '') + '>' + esc(t) + '</option>';
      }).join('') +
      '</select></label>' +
      '<label class="field"><span>数量</span>' +
      '<input type="number" name="quantity" min="0" step="1" value="' + Number(it.quantity) + '" required></label>' +
      '<label class="field"><span>単位</span>' +
      '<input type="text" name="unit" list="unitList" value="' + esc(it.unit) + '" placeholder="個 / 本 / 食 等" required>' +
      '<datalist id="unitList">' +
      Bousai.COMMON_UNITS.map(function (u) { return '<option value="' + esc(u) + '">'; }).join('') +
      '</datalist></label>' +
      '<label class="field"><span>しきい値（これ以下で要補充）</span>' +
      '<input type="number" name="threshold" min="0" step="1" value="' + Number(it.threshold) + '"></label>' +
      '<label class="field"><span>使用期限（任意）</span>' +
      '<input type="date" name="expiry_date" value="' + esc(it.expiry_date) + '"></label>' +
      '<label class="field"><span>保管場所（マップのピン）</span>' +
      '<select name="location_id">' +
      '<option value="">未設定</option>' +
      locs.map(function (l) {
        return '<option value="' + esc(l.location_id) + '"' + (it.location_id === l.location_id ? ' selected' : '') + '>' + esc(l.name) + '</option>';
      }).join('') +
      '</select></label>' +
      '<label class="field"><span>収納詳細メモ</span>' +
      '<input type="text" name="storage_detail" value="' + esc(it.storage_detail) + '" placeholder="例: 棚の上段・左のカゴ"></label>' +
      '<label class="field full"><span>メモ</span>' +
      '<textarea name="memo" rows="2" placeholder="カロリー・用途・点検メモなど">' + esc(it.memo) + '</textarea></label>' +
      '<div class="full modal-footer-actions">' +
      (existing
        ? '<button type="button" class="btn btn-danger-outline" id="btnDelItem">' +
          icon('trash', 'icon-xs') +
          '削除</button>'
        : '<span></span>') +
      '<div class="btn-row">' +
      '<button type="button" class="btn btn-outline" data-close-cancel="1">キャンセル</button>' +
      '<button type="submit" class="btn btn-primary">保存する</button>' +
      '</div></div></form>';

    openModal(existing ? 'アイテムを編集' : 'アイテムを新規登録', html, { wide: true });

    const form = document.getElementById('itemModalForm');
    form.querySelector('[data-close-cancel]').addEventListener('click', closeModal);
    const delBtn = form.querySelector('#btnDelItem');
    if (delBtn) {
      delBtn.addEventListener('click', async function () {
        if (!confirm('「' + existing.name + '」を削除しますか？（あとから復元できます）')) return;
        await handleDeleteItem(existing.id, false);
      });
    }

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (state.isBusy) return;
      const payload = {
        id: existing ? existing.id : '',
        name: form.name.value.trim(),
        category: form.category.value,
        carry_type: form.carry_type.value,
        quantity: Number(form.quantity.value) || 0,
        unit: form.unit.value.trim() || '個',
        threshold: Number(form.threshold.value) || 0,
        expiry_date: form.expiry_date.value || '',
        location_id: form.location_id.value || '',
        storage_detail: form.storage_detail.value.trim(),
        memo: form.memo.value.trim(),
      };
      setBusy(true, 'アイテムを保存中...');
      try {
        const ds = await Bousai.api.saveItem(payload, state.actor, state.dataset);
        applyDataset(ds);
        closeModal();
        showToast(existing ? 'アイテムを更新しました' : 'アイテムを登録しました', 'ok');
      } catch (err) {
        showToast('保存エラー: ' + err.message, 'error');
      } finally {
        setBusy(false);
        render();
      }
    });
  }

  function openRestockModal(itemId) {
    const it = (state.dataset.items || []).find(function (x) { return x.id === itemId; });
    if (!it) return;
    const suggestAdd = Math.max(1, (Number(it.threshold) || 0) + 1 - (Number(it.quantity) || 0));
    const html =
      '<form id="restockForm" class="form-stack">' +
      '<p><strong>' + esc(it.name) + '</strong></p>' +
      '<p class="muted-small">現在の数量: ' + it.quantity + esc(it.unit) + '（しきい値 ' + it.threshold + esc(it.unit) + '） / 現在の期限: ' + (it.expiry_date || 'なし') + '</p>' +
      '<label class="field"><span>新しい合計数量（' + esc(it.unit) + '）</span>' +
      '<input type="number" name="quantity" min="0" value="' + ((Number(it.quantity) || 0) + suggestAdd) + '" required></label>' +
      '<label class="field"><span>新しい使用期限（入れ替えた場合）</span>' +
      '<input type="date" name="expiry_date" value="' + esc(it.expiry_date) + '"></label>' +
      '<div class="btn-row modal-end">' +
      '<button type="button" class="btn btn-outline" id="btnCancelRestock">キャンセル</button>' +
      '<button type="submit" class="btn btn-primary">' + icon('check', 'icon-xs') + '補充を記録</button>' +
      '</div></form>';
    openModal('補充済みとして更新', html);
    document.getElementById('btnCancelRestock').addEventListener('click', closeModal);
    const form = document.getElementById('restockForm');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (state.isBusy) return;
      const updated = Object.assign({}, it, {
        quantity: Number(form.quantity.value) || 0,
        expiry_date: form.expiry_date.value || '',
        last_checked: Bousai.todayStr(),
      });
      setBusy(true, '補充を記録中...');
      try {
        const ds = await Bousai.api.saveItem(updated, state.actor, state.dataset);
        applyDataset(ds);
        closeModal();
        showToast('「' + it.name + '」を補充更新しました', 'ok');
      } catch (err) {
        showToast('更新エラー: ' + err.message, 'error');
      } finally {
        setBusy(false);
        render();
      }
    });
  }

  function openLocationModal(locId, coords) {
    const existing = locId ? getLocationById(locId) : null;
    const loc = existing || {
      location_id: '',
      name: '',
      x_pct: (coords && coords.x_pct) || 50,
      y_pct: (coords && coords.y_pct) || 50,
      detail_memo: '',
    };
    const html =
      '<form id="locModalForm" class="form-stack">' +
      '<label class="field"><span>保管場所名 *</span>' +
      '<input type="text" name="name" value="' + esc(loc.name) + '" placeholder="例: キッチン床下収納、玄関クローゼット" required></label>' +
      '<label class="field"><span>詳細メモ</span>' +
      '<textarea name="detail_memo" rows="3" placeholder="例: 奥に水ケース、手前に缶詰など">' + esc(loc.detail_memo) + '</textarea></label>' +
      '<p class="muted-small">配置座標: X ' + loc.x_pct + '% / Y ' + loc.y_pct + '%</p>' +
      '<div class="modal-footer-actions">' +
      (existing
        ? '<button type="button" class="btn btn-danger-outline" id="btnDelLoc">' + icon('trash', 'icon-xs') + 'ピン削除</button>'
        : '<span></span>') +
      '<div class="btn-row">' +
      '<button type="button" class="btn btn-outline" id="btnCancelLoc">キャンセル</button>' +
      '<button type="submit" class="btn btn-primary">保存</button>' +
      '</div></div></form>';
    openModal(existing ? '保管場所ピンを編集' : '保管場所ピンを追加', html);
    document.getElementById('btnCancelLoc').addEventListener('click', closeModal);
    const delBtn = document.getElementById('btnDelLoc');
    if (delBtn) {
      delBtn.addEventListener('click', async function () {
        if (!confirm('ピン「' + existing.name + '」を削除しますか？（アイテム自体は消えません）')) return;
        setBusy(true, 'ピンを削除中...');
        try {
          const ds = await Bousai.api.deleteLocation(existing.location_id, state.actor, state.dataset);
          state.map.selectedLocId = '';
          applyDataset(ds);
          closeModal();
          showToast('保管場所ピンを削除しました', 'ok');
        } catch (err) {
          showToast('削除エラー: ' + err.message, 'error');
        } finally {
          setBusy(false);
          render();
        }
      });
    }
    const form = document.getElementById('locModalForm');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (state.isBusy) return;
      setBusy(true, '保管場所を保存中...');
      try {
        const res = await Bousai.api.saveLocation(
          Object.assign({}, loc, {
            name: form.name.value.trim(),
            detail_memo: form.detail_memo.value.trim(),
          }),
          state.actor,
          state.dataset
        );
        applyDataset(res.dataset);
        state.map.selectedLocId = res.location_id;
        closeModal();
        showToast(existing ? '保管場所を更新しました' : '保管場所ピンを追加しました', 'ok');
      } catch (err) {
        showToast('保存エラー: ' + err.message, 'error');
      } finally {
        setBusy(false);
        render();
      }
    });
  }

  function openImportConfirmModal(data) {
    const itemCount = Array.isArray(data.items) ? data.items.length : 0;
    const locCount = Array.isArray(data.locations) ? data.locations.length : 0;
    const html =
      '<div class="form-stack">' +
      '<p>バックアップファイルを読み込みました：</p>' +
      '<div class="preview-box">' +
      '<div>アイテム数: <strong>' + itemCount + '件</strong></div>' +
      '<div>保管場所ピン: <strong>' + locCount + '件</strong></div>' +
      (data.exported_at ? '<div class="muted-small">作成日時: ' + esc(data.exported_at) + '</div>' : '') +
      '</div>' +
      '<div class="btn-row">' +
      '<button type="button" class="btn btn-primary" id="btnImpMerge">既存データと統合（マージ）</button>' +
      '<button type="button" class="btn btn-danger-outline" id="btnImpReplace">すべて上書きして復元</button>' +
      '</div></div>';
    openModal('JSONインポート確認', html);

    const runImport = async function (mode) {
      if (mode === 'replace' && !confirm('現在のデータをすべて上書きします。よろしいですか？')) return;
      setBusy(true, 'データをインポート中...');
      try {
        const ds = await Bousai.api.importAll(data, mode, state.actor, state.dataset);
        applyDataset(ds);
        closeModal();
        showToast('インポートが完了しました', 'ok');
      } catch (err) {
        showToast('インポートエラー: ' + err.message, 'error');
      } finally {
        setBusy(false);
        render();
      }
    };
    document.getElementById('btnImpMerge').addEventListener('click', function () { runImport('merge'); });
    document.getElementById('btnImpReplace').addEventListener('click', function () { runImport('replace'); });
  }

  function openPrintModal() {
    const active = getActiveItems();
    const s = state.dataset.settings;
    const groups = {};
    if (state.printGroupBy === 'location') {
      active.forEach(function (it) {
        const loc = getLocationById(it.location_id);
        const key = loc ? loc.name : '保管場所未設定';
        (groups[key] = groups[key] || []).push(it);
      });
    } else {
      Bousai.CATEGORIES.forEach(function (c) {
        groups[c.label] = [];
      });
      active.forEach(function (it) {
        (groups[it.category] = groups[it.category] || []).push(it);
      });
    }

    const tablesHtml = Object.keys(groups)
      .filter(function (k) { return groups[k].length > 0; })
      .map(function (groupName) {
        const rows = groups[groupName]
          .sort(function (a, b) {
            return Bousai.getExpiryStatus(a.expiry_date).rank - Bousai.getExpiryStatus(b.expiry_date).rank;
          })
          .map(function (it) {
            const loc = getLocationById(it.location_id);
            const exp = Bousai.getExpiryStatus(it.expiry_date);
            return (
              '<tr>' +
              '<td>' + esc(it.name) + '</td>' +
              '<td class="nowrap">' + it.quantity + esc(it.unit) + '</td>' +
              '<td class="nowrap">' + (it.expiry_date ? esc(it.expiry_date) : '—') +
              (exp.code === 'expired' ? ' (切)' : exp.code === 'soon' ? ' (!)' : '') + '</td>' +
              '<td>' + esc(state.printGroupBy === 'location' ? it.category : loc ? loc.name : '未設定') +
              (it.storage_detail ? ' / ' + esc(it.storage_detail) : '') + '</td>' +
              '<td class="nowrap">' + esc(it.carry_type) + '</td>' +
              '</tr>'
            );
          })
          .join('');
        return (
          '<div class="print-group"><h4>' + esc(groupName) + '（' + groups[groupName].length + '件）</h4>' +
          '<table class="data-table print-table"><thead><tr><th>品名</th><th>数量</th><th>使用期限</th><th>' +
          (state.printGroupBy === 'location' ? 'カテゴリ/詳細' : '保管場所/詳細') +
          '</th><th>区分</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        );
      })
      .join('');

    const html =
      '<div class="print-toolbar no-print">' +
      '<div class="seg-group">' +
      '<button type="button" class="seg-btn' + (state.printGroupBy === 'category' ? ' is-active' : '') + '" id="prtByCat">カテゴリ別</button>' +
      '<button type="button" class="seg-btn' + (state.printGroupBy === 'location' ? ' is-active' : '') + '" id="prtByLoc">保管場所別</button>' +
      '</div>' +
      '<button type="button" class="btn btn-primary btn-sm" id="btnDoPrint">' + icon('print', 'icon-xs') + '印刷 / PDF保存</button>' +
      '</div>' +
      '<div id="printableSheet" class="printable-sheet">' +
      '<div class="print-sheet-header">' +
      '<h2>' + esc(s.app_title) + ' — 防災備蓄在庫一覧</h2>' +
      '<p>作成日: ' + Bousai.todayStr() + ' ／ 家族' + (Number(s.household_adults) + Number(s.household_children)) + '人・目標' + s.target_days + '日分 ／ 全' + active.length + '品目</p>' +
      '</div>' +
      tablesHtml +
      '</div>';

    openModal('印刷・PDF保存用ビュー', html, { wide: true });
    document.getElementById('prtByCat').addEventListener('click', function () {
      state.printGroupBy = 'category';
      openPrintModal();
    });
    document.getElementById('prtByLoc').addEventListener('click', function () {
      state.printGroupBy = 'location';
      openPrintModal();
    });
    document.getElementById('btnDoPrint').addEventListener('click', function () {
      document.body.classList.add('printing-modal');
      window.print();
      setTimeout(function () {
        document.body.classList.remove('printing-modal');
      }, 500);
    });
  }

  function openPasscodePrompt(message) {
    const html =
      '<form id="passPromptForm" class="form-stack">' +
      '<p class="helper-note">' + esc(message || 'このスプレッドシートにアクセスするには家族パスコードが必要です。') + '</p>' +
      '<label class="field"><span>家族パスコード</span>' +
      '<input type="password" name="passcode" required autofocus></label>' +
      '<button type="submit" class="btn btn-primary btn-block">ロック解除して同期</button>' +
      '</form>';
    openModal('パスコード入力', html);
    const form = document.getElementById('passPromptForm');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      Bousai.api.setPasscode(form.passcode.value.trim());
      closeModal();
      await runSync(true);
    });
  }

  /* ==================== Sync & Init ==================== */

  async function runSync(showFeedback) {
    if (state.isSyncing) return;
    if (!navigator.onLine && Bousai.api.isCloud()) {
      showToast('オフラインのため最新同期できません（キャッシュを表示中）', 'warn');
      return;
    }
    setSyncing(true);
    try {
      const ds = await Bousai.api.sync();
      applyDataset(ds);
      if (showFeedback) {
        showToast(Bousai.api.isCloud() ? '最新データに同期しました' : 'ローカルデータを更新しました', 'ok');
      }
    } catch (err) {
      if (err.code === 'AUTH_REQUIRED') {
        openPasscodePrompt(err.message);
      } else {
        showToast('同期エラー: ' + err.message, 'error');
      }
    } finally {
      setSyncing(false);
      render();
    }
  }

  function handleShareQueryParam() {
    try {
      const params = new URLSearchParams(window.location.search);
      const apiParam = params.get('api');
      if (apiParam && /^https:\/\/script\.google(usercontent)?\.com\//.test(apiParam)) {
        const current = Bousai.api.getApiUrl();
        if (apiParam !== current) {
          Bousai.api.setApiUrl(apiParam);
          showToast('共有リンクからスプレッドシート接続先を設定しました', 'ok');
        }
        // URLバーをクリーンに保つ
        const cleanUrl = window.location.origin + window.location.pathname;
        window.history.replaceState({}, document.title, cleanUrl);
      }
    } catch (_) {}
  }

  function bindGlobalEvents() {
    document.querySelectorAll('[data-nav]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        navigate(btn.getAttribute('data-nav'));
      });
    });

    const sideAddBtn = document.getElementById('sidebarAddBtn');
    if (sideAddBtn) {
      sideAddBtn.addEventListener('click', function () {
        openItemModal(null);
      });
    }

    const syncBtn = document.getElementById('syncBtn');
    if (syncBtn) {
      syncBtn.addEventListener('click', function () {
        runSync(true);
      });
    }

    const actorSelect = document.getElementById('actorSelect');
    if (actorSelect) {
      actorSelect.addEventListener('change', function () {
        state.actor = actorSelect.value;
        localStorage.setItem(KEYS.CURRENT_ACTOR, state.actor);
        showToast('操作者を「' + state.actor + '」に切り替えました', 'ok');
      });
    }

    window.addEventListener('online', function () {
      state.online = true;
      renderHeader();
      showToast('オンラインに復帰しました', 'ok');
      if (Bousai.api.isCloud()) runSync(false);
    });

    window.addEventListener('offline', function () {
      state.online = false;
      renderHeader();
      showToast('オフラインになりました（キャッシュを閲覧できます）', 'warn');
    });
  }

  async function init() {
    handleShareQueryParam();
    bindGlobalEvents();

    // 1. まずローカルIndexedDBキャッシュから即座に描画（災害時の高速表示）
    const cached = await Bousai.api.loadCached();
    if (cached) {
      applyDataset(cached);
    }
    render();

    // 2. クラウド設定済み＆オンラインならバックグラウンド同期
    if (Bousai.api.isCloud() && navigator.onLine) {
      await runSync(false);
    }

    // 3. Service Worker 登録（HTTP/HTTPSのみ）
    if ('serviceWorker' in navigator && /^https?:/.test(window.location.protocol)) {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
