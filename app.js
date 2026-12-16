"use strict";

// DDR WORLD 楽曲リスト検索ページ
// data/songs.json を読み込み、筐体と同じ区分のフィルター重ねがけで絞り込む。
// 曲タップで詳細（レベル表＋筐体での最速フィルター手順）を表示し、
// お気に入り（☆）は localStorage に保存する。
// 画像・外部CDN・外部フォントは使わない（モバイル通信量配慮）。

const INITIAL_GROUPS = [
  "ア行", "カ行", "サ行", "タ行", "ナ行", "ハ行", "マ行", "ヤ行", "ラ行", "ワ行",
  "A,B,C", "D,E,F", "G,H,I", "J,K,L", "M,N,O", "P,Q,R", "S,T,U", "V,W,X", "Y,Z",
  "OTHER",
];

const KANA_ROWS = {
  "ア行": "あいうえおぁぃぅぇぉアイウエオァィゥェォ",
  "カ行": "かきくけこがぎぐげごカキクケコガギグゲゴヵヶ",
  "サ行": "さしすせそざじずぜぞサシスセソザジズゼゾ",
  "タ行": "たちつてとだぢづでどっタチツテトダヂヅデドッ",
  "ナ行": "なにぬねのナニヌネノ",
  "ハ行": "はひふへほばびぶべぼぱぴぷぺぽハヒフヘホバビブベボパピプペポヴ",
  "マ行": "まみむめもマミムメモ",
  "ヤ行": "やゆよゃゅょヤユヨャュョ",
  "ラ行": "らりるれろラリルレロ",
  "ワ行": "わゐゑをんゎワヰヱヲンヮ",
};

const KANA_TO_ROW = {};
for (const [row, chars] of Object.entries(KANA_ROWS)) {
  for (const ch of chars) KANA_TO_ROW[ch] = row;
}

const VERSIONS = [
  "WORLD", "A3", "A20～A20 PLUS", "A", "2013～2014",
  "X～X3 VS 2ndMIX", "SuperNOVA～SuperNOVA2", "MAX～EXTREME", "1st～5thMIX",
];

// 筐体のBPMフィルター区分（最大BPMで判定。境界値は上の帯に入る）
const BPM_BANDS = [
  { label: "0-100", min: 0, max: 100 },
  { label: "100-120", min: 100, max: 120 },
  { label: "120-140", min: 120, max: 140 },
  { label: "140-160", min: 140, max: 160 },
  { label: "160-180", min: 160, max: 180 },
  { label: "180-200", min: 180, max: 200 },
  { label: "200-300", min: 200, max: 300 },
  { label: "300-", min: 300, max: Infinity },
];

const DIFFICULTIES = [
  { key: "beginner", label: "Beginner" },
  { key: "basic", label: "Basic" },
  { key: "difficult", label: "Difficult" },
  { key: "expert", label: "Expert" },
  { key: "challenge", label: "Challenge" },
];

const MODE_LABELS = { sp: "SINGLE", dp: "DOUBLE" };
const RENDER_LIMIT = 200;
const FAVORITES_KEY = "ddr-world-song-list:favorites:v1";

const state = {
  songs: [],
  text: "",
  initial: new Set(),
  level: new Set(),
  difficulty: new Set(),
  version: new Set(),
  bpm: new Set(), // BPM_BANDS の index
  mode: "sp",
  favOnly: false,
  favorites: new Set(),
  detailSong: null,
};

// ---- お気に入り ----

// 同名曲（カバー版など）を区別するため title+version+artist で同定する
function songId(song) {
  return [song.title, song.version, song.artist].join("\u0000");
}

function defaultStorage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch (e) {
    return null; // プライベートモード等で使えない場合
  }
}

