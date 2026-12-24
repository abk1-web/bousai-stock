/**
 * 定数定義・カテゴリ・アイコンSVG
 */
(function (global) {
  const Bousai = (global.Bousai = global.Bousai || {});

  Bousai.STORAGE_KEYS = {
    API_URL: 'bousai_api_url',
    PASSCODE: 'bousai_passcode',
    CURRENT_ACTOR: 'bousai_current_actor',
    LAST_SYNC_AT: 'bousai_last_sync_at',
    MODE: 'bousai_mode', // 'mock' | 'cloud'
  };

  Bousai.CATEGORIES = [
    { id: '水・飲料', label: '水・飲料', color: '#1b7a9e', bg: '#e8f4f8', icon: 'water' },
    { id: '食品', label: '食品', color: '#c46a1c', bg: '#fdf1e6', icon: 'food' },
    { id: '救急用品', label: '救急用品', color: '#c6362f', bg: '#fdeceb', icon: 'firstaid' },
    { id: '衛生・トイレ', label: '衛生・トイレ', color: '#5c55a5', bg: '#efedf9', icon: 'hygiene' },
    { id: '電源・ライト', label: '電源・ライト', color: '#9f7600', bg: '#fcf6e0', icon: 'power' },
    { id: '防災グッズ・その他', label: '防災グッズ・その他', color: '#1b6b68', bg: '#e7f2f1', icon: 'kit' },
  ];

  Bousai.CATEGORY_MAP = Bousai.CATEGORIES.reduce(function (acc, c) {
    acc[c.id] = c;
    return acc;
  }, {});

  Bousai.CARRY_TYPES = [
    '在宅避難用',
    '一次持ち出し',
    '二次持ち出し',
    '車載・その他',
  ];

  Bousai.COMMON_UNITS = [
    '個', '本', '食', 'ケース', 'L', '回分', '袋', '缶', '箱', 'パック', 'セット', '台', '枚', '巻', '式',
  ];

  Bousai.ROOM_COLORS = [
    { label: 'セージ', value: '#e8f2f1' },
    { label: 'ベージュ', value: '#f5efe6' },
    { label: 'ブルーグレー', value: '#e9f0f7' },
    { label: 'ローズ', value: '#f6ecec' },
    { label: 'オリーブ', value: '#eff4e8' },
    { label: 'ラベンダー', value: '#f0edf6' },
    { label: 'サンド', value: '#f2f2ef' },
  ];

  Bousai.DEFAULT_BLOCKS = [
    { id: 'r1', name: 'LDK・キッチン', x: 4, y: 6, w: 54, h: 48, color: '#e8f2f1' },
    { id: 'r2', name: '玄関・廊下', x: 60, y: 6, w: 36, h: 24, color: '#f5efe6' },
    { id: 'r3', name: '洗面・トイレ', x: 60, y: 33, w: 36, h: 21, color: '#e9f0f7' },
    { id: 'r4', name: '主寝室', x: 4, y: 58, w: 38, h: 35, color: '#e9f0f7' },
    { id: 'r5', name: '納戸・収納', x: 44, y: 58, w: 24, h: 35, color: '#f6ecec' },
    { id: 'r6', name: '子ども部屋', x: 70, y: 58, w: 26, h: 35, color: '#eff4e8' },
  ];

  Bousai.DEFAULT_SETTINGS = {
    household_adults: 2,
    household_children: 2,
    target_days: 7,
    members: ['パパ', 'ママ', '長男', '長女'],
    floorplan_mode: 'blocks', // 'blocks' | 'image'
    floorplan_url: '',
    floorplan_file_id: '',
    floorplan_blocks: Bousai.DEFAULT_BLOCKS,
    water_per_person_day: 3,
    meals_per_person_day: 3,
    toilets_per_person_day: 5,
    app_title: 'わが家の防災備蓄',
    passcode_enabled: false,
  };

  const ICON_PATHS = {
    water: '<path d="M12 2.7c0 0-6.5 7.4-6.5 11.8a6.5 6.5 0 0 0 13 0C18.5 10.1 12 2.7 12 2.7z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
    food: '<path d="M4 11h16M5.5 11a6.5 6.5 0 0 0 13 0M8 20h8M12 17.5V20M9 7.5c0-1.5 1.2-2 1.2-3.5M14 7.5c0-1.5 1.2-2 1.2-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    firstaid: '<rect x="3.5" y="6" width="17" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9 6V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V6M12 10v6M9 13h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    hygiene: '<path d="M7 4h10l1 7H6L7 4zM8 11v2a4 4 0 0 0 8 0v-2M9 20h6M12 17v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    power: '<path d="M13 2 4.5 13H11l-1 9 8.5-11H12l1-9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    kit: '<path d="M5 9.5a7 7 0 0 1 14 0V18a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V9.5z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9 5.5a3 3 0 0 1 6 0M9 14h6M12 11v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    home: '<path d="M3.5 10.5 12 3.5l8.5 7V19a1.5 1.5 0 0 1-1.5 1.5h-4.5v-5.5h-5v5.5H5A1.5 1.5 0 0 1 3.5 19v-8.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    box: '<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5v-9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    map: '<path d="M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5-5.5 2.5V6.5zM9 4v13.5M15 6.5V20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    cart: '<circle cx="9.5" cy="19.5" r="1.4" fill="currentColor"/><circle cx="17.5" cy="19.5" r="1.4" fill="currentColor"/><path d="M3 4.5h2.2l2 10.5h11.2l1.8-7.5H6.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    settings: '<circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
    sync: '<path d="M20 12a8 8 0 0 1-13.66 5.66L4 15.5M4 12A8 8 0 0 1 17.66 6.34L20 8.5M20 4v4.5h-4.5M4 20v-4.5h4.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    plus: '<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    minus: '<path d="M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    pin: '<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 1 1 13 0c0 4.8-6.5 11-6.5 11z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.4" fill="currentColor"/>',
    user: '<circle cx="12" cy="8.5" r="3.8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    alert: '<path d="M12 3.5 2.8 19.5h18.4L12 3.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 10v4.2M12 17.2v.1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    check: '<path d="m4.5 12.5 5 5L19.5 7.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>',
    trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M7 7l1 13h8l1-13M10 11v5M14 11v5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    edit: '<path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3zM14 7.5l3 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    print: '<path d="M7 9V4h10v5M7 17H4.5a1.5 1.5 0 0 1-1.5-1.5v-5A1.5 1.5 0 0 1 4.5 9h15a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H17M7 14h10v6H7v-6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    download: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M4.5 19.5h15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    upload: '<path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M4.5 19.5h15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    search: '<circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
    share: '<circle cx="18" cy="5.5" r="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="6" cy="12" r="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="18" cy="18.5" r="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m8.2 10.7 7.6-4M8.2 13.3l7.6 4" fill="none" stroke="currentColor" stroke-width="1.7"/>',
    camera: '<path d="M4 8.5A2 2 0 0 1 6 6.5h2l1.5-2h5l1.5 2h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="13" r="3.4" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    close: '<path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    clock: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.5v5l3.2 1.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  };

  Bousai.icon = function (name, className) {
    const path = ICON_PATHS[name] || ICON_PATHS.box;
    const cls = className ? ' ' + className : '';
    return '<svg class="icon' + cls + '" viewBox="0 0 24 24" aria-hidden="true">' + path + '</svg>';
  };
})(window);
