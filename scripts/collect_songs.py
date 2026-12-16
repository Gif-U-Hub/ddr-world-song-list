#!/usr/bin/env python3
"""DDR WORLD 楽曲データ収集スクリプト

BEMANIWiki 2nd の DanceDanceRevolution WORLD「新曲リスト」「旧曲リスト」
ページを取得し、表を解析して data/songs.json と data/songs.csv を生成する。

取得元（出典）: BEMANIWiki 2nd
  - DanceDanceRevolution WORLD/新曲リスト
  - DanceDanceRevolution WORLD/旧曲リスト
  （https://bemaniwiki.com/ の各ページ）

Python 標準ライブラリのみを使用する（urllib + html.parser）。
非公式のファンデータであり、KONAMI とは無関係。
"""

import argparse
import csv
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path

def page_url(page_name):
    # スラッシュを含むページ名は %2F 形式でないとサーバー側で
    # ページ名の解釈が壊れることがあるため、全体を quote する
    return ("https://bemaniwiki.com/index.php?cmd=read&page="
            + urllib.parse.quote(page_name, safe=""))


SOURCES = [
    {
        "kind": "new",
        "label": "新曲リスト",
        "url": page_url("DanceDanceRevolution WORLD/新曲リスト"),
    },
    {
        "kind": "old",
        "label": "旧曲リスト",
        "url": page_url("DanceDanceRevolution WORLD/旧曲リスト"),
    },
]

USER_AGENT = "ddr-world-song-list collector (unofficial fan data; contact via GitHub repo)"

# 筐体のバージョンフィルター区分（新しい順）
VERSION_ORDER = [
    "WORLD",
    "A3",
    "A20～A20 PLUS",
    "A",
    "2013～2014",
    "X～X3 VS 2ndMIX",
    "SuperNOVA～SuperNOVA2",
    "MAX～EXTREME",
    "1st～5thMIX",
]

SP_KEYS = ["beginner", "basic", "difficult", "expert", "challenge"]
DP_KEYS = ["basic", "difficult", "expert", "challenge"]

# テキストを無視するタグ（脚注マーカー・打ち消し線の旧表記など）
SKIP_TAGS = {"sup", "s", "del", "strike", "script", "style"}


class TableParser(HTMLParser):
    """HTML 中の全テーブルの行・セル（テキストと colspan）を収集する。

    rowspan で縦に結合されたセルは、後続行にも同じテキストを補完する。
    """

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows = []  # list of list of (text, colspan)
        self._row = None
        self._cell = None
        self._colspan = 1
        self._rowspan = 1
        self._skip_depth = 0
        self._pending = {}  # 列index -> [text, 残り行数]

    def handle_starttag(self, tag, attrs):
        if tag in SKIP_TAGS:
            self._skip_depth += 1
        elif tag == "tr":
            self._row = []
        elif tag in ("td", "th") and self._row is not None:
            self._cell = []
            self._colspan = 1
            self._rowspan = 1
            for name, value in attrs:
                if name == "colspan" and value and value.isdigit():
                    self._colspan = int(value)
                elif name == "rowspan" and value and value.isdigit():
                    self._rowspan = int(value)
        elif tag == "br" and self._cell is not None and self._skip_depth == 0:
            self._cell.append(" ")

    def handle_endtag(self, tag):
        if tag in SKIP_TAGS:
            if self._skip_depth > 0:
                self._skip_depth -= 1
        elif tag in ("td", "th") and self._cell is not None and self._row is not None:
            text = normalize_text("".join(self._cell))
            self._row.append((text, self._colspan, self._rowspan))
            self._cell = None
        elif tag == "tr" and self._row is not None:
            if self._row:
                self.rows.append(self._apply_rowspan(self._row))
            self._row = None

    def _apply_rowspan(self, raw_row):
        """rowspan の持ち越しセルを補完し、(text, colspan) の行にする。"""
        result = []
        col = 0
        cells = list(raw_row)
        while cells or col in self._pending:
            if col in self._pending:
                text, remaining = self._pending[col]
                result.append((text, 1))
                if remaining <= 1:
                    del self._pending[col]
                else:
                    self._pending[col][1] = remaining - 1
                col += 1
            elif cells:
                text, colspan, rowspan = cells.pop(0)
                result.append((text, colspan))
                if rowspan > 1:
                    for c in range(col, col + colspan):
                        self._pending[c] = [text, rowspan - 1]
                col += colspan
            else:
                break
        return result

    def handle_data(self, data):
        if self._cell is not None and self._skip_depth == 0:
            self._cell.append(data)


def normalize_text(text):
    text = text.replace("\u200b", "").replace("\ufeff", "")
    return re.sub(r"\s+", " ", text).strip()


