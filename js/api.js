/**
 * データ通信レイヤー（GASクラウド同期 / ローカルモックモード自動切替）
 */
(function (global) {
  const Bousai = (global.Bousai = global.Bousai || {});
  const KEYS = Bousai.STORAGE_KEYS;

  function getApiUrl() {
    return (localStorage.getItem(KEYS.API_URL) || '').trim();
  }

  function getPasscode() {
    return localStorage.getItem(KEYS.PASSCODE) || '';
  }

  function isCloudConfigured() {
    return /^https:\/\/script\.google(usercontent)?\.com\//.test(getApiUrl());
  }

  function getBucket() {
    if (!isCloudConfigured()) return 'mock';
    // URLごとにキャッシュを分離
    const url = getApiUrl();
    let hash = 0;
    for (let i = 0; i < url.length; i++) {
      hash = (hash * 31 + url.charCodeAt(i)) | 0;
    }
    return 'cloud_' + Math.abs(hash).toString(36);
  }

  async function gasGet(params) {
    const url = getApiUrl();
    if (!url) throw new Error('GAS URLが設定されていません');
    const q = new URLSearchParams(Object.assign({}, params, { passcode: getPasscode() }));
    const res = await fetch(url + (url.indexOf('?') === -1 ? '?' : '&') + q.toString(), {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) throw new Error('通信エラー (HTTP ' + res.status + ')');
    const json = await res.json();
    if (!json.ok) {
      const err = new Error(json.error || 'サーバーエラーが発生しました');
      err.code = json.code || 'API_ERROR';
      throw err;
    }
    return json;
  }

  async function gasPost(body) {
    const url = getApiUrl();
    if (!url) throw new Error('GAS URLが設定されていません');
    // プリフライト回避のため Content-Type: text/plain で送信
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({}, body, { passcode: getPasscode() })),
    });
    if (!res.ok) throw new Error('通信エラー (HTTP ' + res.status + ')');
    const json = await res.json();
    if (!json.ok) {
      const err = new Error(json.error || 'サーバーエラーが発生しました');
      err.code = json.code || 'API_ERROR';
      throw err;
    }
    return json;
  }

  function pushMockLog(dataset, actor, itemName, action, detail) {
    dataset.logs = Array.isArray(dataset.logs) ? dataset.logs : [];
    dataset.logs.unshift({
      timestamp: Bousai.nowStr(),
      actor: actor,
      item_name: itemName,
      action: action,
      detail: detail,
    });
    if (dataset.logs.length > 300) dataset.logs = dataset.logs.slice(0, 300);
  }

  function normalizeDataset(raw) {
    return {
      items: Array.isArray(raw && raw.items) ? raw.items : [],
      locations: Array.isArray(raw && raw.locations) ? raw.locations : [],
      settings: Bousai.normalizeSettings(raw && raw.settings),
      logs: Array.isArray(raw && raw.logs) ? raw.logs : [],
      serverTime: (raw && raw.serverTime) || Bousai.nowStr(),
    };
  }

  Bousai.api = {
    getApiUrl: getApiUrl,
    setApiUrl: function (url) {
      const trimmed = String(url || '').trim();
      if (trimmed) localStorage.setItem(KEYS.API_URL, trimmed);
      else localStorage.removeItem(KEYS.API_URL);
    },
    getPasscode: getPasscode,
    setPasscode: function (code) {
      if (code) localStorage.setItem(KEYS.PASSCODE, String(code));
      else localStorage.removeItem(KEYS.PASSCODE);
    },
    isCloud: isCloudConfigured,
    getBucket: getBucket,

    testConnection: async function (candidateUrl, candidatePasscode) {
      const url = String(candidateUrl || '').trim();
      if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) {
        throw new Error('有効な Google Apps Script のウェブアプリ URL を入力してください（https://script.google.com/.../exec）');
      }
      const q = new URLSearchParams({ action: 'ping', passcode: candidatePasscode || '' });
      const res = await fetch(url + (url.indexOf('?') === -1 ? '?' : '&') + q.toString(), {
        method: 'GET',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error('HTTPエラー: ' + res.status);
      const ping = await res.json();
      if (!ping.ok) throw new Error(ping.error || '接続に失敗しました');
      if (ping.passcodeRequired) {
        const q2 = new URLSearchParams({ action: 'sync', passcode: candidatePasscode || '' });
        const r2 = await fetch(url + (url.indexOf('?') === -1 ? '?' : '&') + q2.toString(), {
          method: 'GET',
          cache: 'no-store',
        });
        const j2 = await r2.json();
        if (!j2.ok) {
          const e = new Error(j2.error || 'パスコードが一致しません');
          e.code = j2.code || 'AUTH_REQUIRED';
          throw e;
        }
      }
      return ping;
    },

    loadCached: async function () {
      const bucket = getBucket();
      const cached = await Bousai.db.getDataset(bucket);
      if (cached) return normalizeDataset(cached);
      if (!isCloudConfigured()) {
        const fresh = Bousai.createMockDataset();
        await Bousai.db.saveDataset('mock', fresh);
        return fresh;
      }
      return null;
    },

    sync: async function () {
      if (!isCloudConfigured()) {
        const current = (await Bousai.db.getDataset('mock')) || Bousai.createMockDataset();
        const normalized = normalizeDataset(current);
        await Bousai.db.saveDataset('mock', normalized);
        localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
        return normalized;
      }
      const res = await gasGet({ action: 'sync' });
      const normalized = normalizeDataset(res);
      await Bousai.db.saveDataset(getBucket(), normalized);
      localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
      return normalized;
    },

    saveItem: async function (item, actor, currentDataset) {
      if (!isCloudConfigured()) {
        const ds = normalizeDataset(currentDataset);
        const now = Bousai.nowStr();
        const id = item.id || Bousai.genId('it');
        const idx = ds.items.findIndex(function (x) {
          return x.id === id;
        });
        const record = {
          id: id,
          name: String(item.name || '').trim(),
          category: String(item.category || '防災グッズ・その他'),
          quantity: Math.max(0, Number(item.quantity) || 0),
          unit: String(item.unit || '個').trim() || '個',
          threshold: Math.max(0, Number(item.threshold) || 0),
          expiry_date: String(item.expiry_date || ''),
          location_id: String(item.location_id || ''),
          storage_detail: String(item.storage_detail || ''),
          carry_type: String(item.carry_type || '在宅避難用'),
          last_checked: item.last_checked || Bousai.todayStr(),
          memo: String(item.memo || ''),
          updated_by: actor,
          updated_at: now,
          deleted: Boolean(item.deleted),
        };
        if (idx >= 0) {
          const oldQty = Number(ds.items[idx].quantity) || 0;
          ds.items[idx] = record;
          const detail =
            oldQty !== record.quantity
              ? '数量 ' + oldQty + '→' + record.quantity + record.unit
              : '情報更新';
          pushMockLog(ds, actor, record.name, 'アイテム編集', detail);
        } else {
          ds.items.unshift(record);
          pushMockLog(ds, actor, record.name, '新規登録', record.quantity + record.unit);
        }
        await Bousai.db.saveDataset('mock', ds);
        localStorage.setItem(KEYS.LAST_SYNC_AT, now);
        return ds;
      }
      const res = await gasPost({ action: 'saveItem', item: item, actor: actor });
      const ds = normalizeDataset(res.data);
      await Bousai.db.saveDataset(getBucket(), ds);
      localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
      return ds;
    },

    adjustQuantity: async function (id, delta, actor, currentDataset, reason) {
      if (!isCloudConfigured()) {
        const ds = normalizeDataset(currentDataset);
        const it = ds.items.find(function (x) {
          return x.id === id;
        });
        if (!it) throw new Error('対象アイテムが見つかりません');
        const oldQty = Number(it.quantity) || 0;
        const newQty = Math.max(0, oldQty + Number(delta));
        const now = Bousai.nowStr();
        it.quantity = newQty;
        it.last_checked = Bousai.todayStr();
        it.updated_by = actor;
        it.updated_at = now;
        const sign = delta >= 0 ? '+' + delta : String(delta);
        pushMockLog(
          ds,
          actor,
          it.name,
          delta > 0 ? '在庫補充' : delta < 0 ? '在庫消費' : '点検',
          oldQty + ' → ' + newQty + it.unit + ' (' + sign + ')' + (reason ? ' ' + reason : '')
        );
        await Bousai.db.saveDataset('mock', ds);
        localStorage.setItem(KEYS.LAST_SYNC_AT, now);
        return ds;
      }
      const res = await gasPost({
        action: 'adjustQuantity',
        id: id,
        delta: delta,
        actor: actor,
        reason: reason || '',
      });
      const ds = normalizeDataset(res.data);
      await Bousai.db.saveDataset(getBucket(), ds);
      localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
      return ds;
    },

    deleteItem: async function (id, restore, actor, currentDataset) {
      if (!isCloudConfigured()) {
        const ds = normalizeDataset(currentDataset);
        const it = ds.items.find(function (x) {
          return x.id === id;
        });
        if (!it) throw new Error('対象アイテムが見つかりません');
        it.deleted = !restore;
        it.updated_by = actor;
        it.updated_at = Bousai.nowStr();
        pushMockLog(ds, actor, it.name, restore ? 'アイテム復元' : 'アイテム削除', restore ? '復元' : '論理削除');
        await Bousai.db.saveDataset('mock', ds);
        localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
        return ds;
      }
      const res = await gasPost({ action: 'deleteItem', id: id, restore: Boolean(restore), actor: actor });
      const ds = normalizeDataset(res.data);
      await Bousai.db.saveDataset(getBucket(), ds);
      localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
      return ds;
    },

    saveLocation: async function (loc, actor, currentDataset) {
      if (!isCloudConfigured()) {
        const ds = normalizeDataset(currentDataset);
        const locId = loc.location_id || Bousai.genId('loc');
        const idx = ds.locations.findIndex(function (x) {
          return x.location_id === locId;
        });
        const clamp = function (v) {
          return Math.round(Math.max(2, Math.min(98, Number(v) || 50)) * 10) / 10;
        };
        const record = {
          location_id: locId,
          name: String(loc.name || '新しい保管場所').trim() || '新しい保管場所',
          x_pct: clamp(loc.x_pct),
          y_pct: clamp(loc.y_pct),
          detail_memo: String(loc.detail_memo || ''),
          photo_url: loc.photo_url !== undefined ? String(loc.photo_url) : idx >= 0 ? ds.locations[idx].photo_url || '' : '',
          photo_file_id:
            loc.photo_file_id !== undefined
              ? String(loc.photo_file_id)
              : idx >= 0
                ? ds.locations[idx].photo_file_id || ''
                : '',
          updated_at: Bousai.nowStr(),
        };
        if (idx >= 0) {
          ds.locations[idx] = record;
          pushMockLog(ds, actor, record.name, '場所更新', '座標(' + record.x_pct + '%, ' + record.y_pct + '%)');
        } else {
          ds.locations.push(record);
          pushMockLog(ds, actor, record.name, '場所追加', '座標(' + record.x_pct + '%, ' + record.y_pct + '%)');
        }
        await Bousai.db.saveDataset('mock', ds);
        localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
        return { dataset: ds, location_id: locId };
      }
      const res = await gasPost({ action: 'saveLocation', location: loc, actor: actor });
      const ds = normalizeDataset(res.data);
      await Bousai.db.saveDataset(getBucket(), ds);
      localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
      return { dataset: ds, location_id: res.location_id };
    },

    deleteLocation: async function (locationId, actor, currentDataset) {
      if (!isCloudConfigured()) {
        const ds = normalizeDataset(currentDataset);
        const target = ds.locations.find(function (x) {
          return x.location_id === locationId;
        });
        ds.locations = ds.locations.filter(function (x) {
          return x.location_id !== locationId;
        });
        if (target) {
          pushMockLog(ds, actor, target.name, '場所削除', 'ピンを削除');
        }
        await Bousai.db.deleteImage('mock_loc_' + locationId);
        await Bousai.db.saveDataset('mock', ds);
        localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
        return ds;
      }
      const res = await gasPost({ action: 'deleteLocation', location_id: locationId, actor: actor });
      const ds = normalizeDataset(res.data);
      await Bousai.db.saveDataset(getBucket(), ds);
      localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
      return ds;
    },

    saveSettings: async function (partial, actor, currentDataset) {
      if (!isCloudConfigured()) {
        const ds = normalizeDataset(currentDataset);
        const merged = Object.assign({}, ds.settings, partial);
        if (partial.new_passcode !== undefined) {
          merged.passcode_enabled = Boolean(String(partial.new_passcode).trim());
          delete merged.new_passcode;
        }
        ds.settings = Bousai.normalizeSettings(merged);
        pushMockLog(ds, actor, 'アプリ設定', '設定変更', Object.keys(partial).join(', '));
        await Bousai.db.saveDataset('mock', ds);
        localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
        return ds;
      }
      const res = await gasPost({ action: 'saveSettings', settings: partial, actor: actor });
      const ds = normalizeDataset(res.data);
      await Bousai.db.saveDataset(getBucket(), ds);
      localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
      return ds;
    },

    uploadImage: async function (compressed, kind, locationId, actor, currentDataset) {
      if (!isCloudConfigured()) {
        const ds = normalizeDataset(currentDataset);
        const imgKey = kind === 'floorplan' ? 'mock_floorplan' : 'mock_loc_' + locationId;
        await Bousai.db.saveImage(imgKey, compressed.dataUrl);
        if (kind === 'floorplan') {
          ds.settings.floorplan_mode = 'image';
          ds.settings.floorplan_file_id = imgKey;
          ds.settings.floorplan_url = 'idb://' + imgKey;
          pushMockLog(ds, actor, '間取り図', '画像設定(ローカル)', compressed.filename);
        } else if (kind === 'location' && locationId) {
          const loc = ds.locations.find(function (l) {
            return l.location_id === locationId;
          });
          if (loc) {
            loc.photo_file_id = imgKey;
            loc.photo_url = 'idb://' + imgKey;
            loc.updated_at = Bousai.nowStr();
            pushMockLog(ds, actor, loc.name, '収納写真更新(ローカル)', compressed.filename);
          }
        }
        await Bousai.db.saveDataset('mock', ds);
        localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
        return { dataset: ds, fileId: imgKey, dataUrl: compressed.dataUrl };
      }

      const res = await gasPost({
        action: 'uploadImage',
        kind: kind,
        location_id: locationId || '',
        filename: compressed.filename,
        mimeType: compressed.mimeType,
        base64: compressed.dataUrl,
        actor: actor,
      });
      await Bousai.db.saveImage('drive_' + res.fileId, compressed.dataUrl);
      const ds = normalizeDataset(res.data);
      await Bousai.db.saveDataset(getBucket(), ds);
      localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
      return { dataset: ds, fileId: res.fileId, dataUrl: compressed.dataUrl };
    },

    /**
     * 画像のDataURLを解決する（IndexedDBキャッシュ優先 → なければGAS経由で取得してキャッシュ）
     */
    resolveImageUrl: async function (fileId, fallbackUrl) {
      if (fileId) {
        if (fileId.indexOf('mock_') === 0) {
          return await Bousai.db.getImage(fileId);
        }
        const cacheKey = 'drive_' + fileId;
        const cached = await Bousai.db.getImage(cacheKey);
        if (cached) return cached;
        if (isCloudConfigured() && navigator.onLine) {
          try {
            const res = await gasGet({ action: 'getImage', fileId: fileId });
            if (res && res.dataUrl) {
              await Bousai.db.saveImage(cacheKey, res.dataUrl);
              return res.dataUrl;
            }
          } catch (_) {
            // フォールバックURLへ
          }
        }
      }
      if (fallbackUrl && fallbackUrl.indexOf('idb://') !== 0) {
        return fallbackUrl;
      }
      return null;
    },

    importAll: async function (jsonData, mode, actor, currentDataset) {
      if (!isCloudConfigured()) {
        const ds = normalizeDataset(currentDataset);
        const itemsIn = Array.isArray(jsonData.items) ? jsonData.items : [];
        const locsIn = Array.isArray(jsonData.locations) ? jsonData.locations : [];
        if (mode === 'replace') {
          ds.items = itemsIn;
          ds.locations = locsIn;
        } else {
          locsIn.forEach(function (loc) {
            if (!loc || !loc.name) return;
            const id = loc.location_id || Bousai.genId('loc');
            const idx = ds.locations.findIndex(function (x) {
              return x.location_id === id;
            });
            if (idx >= 0) ds.locations[idx] = Object.assign({}, loc, { location_id: id });
            else ds.locations.push(Object.assign({}, loc, { location_id: id }));
          });
          itemsIn.forEach(function (it) {
            if (!it || !it.name) return;
            const id = it.id || Bousai.genId('it');
            const idx = ds.items.findIndex(function (x) {
              return x.id === id;
            });
            if (idx >= 0) ds.items[idx] = Object.assign({}, it, { id: id });
            else ds.items.push(Object.assign({}, it, { id: id }));
          });
        }
        if (jsonData.settings && typeof jsonData.settings === 'object') {
          const safe = Object.assign({}, jsonData.settings);
          delete safe.passcode;
          ds.settings = Bousai.normalizeSettings(Object.assign({}, ds.settings, safe));
        }
        pushMockLog(
          ds,
          actor,
          'バックアップ復元',
          'JSONインポート(' + (mode === 'replace' ? '上書き' : '統合') + ')',
          'アイテム' + itemsIn.length + '件 / 場所' + locsIn.length + '件'
        );
        await Bousai.db.saveDataset('mock', ds);
        localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
        return ds;
      }

      const res = await gasPost({ action: 'importAll', data: jsonData, mode: mode, actor: actor });
      const ds = normalizeDataset(res.data);
      await Bousai.db.saveDataset(getBucket(), ds);
      localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
      return ds;
    },

    resetMockData: async function () {
      const fresh = Bousai.createMockDataset();
      await Bousai.db.deleteImage('mock_floorplan');
      await Bousai.db.saveDataset('mock', fresh);
      localStorage.setItem(KEYS.LAST_SYNC_AT, Bousai.nowStr());
      return fresh;
    },
  };
})(window);
