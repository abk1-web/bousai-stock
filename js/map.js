/**
 * 間取り図＆保管場所マップ（画像モード / 簡易部屋ブロックモード / ピンD&D）
 * すべての座標をコンテナに対する相対％で保存するため、スマホ・PC間で位置がズレません。
 */
(function (global) {
  const Bousai = (global.Bousai = global.Bousai || {});

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function round1(val) {
    return Math.round(val * 10) / 10;
  }

  Bousai.map = {
    getPinAlertLevel: function (locId, items) {
      const stored = (items || []).filter(function (it) {
        return !it.deleted && it.location_id === locId;
      });
      if (stored.length === 0) return { level: 'empty', count: 0 };
      let hasExpired = false;
      let hasSoon = false;
      let hasWarn = false;
      stored.forEach(function (it) {
        const exp = Bousai.getExpiryStatus(it.expiry_date);
        const qty = Number(it.quantity) || 0;
        const th = Number(it.threshold) || 0;
        if (exp.code === 'expired' || qty <= 0) hasExpired = true;
        else if (exp.code === 'soon' || qty <= th) hasSoon = true;
        else if (exp.code === 'warn') hasWarn = true;
      });
      if (hasExpired) return { level: 'expired', count: stored.length };
      if (hasSoon) return { level: 'soon', count: stored.length };
      if (hasWarn) return { level: 'warn', count: stored.length };
      return { level: 'ok', count: stored.length };
    },

    renderStageHtml: function (opts) {
      const settings = opts.settings;
      const locations = opts.locations || [];
      const items = opts.items || [];
      const floorplanDataUrl = opts.floorplanDataUrl || '';
      const selectedLocId = opts.selectedLocId || '';
      const highlightLocId = opts.highlightLocId || '';
      const isBlockEdit = Boolean(opts.isBlockEdit);
      const isAddPinMode = Boolean(opts.isAddPinMode);
      const selectedBlockId = opts.selectedBlockId || '';

      const isImageMode = settings.floorplan_mode === 'image' && Boolean(floorplanDataUrl);
      const stageClasses = ['map-stage'];
      if (isImageMode) stageClasses.push('is-image-mode');
      else stageClasses.push('is-blocks-mode');
      if (isAddPinMode) stageClasses.push('is-adding-pin');
      if (isBlockEdit) stageClasses.push('is-editing-blocks');

      let bgHtml = '';
      if (isImageMode) {
        bgHtml =
          '<img class="map-floorplan-img" src="' +
          Bousai.esc(floorplanDataUrl) +
          '" alt="自宅の間取り図" draggable="false">';
      } else {
        const blocks = Array.isArray(settings.floorplan_blocks) ? settings.floorplan_blocks : [];
        bgHtml =
          '<div class="map-blocks-layer">' +
          blocks
            .map(function (b) {
              const sel = isBlockEdit && b.id === selectedBlockId ? ' is-selected' : '';
              return (
                '<div class="room-block' +
                sel +
                '" data-block-id="' +
                Bousai.esc(b.id) +
                '" style="left:' +
                Number(b.x) +
                '%;top:' +
                Number(b.y) +
                '%;width:' +
                Number(b.w) +
                '%;height:' +
                Number(b.h) +
                '%;background:' +
                Bousai.esc(b.color || '#eef3f2') +
                ';">' +
                '<span class="room-block-label">' +
                Bousai.esc(b.name || '部屋') +
                '</span>' +
                (isBlockEdit
                  ? '<span class="room-resize-handle" data-resize-id="' +
                    Bousai.esc(b.id) +
                    '" title="サイズ変更"></span>'
                  : '') +
                '</div>'
              );
            })
            .join('') +
          '</div>';
      }

      const pinsHtml = locations
        .map(function (loc) {
          const info = Bousai.map.getPinAlertLevel(loc.location_id, items);
          const classes = ['map-pin', 'pin-' + info.level];
          if (loc.location_id === selectedLocId) classes.push('is-selected');
          if (loc.location_id === highlightLocId) classes.push('is-highlighted');
          return (
            '<button type="button" class="' +
            classes.join(' ') +
            '" data-loc-id="' +
            Bousai.esc(loc.location_id) +
            '" style="left:' +
            Number(loc.x_pct) +
            '%;top:' +
            Number(loc.y_pct) +
            '%;" title="' +
            Bousai.esc(loc.name) +
            '">' +
            '<span class="pin-bubble">' +
            '<span class="pin-count">' +
            info.count +
            '</span>' +
            '</span>' +
            '<span class="pin-stem"></span>' +
            '<span class="pin-label">' +
            Bousai.esc(loc.name) +
            '</span>' +
            '</button>'
          );
        })
        .join('');

      return (
        '<div class="' +
        stageClasses.join(' ') +
        '" id="mapStage">' +
        bgHtml +
        '<div class="map-pins-layer">' +
        pinsHtml +
        '</div>' +
        '</div>' +
        (isAddPinMode
          ? '<div class="map-mode-banner">間取り図の上をタップしてピンを追加（上の「キャンセル」で終了）</div>'
          : '') +
        (isBlockEdit
          ? '<div class="map-mode-banner is-block">部屋をドラッグで移動 ／ 右下の青い四角でサイズ変更</div>'
          : '')
      );
    },

    /**
     * ポインター操作（ピン移動・ピン追加・部屋ブロック移動＆リサイズ）をバインド
     */
    bindInteractions: function (stageEl, handlers) {
      if (!stageEl) return;

      // 画像モードのとき、画像のアスペクト比を維持（スマホ/PCでズレ防止）
      const img = stageEl.querySelector('.map-floorplan-img');
      if (img) {
        const applyRatio = function () {
          if (img.naturalWidth && img.naturalHeight) {
            stageEl.style.aspectRatio = img.naturalWidth + ' / ' + img.naturalHeight;
          }
        };
        if (img.complete) applyRatio();
        else img.addEventListener('load', applyRatio, { once: true });
      } else {
        stageEl.style.aspectRatio = '4 / 3';
      }

      // ステージ上のタップで新規ピン追加
      if (handlers.isAddPinMode) {
        stageEl.addEventListener('click', function (e) {
          if (e.target.closest('.map-pin')) return;
          const rect = stageEl.getBoundingClientRect();
          const x = clamp(((e.clientX - rect.left) / rect.width) * 100, 3, 97);
          const y = clamp(((e.clientY - rect.top) / rect.height) * 100, 5, 97);
          handlers.onAddPinAt(round1(x), round1(y));
        });
        return;
      }

      // 部屋ブロック編集モード
      if (handlers.isBlockEdit) {
        let dragState = null;

        stageEl.addEventListener('pointerdown', function (e) {
          const resizeEl = e.target.closest('.room-resize-handle');
          const blockEl = e.target.closest('.room-block');
          if (!blockEl && !resizeEl) return;
          e.preventDefault();

          const id = resizeEl ? resizeEl.getAttribute('data-resize-id') : blockEl.getAttribute('data-block-id');
          const targetBlockEl = stageEl.querySelector('.room-block[data-block-id="' + id + '"]');
          const rect = stageEl.getBoundingClientRect();
          const blockRect = targetBlockEl.getBoundingClientRect();

          dragState = {
            mode: resizeEl ? 'resize' : 'move',
            id: id,
            el: targetBlockEl,
            stageRect: rect,
            startX: e.clientX,
            startY: e.clientY,
            origLeftPct: ((blockRect.left - rect.left) / rect.width) * 100,
            origTopPct: ((blockRect.top - rect.top) / rect.height) * 100,
            origWPct: (blockRect.width / rect.width) * 100,
            origHPct: (blockRect.height / rect.height) * 100,
            moved: false,
          };
          targetBlockEl.setPointerCapture(e.pointerId);
          stageEl.querySelectorAll('.room-block.is-selected').forEach(function (el) {
            el.classList.remove('is-selected');
          });
          targetBlockEl.classList.add('is-selected');
        });

        stageEl.addEventListener('pointermove', function (e) {
          if (!dragState) return;
          const dxPct = ((e.clientX - dragState.startX) / dragState.stageRect.width) * 100;
          const dyPct = ((e.clientY - dragState.startY) / dragState.stageRect.height) * 100;
          if (Math.abs(dxPct) > 0.6 || Math.abs(dyPct) > 0.6) dragState.moved = true;

          if (dragState.mode === 'move') {
            const x = clamp(dragState.origLeftPct + dxPct, 0, 100 - dragState.origWPct);
            const y = clamp(dragState.origTopPct + dyPct, 0, 100 - dragState.origHPct);
            dragState.el.style.left = round1(x) + '%';
            dragState.el.style.top = round1(y) + '%';
            dragState.latest = { x: round1(x), y: round1(y), w: round1(dragState.origWPct), h: round1(dragState.origHPct) };
          } else {
            const w = clamp(dragState.origWPct + dxPct, 10, 100 - dragState.origLeftPct);
            const h = clamp(dragState.origHPct + dyPct, 10, 100 - dragState.origTopPct);
            dragState.el.style.width = round1(w) + '%';
            dragState.el.style.height = round1(h) + '%';
            dragState.latest = { x: round1(dragState.origLeftPct), y: round1(dragState.origTopPct), w: round1(w), h: round1(h) };
          }
        });

        const endBlockDrag = function () {
          if (!dragState) return;
          const done = dragState;
          dragState = null;
          if (done.moved && done.latest) {
            handlers.onUpdateBlockRect(done.id, done.latest);
          } else {
            handlers.onSelectBlock(done.id);
          }
        };
        stageEl.addEventListener('pointerup', endBlockDrag);
        stageEl.addEventListener('pointercancel', endBlockDrag);
        return;
      }

      // 通常モード：ピンのタップ選択＆ドラッグ移動
      let pinDrag = null;
      stageEl.querySelectorAll('.map-pin').forEach(function (pinEl) {
        pinEl.addEventListener('pointerdown', function (e) {
          if (e.button !== 0 && e.pointerType === 'mouse') return;
          e.stopPropagation();
          const locId = pinEl.getAttribute('data-loc-id');
          const rect = stageEl.getBoundingClientRect();
          pinDrag = {
            id: locId,
            el: pinEl,
            rect: rect,
            startX: e.clientX,
            startY: e.clientY,
            moved: false,
            xPct: parseFloat(pinEl.style.left) || 50,
            yPct: parseFloat(pinEl.style.top) || 50,
          };
          pinEl.setPointerCapture(e.pointerId);
        });

        pinEl.addEventListener('pointermove', function (e) {
          if (!pinDrag || pinDrag.el !== pinEl) return;
          const dist = Math.hypot(e.clientX - pinDrag.startX, e.clientY - pinDrag.startY);
          if (dist > 6) {
            pinDrag.moved = true;
            pinEl.classList.add('is-dragging');
          }
          if (pinDrag.moved) {
            const x = clamp(((e.clientX - pinDrag.rect.left) / pinDrag.rect.width) * 100, 3, 97);
            const y = clamp(((e.clientY - pinDrag.rect.top) / pinDrag.rect.height) * 100, 5, 97);
            pinDrag.xPct = round1(x);
            pinDrag.yPct = round1(y);
            pinEl.style.left = pinDrag.xPct + '%';
            pinEl.style.top = pinDrag.yPct + '%';
          }
        });

        const endPin = function (e) {
          if (!pinDrag || pinDrag.el !== pinEl) return;
          const done = pinDrag;
          pinDrag = null;
          pinEl.classList.remove('is-dragging');
          if (done.moved) {
            handlers.onMovePin(done.id, done.xPct, done.yPct);
          } else {
            handlers.onSelectPin(done.id);
          }
        };
        pinEl.addEventListener('pointerup', endPin);
        pinEl.addEventListener('pointercancel', endPin);
      });
    },
  };
})(window);