function loadFavorites(storage) {
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store) return new Set();
  try {
    const raw = store.getItem(FAVORITES_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch (e) {
    return new Set();
  }
}

function saveFavorites(favorites, storage) {
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store) return;
  try {
    store.setItem(FAVORITES_KEY, JSON.stringify([...favorites]));
  } catch (e) {
    // 保存できなくても画面上の状態は維持する
  }
}

function isFavorite(song) {
  return state.favorites.has(songId(song));
}

function toggleFavorite(song, storage) {
  const id = songId(song);
  if (state.favorites.has(id)) {
    state.favorites.delete(id);
  } else {
    state.favorites.add(id);
  }
  saveFavorites(state.favorites, storage);
  return state.favorites.has(id);
}

// ---- フィルター ----

function initialGroup(title) {
  const ch = title.charAt(0);
  if (KANA_TO_ROW[ch]) return KANA_TO_ROW[ch];
  const upper = ch.toUpperCase();
  if (upper >= "A" && upper <= "Z") {
    const idx = Math.min(Math.floor((upper.charCodeAt(0) - 65) / 3), 8);
    return INITIAL_GROUPS[10 + idx];
  }
  // 漢字始まり・数字・記号などは OTHER（筐体では漢字の読みの行に入る場合がある）
  return "OTHER";
}

function normalize(str) {
  return str.normalize("NFKC").toLowerCase();
}

function matches(song) {
  if (state.favOnly && !isFavorite(song)) return false;
  if (state.text) {
    const q = normalize(state.text);
    if (!normalize(song.title).includes(q) &&
        !normalize(song.artist).includes(q)) {
      return false;
    }
  }
  if (state.initial.size && !state.initial.has(initialGroup(song.title))) {
    return false;
  }
  if (state.version.size && !state.version.has(song.version)) {
    return false;
  }
  if (state.bpm.size) {
    if (song.bpm_max == null) return false;
    let ok = false;
    for (const i of state.bpm) {
      const band = BPM_BANDS[i];
      if (song.bpm_max >= band.min && song.bpm_max < band.max) ok = true;
    }
    if (!ok) return false;
  }
  if (state.difficulty.size || state.level.size) {
    const charts = song[state.mode];
    const keys = state.difficulty.size
      ? [...state.difficulty].filter((k) => k in charts)
      : Object.keys(charts);
    const levels = keys.map((k) => charts[k]).filter((lv) => lv != null);
    if (state.difficulty.size && levels.length === 0) return false;
    if (state.level.size && !levels.some((lv) => state.level.has(lv))) {
      return false;
    }
  }
  return true;
}

// ---- 筐体での最速フィルター手順 ----

// 頭文字グループ×バージョンで絞った候補数と、
// さらに各難易度のLEVELフィルターを足した場合の候補数を実データで数える。
// LEVELの候補数は「そのモードのいずれかの譜面がそのLEVELである曲」の数
// （筐体でLEVELだけを指定した場合の絞り込みに対応）。
function recipeFor(song, songs) {
  const group = initialGroup(song.title);
  const base = songs.filter(
    (s) => initialGroup(s.title) === group && s.version === song.version);
  const modes = {};
  for (const mode of ["sp", "dp"]) {
    modes[mode] = DIFFICULTIES
      .filter((d) => song[mode][d.key] != null)
      .map((d) => {
        const level = song[mode][d.key];
        const count = base.filter((s) =>
          Object.values(s[mode]).some((lv) => lv === level)).length;
        return { difficulty: d.key, label: d.label, level, count };
      });
  }
  // おすすめ = 候補数が最少の組み合わせ。同数なら Expert > Difficult >
  // Challenge > Basic > Beginner の順に優先し、SINGLE を DOUBLE より優先。
  const pref = ["expert", "difficult", "challenge", "basic", "beginner"];
  let best = null;
  for (const mode of ["sp", "dp"]) {
    for (const entry of modes[mode]) {
      const cand = { mode, ...entry };
      if (!best || cand.count < best.count ||
          (cand.count === best.count && cand.mode === best.mode &&
           pref.indexOf(cand.difficulty) < pref.indexOf(best.difficulty))) {
        best = cand;
      }
    }
  }
  return { group, version: song.version, baseCount: base.length, modes, best };
}