def fetch(url, expect_title_part="リスト", attempts=4):
    """ページを取得する。

    BEMANIWiki 側で間欠的にページ名の解釈が壊れ、存在しないページの
    編集画面が返ることがあるため、タイトルを検証してリトライする。
    """
    last_error = None
    for attempt in range(attempts):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=60) as res:
                raw = res.read()
                charset = res.headers.get_content_charset() or "utf-8"
            html = raw.decode(charset, errors="replace")
            m = re.search(r"<title>(.*?)</title>", html)
            title = m.group(1) if m else ""
            if expect_title_part in title and "の編集" not in title:
                return html
            last_error = RuntimeError(f"想定外のページが返りました: {title!r}")
        except Exception as e:  # ネットワークエラー等もリトライ対象
            last_error = e
        if attempt < attempts - 1:
            time.sleep(3)
    raise RuntimeError(f"取得に失敗しました: {url} ({last_error})")


def expand_row(row):
    """colspan を展開してセルテキストのリストにする。"""
    cells = []
    for text, colspan in row:
        cells.extend([text] * colspan)
    return cells


def parse_level(text):
    """難易度セルからレベル（整数）を取り出す。無ければ None。

    ショックアロー譜面は "[SA] 12" のように表記される。
    """
    m = re.search(r"(\d{1,2})\s*$", text)
    if m:
        return int(m.group(1))
    return None


def is_level_cell(text):
    return (text in ("", "-", "－", "—", "–")
            or re.match(r"^(\[SA\]\s*)?\d{1,2}$", text) is not None)


def parse_bpm(text):
    """BPM セルから (表示文字列, 最小, 最大) を返す。

    表記ゆれの例:
      "164" / "170-184"          通常
      "[104] 208"                先頭の [] はコアBPM、後ろが表示BPM
      "118 (29.412-118)"         括弧内は実測の詳細値
      "(38-)58-144"              括弧内は補足
      "※"                        非公開・変動（最小・最大は None）
    """
    cleaned = re.sub(r"\[[^\]]*\]", "", text)      # [コアBPM] を除去
    cleaned = re.sub(r"\([^)]*\)", "", cleaned)    # (詳細値) を除去
    cleaned = cleaned.replace("ｰ", "-")
    display = re.sub(r"\s+", "", cleaned)
    nums = [int(n) for n in re.findall(r"\d+", display)]
    if not nums:
        return display, None, None
    return display, min(nums), max(nums)


def clean_section_name(text):
    name = text.replace("▲", " ").replace("▼", " ")
    return normalize_text(name)


def version_category(section_name):
    """旧曲リストのセクション名を筐体のバージョン区分に対応付ける。"""
    s = section_name
    if "A3" in s:
        return "A3"
    if "A20" in s:
        return "A20～A20 PLUS"
    if re.search(r"DanceDanceRevolution A$", s) or s.endswith(" DDR A"):
        return "A"
    if "2013" in s or "2014" in s:
        return "2013～2014"
    # "DDRMAX2" が "X2" を含むため、MAX 系を X 系より先に判定する
    if "EXTREME" in s or "MAX" in s:
        return "MAX～EXTREME"
    if "SuperNOVA" in s:
        return "SuperNOVA～SuperNOVA2"
    if "X3" in s or "X2" in s or re.search(r"DDR X$", s):
        return "X～X3 VS 2ndMIX"
    if re.search(r"(1st|2ndMIX|3rdMIX|4thMIX|5thMIX)", s):
        return "1st～5thMIX"
    return None


def parse_page(html, kind):
    """1ページ分の HTML から楽曲レコードのリストを作る。"""
    parser = TableParser()
    parser.feed(html)

    # 新曲: 日付|分類|曲名|アーティスト|出典|BPM|Mv|SP×5|DP×4 = 16列
    #       （日付列の無い表は15列）
    # 旧曲:     分類|曲名|アーティスト|出典|BPM|Mv|SP×5|DP×4 = 15列
    songs = []
    section = None
    last_date = ""

    for row in parser.rows:
        # セクション見出し行（1セルが全列にまたがる）
        if len(row) == 1 and row[0][1] >= 10:
            name = clean_section_name(row[0][0])
            if kind == "old":
                if version_category(name):
                    section = name
            else:
                section = name
            continue

        cells = expand_row(row)
        if kind == "new" and len(cells) == 16:
            offset = 1
        elif len(cells) == 15:
            offset = 0
        else:
            continue

        title = cells[offset + 1]
        artist = cells[offset + 2]
        source = cells[offset + 3]
        bpm_text = cells[offset + 4]
        bpm = parse_bpm(bpm_text)
        level_cells = cells[offset + 6: offset + 15]

        if not title or title == "曲名":
            continue
        if not re.match(r"^[\d\-~～※\[\]().\sｰ]+$", bpm_text):
            continue
        if not all(is_level_cell(c) for c in level_cells):
            continue
        # レベルが1つも無い行は楽曲行ではないとみなす
        levels = [parse_level(c) for c in level_cells]
        if all(lv is None for lv in levels):
            continue

        if kind == "new":
            if offset == 1:
                date = cells[0]
                if date in ("", "~", "～", "〃"):
                    date = last_date
                else:
                    last_date = date
            else:
                date = ""
            version = "WORLD"
            version_detail = "WORLD"
            release_date = date
        else:
            if section is None:
                continue
            version = version_category(section)
            version_detail = section
            release_date = ""

        songs.append({
            "title": title,
            "artist": artist,
            "version": version,
            "version_detail": version_detail,
            "source": source,
            "bpm": bpm[0],
            "bpm_min": bpm[1],
            "bpm_max": bpm[2],
            "sp": dict(zip(SP_KEYS, levels[:5])),
            "dp": dict(zip(DP_KEYS, levels[5:])),
            "category": cells[offset],
            "release_date": release_date,
            # 新曲リストの「追加譜面」セクションは既存曲への譜面追加であり
            # 新曲ではないため、後段で重複判定に使う（出力には含めない）
            "_additional": bool(kind == "new" and section and "追加譜面" in section),
        })

    return songs


