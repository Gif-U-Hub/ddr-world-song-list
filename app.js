"use strict";

// DDR WORLD 楽曲リスト検索ページ
// data/songs.json を読み込み、筐体と同じ区分のフィルター重ねがけで絞り込む。
// 画像は使わない（モバイル通信量配慮）。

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

const RENDER_LIMIT = 200;

const state = {
  songs: [],
  text: "",
  initial: new Set(),
  level: new Set(),
  difficulty: new Set(),
  version: new Set(),
  bpm: new Set(), // BPM_BANDS の index
  mode: "sp",
};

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

function levelText(charts, keys) {
  return keys.map((k) => (charts[k] == null ? "-" : charts[k])).join("/");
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

    const title = document.createElement("span");
    title.className = "song-title";
    title.textContent = song.title;
    li.appendChild(title);

    const artist = document.createElement("span");
    artist.className = "song-artist";
    artist.textContent = ` / ${song.artist}`;
    li.appendChild(artist);

    const detail = document.createElement("div");
    detail.className = "song-detail";
    const sp = levelText(song.sp,
      ["beginner", "basic", "difficult", "expert", "challenge"]);
    const dp = levelText(song.dp,
      ["basic", "difficult", "expert", "challenge"]);
    detail.textContent =
      `${song.version_detail} | BPM ${song.bpm || "?"} | SP ${sp} | DP ${dp}`;
    li.appendChild(detail);

    frag.appendChild(li);
  }
  ul.appendChild(frag);

  document.getElementById("more-note").textContent =
    filtered.length > RENDER_LIMIT
      ? `先頭 ${RENDER_LIMIT} 曲を表示中（残り ${filtered.length - RENDER_LIMIT} 曲）。フィルターで絞り込んでください。`
      : "";
}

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
    document.querySelectorAll(".filters .chip.selected").forEach((btn) => {
      if (!btn.closest("#mode-toggle")) btn.classList.remove("selected");
    });
    render();
  });
}

async function main() {
  initFilters();
  try {
    const res = await fetch("data/songs.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.songs = data.songs;
    const date = (data.generated_at || "").slice(0, 10);
    document.getElementById("meta").textContent =
      `全 ${data.count} 曲（${date} 時点）`;
    render();
  } catch (e) {
    document.getElementById("meta").textContent =
      "データの読み込みに失敗しました。ローカルで開く場合は簡易サーバー経由で開いてください（README参照）。";
    document.getElementById("count").textContent = "";
  }
}

main();