// ---- 表示 ----

function levelBadge(difficultyKey, level) {
  const span = document.createElement("span");
  span.className = `lv-badge lv-${difficultyKey}` +
    (level == null ? " lv-none" : "");
  span.textContent = level == null ? "–" : String(level);
  const label = DIFFICULTIES.find((d) => d.key === difficultyKey).label;
  span.title = level == null ? `${label}: 譜面なし` : `${label}: LEVEL ${level}`;
  span.setAttribute("aria-label", span.title);
  return span;
}

function starButton(song, className) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = className;
  const sync = () => {
    const fav = isFavorite(song);
    btn.textContent = fav ? "★" : "☆";
    btn.classList.toggle("fav-on", fav);
    btn.setAttribute("aria-pressed", String(fav));
    btn.setAttribute("aria-label",
      fav ? `「${song.title}」をお気に入りから外す`
          : `「${song.title}」をお気に入りに登録する`);
  };
  sync();
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleFavorite(song);
    sync();
    updateFavOnlyLabel();
    if (state.detailSong === song) syncDetailFav();
    if (state.favOnly) render();
  });
  return btn;
}

function render() {
  const filtered = state.songs.filter(matches);
  document.getElementById("count").textContent =
    `候補 ${filtered.length} 曲`;

  const ul = document.getElementById("results");
  ul.textContent = "";
  const frag = document.createDocumentFragment();
  for (const song of filtered.slice(0, RENDER_LIMIT)) {
    const li = document.createElement("li");
    li.className = "song-row";
    li.setAttribute("role", "button");
    li.setAttribute("tabindex", "0");
    li.setAttribute("aria-label", `「${song.title}」の詳細を見る`);
    li.addEventListener("click", () => openDetail(song));
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openDetail(song);
      }
    });

    li.appendChild(starButton(song, "fav-btn"));

    const main = document.createElement("div");
    main.className = "song-main";

    const titleLine = document.createElement("div");
    titleLine.className = "song-title-line";
    const title = document.createElement("span");
    title.className = "song-title";
    title.textContent = song.title;
    titleLine.appendChild(title);
    const artist = document.createElement("span");
    artist.className = "song-artist";
    artist.textContent = ` / ${song.artist}`;
    titleLine.appendChild(artist);
    main.appendChild(titleLine);

    const meta = document.createElement("div");
    meta.className = "song-meta";
    const metaText = document.createElement("span");
    metaText.className = "song-meta-text";
    metaText.textContent =
      `${song.version_detail} | BPM ${song.bpm || "?"}`;
    meta.appendChild(metaText);
    const badges = document.createElement("span");
    badges.className = "lv-badges";
    for (const d of DIFFICULTIES) {
      if (state.mode === "dp" && d.key === "beginner") continue;
      badges.appendChild(levelBadge(d.key, song[state.mode][d.key]));
    }
    meta.appendChild(badges);
    main.appendChild(meta);

    li.appendChild(main);

    const chevron = document.createElement("span");
    chevron.className = "song-chevron";
    chevron.textContent = "›";
    chevron.setAttribute("aria-hidden", "true");
    li.appendChild(chevron);

    frag.appendChild(li);
  }
  ul.appendChild(frag);

  document.getElementById("more-note").textContent =
    filtered.length > RENDER_LIMIT
      ? `先頭 ${RENDER_LIMIT} 曲を表示中（残り ${filtered.length - RENDER_LIMIT} 曲）。フィルターで絞り込んでください。`
      : (state.favOnly && filtered.length === 0
          ? "お気に入りはまだありません。一覧の☆をタップすると登録できます。"
          : "");
}

