/**
 * IndexedDB ローカルキャッシュ（オフライン閲覧・画像保存用）
 * 停電・通信圏外でも最後に同期した在庫と間取り図を表示可能にする。
 */
(function (global) {
  const Bousai = (global.Bousai = global.Bousai || {});

  const DB_NAME = 'bousai_stock_db_v1';
  const DB_VERSION = 1;
  const STORE_DATA = 'kv';
  const STORE_IMAGES = 'images';

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) {
        reject(new Error('IndexedDB未対応'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (e) {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_DATA)) {
          db.createObjectStore(STORE_DATA);
        }
        if (!db.objectStoreNames.contains(STORE_IMAGES)) {
          db.createObjectStore(STORE_IMAGES);
        }
      };
      req.onsuccess = function () {
        resolve(req.result);
      };
      req.onerror = function () {
        reject(req.error || new Error('IndexedDBオープン失敗'));
      };
    });
    return dbPromise;
  }

  function idbGet(storeName, key) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = function () {
          resolve(req.result === undefined ? null : req.result);
        };
        req.onerror = function () {
          reject(req.error);
        };
      });
    });
  }

  function idbPut(storeName, key, value) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(storeName, 'readwrite');
        const req = tx.objectStore(storeName).put(value, key);
        req.onsuccess = function () {
          resolve(true);
        };
        req.onerror = function () {
          reject(req.error);
        };
      });
    });
  }

  function idbDelete(storeName, key) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(storeName, 'readwrite');
        const req = tx.objectStore(storeName).delete(key);
        req.onsuccess = function () {
          resolve(true);
        };
        req.onerror = function () {
          reject(req.error);
        };
      });
    });
  }

  Bousai.db = {
    getDataset: function (bucket) {
      const key = 'dataset_' + (bucket || 'mock');
      return idbGet(STORE_DATA, key).catch(function () {
        try {
          const raw = localStorage.getItem('bousai_fallback_' + key);
          return raw ? JSON.parse(raw) : null;
        } catch (_) {
          return null;
        }
      });
    },

    saveDataset: function (bucket, data) {
      const key = 'dataset_' + (bucket || 'mock');
      return idbPut(STORE_DATA, key, data).catch(function () {
        try {
          localStorage.setItem('bousai_fallback_' + key, JSON.stringify(data));
        } catch (_) {}
      });
    },

    getImage: function (imgKey) {
      if (!imgKey) return Promise.resolve(null);
      return idbGet(STORE_IMAGES, imgKey).catch(function () {
        return null;
      });
    },

    saveImage: function (imgKey, dataUrl) {
      if (!imgKey || !dataUrl) return Promise.resolve(false);
      return idbPut(STORE_IMAGES, imgKey, dataUrl).catch(function () {
        return false;
      });
    },

    deleteImage: function (imgKey) {
      if (!imgKey) return Promise.resolve(false);
      return idbDelete(STORE_IMAGES, imgKey).catch(function () {
        return false;
      });
    },
  };
})(window);
