# DDR WORLD 楽曲リスト

DanceDanceRevolution WORLD の全収録曲を、曲名・アーティスト・難易度レベル・
BPM・収録バージョンで検索・絞り込みできる静的ページと、そのデータ収集
スクリプトです。

筐体の選曲は60秒しかなく、曲名の頭文字フィルターだけでは候補が多すぎる
ため、「頭文字 × LEVEL × バージョン」などのフィルターの組み合わせを
事前に確認できるように作りました。フィルター区分は筐体と同じです。

- 曲名: ア行〜ワ行 / A,B,C / D,E,F / … / Y,Z / OTHER
- LEVEL: 1〜19
- 難易度: Beginner / Basic / Difficult / Expert / Challenge（SINGLE / DOUBLE 切替）
- バージョン: WORLD / A3 / A20～A20 PLUS / A / 2013～2014 /
  X～X3 VS 2ndMIX / SuperNOVA～SuperNOVA2 / MAX～EXTREME / 1st～5thMIX
- BPM: 最大BPMで判定する帯（0-100 / 100-120 / … / 300-）

画像は一切使っていません（モバイル回線での通信量配慮）。

## 使い方

GitHub Pages に置くか、ローカルで簡易サーバーを立てて開いてください。

```sh
python3 -m http.server 8000
# ブラウザで http://localhost:8000/ を開く
```

`index.html` をファイルとして直接開くと、ブラウザの制限で
`data/songs.json` を読み込めません。

## データ項目

`data/songs.json`（検索ページ用）と `data/songs.csv`（表計算用）に
同じ内容が入っています。

| 項目 | 内容 |
|---|---|
| `title` | 曲名 |
| `artist` | アーティスト |
| `version` | 筐体のバージョンフィルター区分（WORLD / A3 / …） |
| `version_detail` | 初収録バージョン名（DDR EXTREME / DanceDanceRevolution A3 など） |
| `source` | 出典表記（他機種名・アルバム名など、Wiki の「出典」列） |
| `bpm` | 表示BPM（"164" / "170-184" / "※" など） |
| `bpm_min` / `bpm_max` | BPM の最小・最大（不明な曲は null） |
| `sp` | SINGLE のレベル（beginner / basic / difficult / expert / challenge、無い譜面は null） |
| `dp` | DOUBLE のレベル（basic / difficult / expert / challenge） |
| `category` | Wiki の分類記号（版 / SEC / EX など） |
| `release_date` | 配信日（新曲のみ。複数日付が併記される場合あり） |

## データ収集方法

取得元は BEMANIWiki 2nd の以下の2ページです。

- DanceDanceRevolution WORLD/新曲リスト
- DanceDanceRevolution WORLD/旧曲リスト

`scripts/collect_songs.py` がこの2ページを取得し、表を解析して
`data/songs.json` と `data/songs.csv` を生成します。
Python 標準ライブラリのみで動きます（外部依存なし）。

```sh
python3 scripts/collect_songs.py
```

解析時の注意点（スクリプト側で吸収しています）:

- HTMLエンティティ・脚注マーカー・打ち消し線の旧表記を除去
  （DECO*27 のような表記は保持）
- rowspan で縦結合されたセルの補完
- BPM の表記ゆれ（`[104] 208` のコアBPM併記、`118 (29.412-118)` の
  詳細値併記、`※` の非公開など）
- ショックアロー譜面の `[SA] 12` 形式のレベル
- 新曲リストの「追加譜面」セクションは既存曲への譜面追加なので、
  他に存在しない曲だけを取り込む
- BEMANIWiki 側で間欠的にページ名の解釈が壊れて編集画面が返ることが
  あるため、タイトルを検証してリトライする

## 更新方法

新曲が追加されたら `python3 scripts/collect_songs.py` を再実行して
`data/` の差分をコミットしてください。取得元 Wiki の編集者が新曲を
追加した後に反映されるため、公式の追加直後は少し遅れることがあります。

## 既知の制限

- 漢字で始まる曲名は読みが分からないため、曲名フィルターでは
  OTHER に分類されます（筐体では読みの行に入る場合があります）。
  テキスト検索では見つけられます。
- BPM が `※` の曲や未記載の曲は、BPM フィルターをかけると除外されます。
- Wiki 由来のデータのため、誤記や反映遅れがありえます。

## 出典・ライセンスについて

楽曲データの出典は [BEMANIWiki 2nd](https://bemaniwiki.com/) です。
本リポジトリは非公式のファンデータであり、株式会社コナミアミューズメント
および KONAMI とは一切関係ありません。DanceDanceRevolution は
株式会社コナミアミューズメントの登録商標です。