function updateFavOnlyLabel() {
  const btn = document.getElementById("fav-only");
  btn.textContent = `☆ お気に入りのみ（${state.favorites.size}）`;
  btn.classList.toggle("selected", state.favOnly);
  btn.setAttribute("aria-pressed", String(state.favOnly));
}

// ---- 詳細表示 ----

function syncDetailFav() {
  const btn = document.getElementById("detail-fav");
  const fav = state.detailSong && isFavorite(state.detailSong);
  btn.textContent = fav ? "★" : "☆";
  btn.classList.toggle("fav-on", Boolean(fav));
  btn.setAttribute("aria-pressed", String(Boolean(fav)));
}

function openDetail(song) {
  state.detailSong = song;
  document.getElementById("detail-title").textContent = song.title;
  document.getElementById("detail-artist").textContent = song.artist;
  syncDetailFav();

  const meta = document.getElementById("detail-meta");
  meta.textContent = "";
  const rows = [
    ["収録バージョン", song.version_detail],
    ["BPM", song.bpm || "不明"],
  ];
  if (song.source) rows.push(["出典・備考", song.source]);
  if (song.release_date) rows.push(["収録日", song.release_date]);
  for (const [term, value] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    dd.textContent = value;
    meta.appendChild(dt);
    meta.appendChild(dd);
  }

  const levels = document.getElementById("detail-levels");
  levels.textContent = "";
  for (const mode of ["sp", "dp"]) {
    const row = document.createElement("div");
    row.className = "detail-level-row";
    const modeLabel = document.createElement("span");
    modeLabel.className = "detail-mode-label";
    modeLabel.textContent = MODE_LABELS[mode];
    row.appendChild(modeLabel);
    for (const d of DIFFICULTIES) {
      if (mode === "dp" && d.key === "beginner") continue;
      const cell = document.createElement("span");
      cell.className = "detail-level-cell";
      cell.appendChild(levelBadge(d.key, song[mode][d.key]));
      const name = document.createElement("span");
      name.className = "detail-diff-name";
      name.textContent = d.label;
      cell.appendChild(name);
      row.appendChild(cell);
    }
    levels.appendChild(row);
  }

  const recipe = recipeFor(song, state.songs);
  const box = document.getElementById("detail-recipe");
  box.textContent = "";

  const step1 = document.createElement("p");
  step1.className = "recipe-step";
  step1.textContent =
    `1. 曲名フィルター「${recipe.group}」× バージョン「${recipe.version}」` +
    ` → ${recipe.baseCount} 曲`;
  box.appendChild(step1);

  if (recipe.best) {
    const best = document.createElement("p");
    best.className = "recipe-best";
    best.textContent =
      `おすすめ: さらに LEVEL ${recipe.best.level}（${MODE_LABELS[recipe.best.mode]} ` +
      `${recipe.best.label}）を足す → ${recipe.best.count} 曲`;
    box.appendChild(best);
  }

  const step2 = document.createElement("p");
  step2.className = "recipe-step";
  step2.textContent = "2. LEVELフィルターを追加した場合の候補数:";
  box.appendChild(step2);

  for (const mode of ["sp", "dp"]) {
    if (!recipe.modes[mode].length) continue;
    const line = document.createElement("div");
    line.className = "recipe-mode";
    const modeLabel = document.createElement("span");
    modeLabel.className = "detail-mode-label";
    modeLabel.textContent = MODE_LABELS[mode];
    line.appendChild(modeLabel);
    const parts = recipe.modes[mode].map((e) =>
      `${e.label} ${e.level} → ${e.count}曲`);
    const text = document.createElement("span");
    text.textContent = parts.join(" / ");
    line.appendChild(text);
    box.appendChild(line);
  }

  if (recipe.group === "OTHER") {
    const note = document.createElement("p");
    note.className = "recipe-note";
    note.textContent =
      "※ 漢字始まりの曲名は筐体では読みの行に入る場合があります。";
    box.appendChild(note);
  }

  document.getElementById("detail-overlay").hidden = false;
  document.body.classList.add("detail-open");
  document.getElementById("detail-close").focus();
}

