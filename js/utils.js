/**
 * 共通ユーティリティ（日付・期限判定・達成率・画像圧縮・XSSエスケープ）
 */
(function (global) {
  const Bousai = (global.Bousai = global.Bousai || {});

  Bousai.esc = function (str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  Bousai.genId = function (prefix) {
    const rand = Math.random().toString(36).slice(2, 8);
    const ts = Date.now().toString(36).slice(-4);
    return (prefix || 'id') + '-' + ts + rand;
  };

  Bousai.todayStr = function () {
    const d = new Date();
    return (
      d.getFullYear() +
      '-' +
      String(d.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(d.getDate()).padStart(2, '0')
    );
  };

  Bousai.nowStr = function () {
    const d = new Date();
    return (
      Bousai.todayStr() +
      ' ' +
      String(d.getHours()).padStart(2, '0') +
      ':' +
      String(d.getMinutes()).padStart(2, '0') +
      ':' +
      String(d.getSeconds()).padStart(2, '0')
    );
  };

  Bousai.formatShortDateTime = function (str) {
    if (!str) return '未同期';
    const m = String(str).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (m) return Number(m[2]) + '/' + Number(m[3]) + ' ' + m[4] + ':' + m[5];
    return String(str);
  };

  Bousai.parseJsonSafe = function (val, fallback) {
    if (val === undefined || val === null || val === '') return fallback;
    if (typeof val === 'object') return val;
    try {
      return JSON.parse(String(val));
    } catch (_) {
      return fallback;
    }
  };

  /**
   * 使用期限ステータス判定
   * @returns {object} { code, label, daysLeft, rank }
   *   code: 'expired' | 'soon' (<=30d) | 'warn' (<=90d) | 'ok' | 'none'
   */
  Bousai.getExpiryStatus = function (expiryDateStr) {
    if (!expiryDateStr) {
      return { code: 'none', label: '期限なし', daysLeft: null, rank: 4 };
    }
    const m = String(expiryDateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) {
      return { code: 'none', label: '期限なし', daysLeft: null, rank: 4 };
    }
    const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);

    if (diffDays < 0) {
      return { code: 'expired', label: '期限切れ', daysLeft: diffDays, rank: 0 };
    }
    if (diffDays <= 30) {
      return { code: 'soon', label: diffDays === 0 ? '本日まで' : 'あと' + diffDays + '日', daysLeft: diffDays, rank: 1 };
    }
    if (diffDays <= 90) {
      return { code: 'warn', label: 'あと' + diffDays + '日', daysLeft: diffDays, rank: 2 };
    }
    return { code: 'ok', label: '余裕あり', daysLeft: diffDays, rank: 3 };
  };

  Bousai.isNeedsRestock = function (item, includeSoon) {
    if (item.deleted) return false;
    const qty = Number(item.quantity) || 0;
    const th = Number(item.threshold) || 0;
    const exp = Bousai.getExpiryStatus(item.expiry_date);
    if (qty <= th) return true;
    if (exp.code === 'expired') return true;
    if (includeSoon && exp.code === 'soon') return true;
    return false;
  };

  Bousai.getRestockReasons = function (item) {
    const reasons = [];
    const qty = Number(item.quantity) || 0;
    const th = Number(item.threshold) || 0;
    const exp = Bousai.getExpiryStatus(item.expiry_date);
    if (exp.code === 'expired') reasons.push({ type: 'expired', label: '期限切れ' });
    else if (exp.code === 'soon') reasons.push({ type: 'soon', label: '1か月以内' });
    if (qty <= 0) reasons.push({ type: 'expired', label: '在庫切れ' });
    else if (qty <= th) reasons.push({ type: 'soon', label: 'しきい値以下' });
    return reasons;
  };

  /**
   * 飲料水アイテムからリットル換算量を推定する
   * 例: 「保存水 2L（6本入りケース）」単位「ケース」→ 1ケースあたり12L
   *     「水 500ml」単位「本」→ 1本あたり0.5L
   */
  Bousai.estimateWaterLiters = function (item) {
    if (item.category !== '水・飲料' || item.deleted) return 0;
    const qty = Number(item.quantity) || 0;
    if (qty <= 0) return 0;
    const name = String(item.name || '');
    const unit = String(item.unit || '');

    if (/^(l|リットル|ℓ)$/i.test(unit.trim())) return qty;
    if (/^(ml|ミリリットル)$/i.test(unit.trim())) return qty / 1000;

    let perUnitL = 0;
    const volL = name.match(/(\d+(?:\.\d+)?)\s*(?:L|l|ℓ|リットル)/);
    const volMl = name.match(/(\d+(?:\.\d+)?)\s*(?:ml|mL|ML|ミリリットル)/);
    if (volL) perUnitL = Number(volL[1]);
    else if (volMl) perUnitL = Number(volMl[1]) / 1000;

    const packMatch = name.match(/(\d+)\s*本\s*(?:入|組|パック|セット)?/);
    if (packMatch && /ケース|箱|パック|セット/.test(unit)) {
      perUnitL = (perUnitL || 2) * Number(packMatch[1]);
    } else if (!perUnitL) {
      if (/ケース|箱/.test(unit)) perUnitL = 12;
      else if (/本/.test(unit)) perUnitL = 2;
      else perUnitL = 0.5;
    }
    return Math.round(qty * perUnitL * 10) / 10;
  };

  Bousai.estimateMeals = function (item) {
    if (item.category !== '食品' || item.deleted) return 0;
    const qty = Number(item.quantity) || 0;
    if (qty <= 0) return 0;
    const name = String(item.name || '');
    const unit = String(item.unit || '');
    const pack = name.match(/(\d+)\s*(?:食|袋|個|缶)\s*(?:入|組|セット)?/);
    if (pack && /ケース|箱|セット|パック/.test(unit)) {
      return qty * Number(pack[1]);
    }
    return qty;
  };

  Bousai.estimateToilets = function (item) {
    if (item.category !== '衛生・トイレ' || item.deleted) return 0;
    if (!/トイレ|凝固|排泄/.test(String(item.name || ''))) return 0;
    const qty = Number(item.quantity) || 0;
    const name = String(item.name || '');
    const unit = String(item.unit || '');
    const pack = name.match(/(\d+)\s*(?:回分|回|個)\s*(?:入|組|セット)?/);
    if (pack && /箱|セット|ケース|袋/.test(unit)) {
      return qty * Number(pack[1]);
    }
    return qty;
  };

  /**
   * 家族人数・目標備蓄日数に基づく必要量と達成率を計算
   */
  Bousai.calcReadiness = function (items, settings) {
    const active = (items || []).filter(function (it) {
      return !it.deleted;
    });
    const adults = Math.max(0, Number(settings.household_adults) || 0);
    const children = Math.max(0, Number(settings.household_children) || 0);
    const totalPeople = Math.max(1, adults + children);
    const targetDays = Math.max(1, Number(settings.target_days) || 3);

    const waterRate = Math.max(1, Number(settings.water_per_person_day) || 3);
    const mealRate = Math.max(1, Number(settings.meals_per_person_day) || 3);
    const toiletRate = Math.max(1, Number(settings.toilets_per_person_day) || 5);

    const waterTarget = Math.round(totalPeople * targetDays * waterRate);
    const mealTarget = Math.round(totalPeople * targetDays * mealRate);
    const toiletTarget = Math.round(totalPeople * targetDays * toiletRate);

    let waterHave = 0;
    let mealHave = 0;
    let toiletHave = 0;
    const coveredCats = {};

    active.forEach(function (it) {
      const exp = Bousai.getExpiryStatus(it.expiry_date);
      // 期限切れは達成率カウントから除外（実戦で使える在庫だけを数える）
      if (exp.code !== 'expired' && (Number(it.quantity) || 0) > 0) {
        coveredCats[it.category] = true;
        waterHave += Bousai.estimateWaterLiters(it);
        mealHave += Bousai.estimateMeals(it);
        toiletHave += Bousai.estimateToilets(it);
      }
    });

    waterHave = Math.round(waterHave * 10) / 10;
    const pct = function (have, target) {
      if (target <= 0) return 100;
      return Math.min(100, Math.round((have / target) * 100));
    };

    const catCount = Object.keys(coveredCats).length;
    const catTotal = Bousai.CATEGORIES.length;

    const waterPct = pct(waterHave, waterTarget);
    const mealPct = pct(mealHave, mealTarget);
    const toiletPct = pct(toiletHave, toiletTarget);
    const catPct = Math.round((catCount / catTotal) * 100);
    const overallPct = Math.round(waterPct * 0.35 + mealPct * 0.3 + toiletPct * 0.2 + catPct * 0.15);

    return {
      totalPeople: totalPeople,
      adults: adults,
      children: children,
      targetDays: targetDays,
      overallPct: overallPct,
      metrics: [
        {
          id: 'water',
          label: '飲料水',
          have: waterHave,
          target: waterTarget,
          unit: 'L',
          pct: waterPct,
          note: totalPeople + '人 × ' + targetDays + '日 × ' + waterRate + 'L',
        },
        {
          id: 'food',
          label: '非常食・食品',
          have: Math.round(mealHave),
          target: mealTarget,
          unit: '食',
          pct: mealPct,
          note: totalPeople + '人 × ' + targetDays + '日 × ' + mealRate + '食',
        },
        {
          id: 'toilet',
          label: '簡易トイレ',
          have: Math.round(toiletHave),
          target: toiletTarget,
          unit: '回分',
          pct: toiletPct,
          note: totalPeople + '人 × ' + targetDays + '日 × ' + toiletRate + '回',
        },
        {
          id: 'category',
          label: 'カテゴリ網羅',
          have: catCount,
          target: catTotal,
          unit: '種',
          pct: catPct,
          note: '全6カテゴリの有効在庫カバー',
        },
      ],
    };
  };

  /**
   * ブラウザ上で画像をリサイズ・JPEG圧縮して DataURL とサイズを返す
   */
  Bousai.compressImageFile = function (file, maxEdge, quality) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type)) {
        reject(new Error('画像ファイル（PNG/JPG/WebP）を選択してください'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = function () {
        reject(new Error('画像の読み込みに失敗しました'));
      };
      reader.onload = function () {
        const img = new Image();
        img.onerror = function () {
          reject(new Error('画像をデコードできませんでした'));
        };
        img.onload = function () {
          const limit = maxEdge || 1600;
          let w = img.naturalWidth;
          let h = img.naturalHeight;
          if (w > limit || h > limit) {
            if (w >= h) {
              h = Math.round((h * limit) / w);
              w = limit;
            } else {
              w = Math.round((w * limit) / h);
              h = limit;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const mime = 'image/jpeg';
          const dataUrl = canvas.toDataURL(mime, quality || 0.8);
          resolve({
            dataUrl: dataUrl,
            mimeType: mime,
            width: w,
            height: h,
            filename: (file.name || 'image').replace(/\.[^.]+$/, '') + '.jpg',
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  };

  Bousai.normalizeSettings = function (raw) {
    const def = Bousai.DEFAULT_SETTINGS;
    const s = Object.assign({}, def, raw || {});
    s.household_adults = Math.max(0, Number(s.household_adults) || 0);
    s.household_children = Math.max(0, Number(s.household_children) || 0);
    s.target_days = Math.max(1, Number(s.target_days) || 7);
    s.water_per_person_day = Math.max(1, Number(s.water_per_person_day) || 3);
    s.meals_per_person_day = Math.max(1, Number(s.meals_per_person_day) || 3);
    s.toilets_per_person_day = Math.max(1, Number(s.toilets_per_person_day) || 5);
    s.members = Bousai.parseJsonSafe(s.members, def.members);
    if (!Array.isArray(s.members) || s.members.length === 0) s.members = def.members.slice();
    s.floorplan_blocks = Bousai.parseJsonSafe(s.floorplan_blocks, def.floorplan_blocks);
    if (!Array.isArray(s.floorplan_blocks)) s.floorplan_blocks = def.floorplan_blocks.slice();
    s.floorplan_mode = s.floorplan_mode === 'image' ? 'image' : 'blocks';
    s.passcode_enabled = s.passcode_enabled === true || String(s.passcode_enabled) === 'true';
    s.app_title = String(s.app_title || def.app_title);
    return s;
  };
})(window);
