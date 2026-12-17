#!/bin/zsh
# Keep trial organizations, tasks and window preferences out of the plugin's database.
set -eu
out="${0:A:h:h}/output/desktop"
app="$out/司南-darwin-arm64/司南.app"
trial="$out/试用版/司南-darwin-arm64/司南.app"
if [[ -x "$trial/Contents/MacOS/司南" && "$trial/Contents/Resources/app.asar" -nt "$app/Contents/Resources/app.asar" ]]; then
  app="$trial"
fi
home="$HOME/Library/Application Support/Sinan Trial"
port=47832
if [[ ! -x "$app/Contents/MacOS/司南" ]]; then
  echo "未找到本地应用，请先在仓库根目录运行 npm run desktop:build -- darwin"
  exit 1
fi
if pid=$(/usr/sbin/lsof -nP -t -iTCP:$port -sTCP:LISTEN); then
  if [[ "$pid" != <-> ]] || ! /usr/sbin/lsof -a -p "$pid" -t "$home/data/council.sqlite" >/dev/null 2>&1; then
    echo "试用端口 $port 已被其他进程占用，未连接该服务。"
    exit 1
  fi
fi
umask 077
mkdir -p "$home/data" "$home/profile"
exec /usr/bin/open -n --env "COUNCIL_HOME=$home/data" --env "COUNCIL_PORT=$port" \
  "$app" --args "--user-data-dir=$home/profile"