function closeDetail() {
  document.getElementById("detail-overlay").hidden = true;
  document.body.classList.remove("detail-open");
  state.detailSong = null;
}

function initDetail() {
  const overlay = document.getElementById("detail-overlay");
  document.getElementById("detail-close")
    .addEventListener("click", closeDetail);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeDetail();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !overlay.hidden) closeDetail();
  });
  document.getElementById("detail-fav").addEventListener("click", () => {
    if (!state.detailSong) return;
    toggleFavorite(state.detailSong);
    syncDetailFav();
    updateFavOnlyLabel();
    render(); // 一覧側の☆とお気に入り絞り込みに反映
  });
}

// ---- フィルター初期化 ----

function makeChips(containerId, items, set, valueOf) {
  const container = document.getElementById(containerId);
  for (const item of items) {
    const value = valueOf(item);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.textContent = typeof item === "string" ? item : item.label;
    btn.addEventListener("click", () => {
      if (set.has(value)) {
        set.delete(value);
        btn.classList.remove("selected");
      } else {
        set.add(value);
        btn.classList.add("selected");
      }
      render();
    });
    container.appendChild(btn);
  }
}

function initFilters() {
  makeChips("filter-initial", INITIAL_GROUPS, state.initial, (v) => v);
  makeChips("filter-level",
    Array.from({ length: 19 }, (_, i) => String(i + 1)),
    state.level, (v) => Number(v));
  makeChips("filter-difficulty", DIFFICULTIES, state.difficulty, (d) => d.key);
  makeChips("filter-version", VERSIONS, state.version, (v) => v);
  makeChips("filter-bpm", BPM_BANDS, state.bpm,
    (band) => BPM_BANDS.indexOf(band));

  document.querySelectorAll("#mode-toggle .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.mode = btn.dataset.mode;
      document.querySelectorAll("#mode-toggle .chip").forEach((b) =>
        b.classList.toggle("selected", b === btn));
      render();
    });
  });

  document.getElementById("fav-only").addEventListener("click", () => {
    state.favOnly = !state.favOnly;
    updateFavOnlyLabel();
    render();
  });

  document.getElementById("text-search").addEventListener("input", (e) => {
    state.text = e.target.value.trim();
    render();
  });

  document.getElementById("clear-all").addEventListener("click", () => {
    state.text = "";
    document.getElementById("text-search").value = "";
    for (const set of [state.initial, state.level, state.difficulty,
                       state.version, state.bpm]) {
      set.clear();
    }
    state.favOnly = false;
    updateFavOnlyLabel();
    document.querySelectorAll(".filters .chip.selected").forEach((btn) => {
      if (!btn.closest("#mode-toggle")) btn.classList.remove("selected");
    });
    render();
  });
}

async function main() {
  state.favorites = loadFavorites();
  initFilters();
  initDetail();
  updateFavOnlyLabel();
  try {
    const res = await fetch("data/songs.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.songs = data.songs;
    const date = (data.generated_at || "").slice(0, 10);
    document.getElementById("meta").textContent =
      `全 ${data.count} 曲（${date} 時点）・曲をタップすると詳細と筐体フィルター手順を表示`;
    render();
  } catch (e) {
    document.getElementById("meta").textContent =
      "データの読み込みに失敗しました。ローカルで開く場合は簡易サーバー経由で開いてください（README参照）。";
    document.getElementById("count").textContent = "";
  }
}

if (typeof document !== "undefined") {
  main();
}

// Nodeでのロジック検証用
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    state, initialGroup, matches, recipeFor,
    songId, loadFavorites, saveFavorites, toggleFavorite, isFavorite,
    FAVORITES_KEY,
  };
}
