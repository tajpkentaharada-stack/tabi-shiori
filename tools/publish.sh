#!/bin/bash
# 旅のしおり：元データから音声つき・暗号化データを作り、GitHubに公開する決まった手順
# 使い方:
#   bash /Users/claude/tabi-shiori/tools/publish.sh build   <旅行名>   … 音声づくりと暗号化だけ
#   bash /Users/claude/tabi-shiori/tools/publish.sh publish <旅行名>   … build のあと GitHub に送る
#   bash /Users/claude/tabi-shiori/tools/publish.sh status              … 送っていない変更と最後の公開
# 旅行名の例: 2027-02-parents（/Users/claude/旅のしおり/data/<旅行名>.json と .pass.txt を使う）
set -euo pipefail
REPO=/Users/claude/tabi-shiori
DATA=/Users/claude/旅のしおり/data
cd "$REPO"

build() {
  local name="$1"
  local src="$DATA/$name.json" built="$DATA/$name.built.json" pass="$DATA/$name.pass.txt"
  [ -f "$src" ] || { echo "元データがありません: $src"; exit 1; }
  [ -f "$pass" ] || { echo "合言葉ファイルがありません: $pass"; exit 1; }
  node tools/make-audio.mjs "$src" "$built"
  node tools/encrypt.mjs "$built" "$(tr -d '\n' < "$pass")"
}

case "${1:-}" in
  build)   build "${2:?旅行名を指定してください}" ;;
  publish)
    build "${2:?旅行名を指定してください}"
    git add trips
    if git diff --cached --quiet; then echo "変更なし（公開済みと同じ）"; exit 0; fi
    git commit -q -m "旅程データを更新（$2）

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
    git push -q
    echo "公開しました: https://tajpkentaharada-stack.github.io/tabi-shiori/"
    ;;
  status)  git status --short; git log -1 --format='最後の公開: %cd %s' --date=format:'%Y-%m-%d %H:%M' ;;
  *) echo "使い方: publish.sh build|publish <旅行名> / publish.sh status"; exit 1 ;;
esac