def collect():
    all_songs = []
    for src in SOURCES:
        print(f"取得中: {src['label']} {src['url']}", file=sys.stderr)
        html = fetch(src["url"])
        songs = parse_page(html, src["kind"])
        print(f"  {src['label']}: {len(songs)} 曲", file=sys.stderr)
        if not songs:
            raise RuntimeError(f"{src['label']} から楽曲を1曲も取得できませんでした")
        all_songs.extend(songs)

    # 「追加譜面」セクションの曲は既存曲がほとんどなので、
    # 他のセクション・旧曲リストに無い曲だけを取り込む
    base = [s for s in all_songs if not s["_additional"]]
    additional = [s for s in all_songs if s["_additional"]]
    base_keys = {(s["title"], s["artist"]) for s in base}
    revived = [s for s in additional
               if (s["title"], s["artist"]) not in base_keys]
    if additional:
        print(f"追加譜面 {len(additional)} 件中、他に無い {len(revived)} 曲を取り込み",
              file=sys.stderr)
    all_songs = base + revived
    for song in all_songs:
        del song["_additional"]

    # 完全な重複（曲名・アーティスト・収録バージョン詳細が同じ）を除去
    seen = set()
    unique = []
    for song in all_songs:
        key = (song["title"], song["artist"], song["version_detail"])
        if key in seen:
            continue
        seen.add(key)
        unique.append(song)
    removed = len(all_songs) - len(unique)
    if removed:
        print(f"重複を {removed} 件除去", file=sys.stderr)

    order = {v: i for i, v in enumerate(VERSION_ORDER)}
    unique.sort(key=lambda s: (order.get(s["version"], 99), s["title"]))
    return unique


def write_outputs(songs, out_dir):
    out_dir.mkdir(parents=True, exist_ok=True)
    jst = timezone(timedelta(hours=9))
    payload = {
        "generated_at": datetime.now(jst).isoformat(timespec="seconds"),
        "sources": [s["url"] for s in SOURCES],
        "count": len(songs),
        "songs": songs,
    }
    json_path = out_dir / "songs.json"
    # 検索ページがモバイル回線で読み込むため、空白なしのコンパクト形式にする
    json_path.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    csv_path = out_dir / "songs.csv"
    fields = [
        "title", "artist", "version", "version_detail", "source",
        "bpm", "bpm_min", "bpm_max",
        "sp_beginner", "sp_basic", "sp_difficult", "sp_expert", "sp_challenge",
        "dp_basic", "dp_difficult", "dp_expert", "dp_challenge",
        "category", "release_date",
    ]
    with csv_path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        for s in songs:
            row = {k: s[k] for k in
                   ("title", "artist", "version", "version_detail", "source",
                    "bpm", "bpm_min", "bpm_max", "category", "release_date")}
            for key in SP_KEYS:
                row[f"sp_{key}"] = s["sp"][key] if s["sp"][key] is not None else ""
            for key in DP_KEYS:
                row[f"dp_{key}"] = s["dp"][key] if s["dp"][key] is not None else ""
            writer.writerow(row)

    return json_path, csv_path


def main():
    repo_root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser(description="DDR WORLD 楽曲データを収集する")
    ap.add_argument("--out-dir", type=Path, default=repo_root / "data",
                    help="出力先ディレクトリ（デフォルト: リポジトリの data/）")
    args = ap.parse_args()

    songs = collect()
    json_path, csv_path = write_outputs(songs, args.out_dir)

    counts = {}
    for s in songs:
        counts[s["version"]] = counts.get(s["version"], 0) + 1
    print(f"合計 {len(songs)} 曲")
    for v in VERSION_ORDER:
        if v in counts:
            print(f"  {v}: {counts[v]}")
    print(f"書き出し: {json_path}")
    print(f"書き出し: {csv_path}")


if __name__ == "__main__":
    main()
