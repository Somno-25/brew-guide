#!/usr/bin/env node
/**
 * 本地极速构建与发布脚本（Windows + WSL2 omarchy-apple-dev，参考 eroast-ios）：
 * 1. 构建前端静态产物（next build + SW）并执行 cap copy ios 同步到 ios/App/App/public
 * 2. 将 ios/、scripts/ 与 Capacitor 依赖增量同步到 WSL 原生盘 ~/brew-guide-src
 * 3. 在 WSL 中跑通 Supvan 协议单测、按 Podfile/Podfile.lock 哈希缓存执行 pod install
 * 4. 通过 omarchy-apple-dev xcodebuild 本地编译 Release-iphoneos arm64 真机包并打包未签名 IPA
 * 5. （非 --dry-run）创建 GitHub Release 上传 IPA，并刷新 source 分支的 source.json 自签源
 *
 * 用法：
 *   node scripts/release-local.mjs [--dry-run] [--skip-web] [--clean] [--allow-dirty]
 *                                  [--build <N>] [--notes "本次更新说明"]
 */
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(__dirname, '..');
const repoSlug = process.env.GITHUB_REPOSITORY || 'Somno-25/brew-guide';
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const skipWeb = args.includes('--skip-web');
const cleanBuild = args.includes('--clean');
const allowDirty = args.includes('--allow-dirty');

function getArgValue(flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : '';
}

const customNotes = getArgValue('--notes');
const buildOverride = getArgValue('--build');

function run(cmd, opts = {}) {
  return execSync(cmd, {
    cwd: repoDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  }).trim();
}

function toWslPath(winPath) {
  const normalized = path.resolve(winPath).replace(/\\/g, '/');
  return `/mnt/${normalized[0].toLowerCase()}${normalized.slice(2)}`;
}

// 0. 正式发版前校验工作区干净，防止未提交改动混入正式包
if (!dryRun && !allowDirty) {
  const dirty = run('git status --porcelain');
  if (dirty) {
    throw new Error(`工作区存在未提交改动，请先提交后再发版（或显式传 --allow-dirty）：\n${dirty}`);
  }
}

// 1. 读取 package.json 版本号，并自动推算下一个构建号（线上最大构建号 + 1）
const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, 'package.json'), 'utf8'));
const version = pkg.version;
if (!version) throw new Error('无法从 package.json 读取 version');

function detectNextBuildNumber() {
  if (buildOverride) {
    const parsed = Number(buildOverride);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new Error(`无效的 --build 参数: ${buildOverride}`);
    }
    return parsed;
  }

  let maxBuild = 29;
  const pbxprojPath = path.join(repoDir, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');
  if (fs.existsSync(pbxprojPath)) {
    const pbx = fs.readFileSync(pbxprojPath, 'utf8');
    for (const m of pbx.matchAll(/CURRENT_PROJECT_VERSION\s*=\s*(\d+)/g)) {
      maxBuild = Math.max(maxBuild, Number(m[1]));
    }
  }

  try {
    const raw = execFileSync(
      'gh',
      ['api', `repos/${repoSlug}/releases?per_page=30`, '--jq', '.[].tag_name'],
      { cwd: repoDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const re = new RegExp(`^ios-v${version.replace(/\./g, '\\.')}\\.(\\d+)$`);
    for (const line of raw.split(/\r?\n/)) {
      const m = line.trim().match(re);
      if (m) maxBuild = Math.max(maxBuild, Number(m[1]));
    }
  } catch {
    // 离线 --dry-run 时回退本地 git tag
    try {
      const tags = run('git tag -l "ios-v*"');
      const re = new RegExp(`^ios-v${version.replace(/\./g, '\\.')}\\.(\\d+)$`);
      for (const line of tags.split(/\r?\n/)) {
        const m = line.trim().match(re);
        if (m) maxBuild = Math.max(maxBuild, Number(m[1]));
      }
    } catch {}
  }

  return maxBuild + 1;
}

const buildNumber = detectNextBuildNumber();
const tag = `ios-v${version}.${buildNumber}`;
const ipaName = `BrewGuide-${tag}-unsigned.ipa`;

if (!dryRun) {
  try {
    execFileSync('gh', ['release', 'view', tag, '-R', repoSlug, '--json', 'tagName'], {
      cwd: repoDir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    throw new Error(`Release ${tag} 已存在，请通过 --build 指定更大的构建号或升级版本`);
  } catch (e) {
    if (e.message.includes('已存在')) throw e;
  }
}

console.log(`=== 准备本地构建 ${tag} (version ${version}, build ${buildNumber}, ${ipaName}) ===`);

// 2. 构建前端静态包并同步到 ios/App/App/public
if (!skipWeb) {
  console.log('→ 1/3 构建前端静态包（next build + Service Worker）并同步 Capacitor 资源…');
  execSync('npm run build', { cwd: repoDir, stdio: 'inherit' });
  execSync('npx cap copy ios', { cwd: repoDir, stdio: 'inherit' });
} else {
  console.log('→ 1/3 已指定 --skip-web，跳过前端构建，直接复用现有 ios/App/App/public');
}

// 3. 在 WSL 中编译 Release-iphoneos 真机包并打包未签名 IPA
const outDir = path.join(repoDir, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const ipaPath = path.join(outDir, ipaName);
const wslRepoPath = toWslPath(repoDir);
const wslOutIpa = toWslPath(ipaPath);

const buildScript = `#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/swift-6.4.0-RELEASE-ubuntu24.04/usr/bin:$HOME/.local/bin:$PATH"
export PKG_CONFIG_PATH=/usr/local/usr/lib/pkgconfig
KIT="$HOME/omarchy-apple-dev"
WORK="$HOME/brew-guide-src"
SRC="${wslRepoPath}"

# 自愈：确保 ibtool/momc/xcstringstool 指向 omarchy-apple-dev 原生工具（防止被失效的 x86sim 垫片覆盖）
for plat in iPhoneOS.platform iPhoneSimulator.platform; do
  dir="$HOME/.swiftpm/swift-sdks/darwin.artifactbundle/Developer/Platforms/$plat/Developer/usr/bin"
  if [ -d "$dir" ]; then
    for tool in ibtool momc xcstringstool; do
      if [ -x "$KIT/tools/$tool" ]; then
        ln -sf "$KIT/tools/$tool" "$dir/$tool"
      fi
    done
  fi
done

mkdir -p "$WORK/ios" "$WORK/scripts" "$WORK/node_modules"

# 增量同步源码与静态资源到 WSL 原生盘（保留 Pods/ 和 build-rel/ 缓存实现秒级增量编译）
rsync -a --delete --exclude='Pods' --exclude='build*' --exclude='.pods.hash' --exclude='Podfile.lock' "$SRC/ios/" "$WORK/ios/"
rsync -a "$SRC/scripts/" "$WORK/scripts/"

# 仅同步 Capacitor 相关的 4 个 scope，并按 Podfile 建立精确的 .pnpm 软链接
for scope in @capacitor @capacitor-community @capawesome @ebarooni; do
  if [ -d "$SRC/node_modules/$scope" ]; then
    mkdir -p "$WORK/node_modules/$scope"
    rsync -aL --delete "$SRC/node_modules/$scope/" "$WORK/node_modules/$scope/"
  fi
done

python3 - "$WORK/ios/App/Podfile" "$WORK/node_modules" <<'PY'
import os, re, sys
podfile = open(sys.argv[1]).read()
nm = sys.argv[2]
for m in re.finditer(r"../../node_modules/(\\.pnpm/[^/'\\"]+/node_modules/(@[^/'\\"]+/[^/'\\"]+))", podfile):
    rel_pnpm, pkg = m.group(1), m.group(2)
    dst = os.path.join(nm, rel_pnpm)
    src = os.path.join(nm, pkg)
    if not os.path.exists(src):
        print("MISSING POD PKG:", src, file=sys.stderr)
        sys.exit(1)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    if os.path.islink(dst):
        os.unlink(dst)
    elif os.path.exists(dst):
        continue
    os.symlink(src, dst)
PY

# 运行硕方热敏协议 Swift 单测
TMP_TEST=$(mktemp -d)
trap 'rm -rf "$TMP_TEST"' EXIT
tr -d '\\r' < "$WORK/ios/App/App/SupvanProtocol.swift" \\
  | sed -e '/^import UIKit$/d' -e '/^    static func rasterize(/,/^    }$/d' \\
  > "$TMP_TEST/SupvanProtocol.swift"
swiftc "$TMP_TEST/SupvanProtocol.swift" "$WORK/ios/App/App/SupvanLZMA.swift" \\
  "$WORK/scripts/test-supvan.swift" -o "$TMP_TEST/test-supvan"
"$TMP_TEST/test-supvan"

# 按源仓库 Podfile + Podfile.lock 哈希按需执行 pod install，缓存命中时保持与 Pods/Manifest.lock 一致
cd "$WORK/ios/App"
POD_HASH=$(cat "$SRC/ios/App/Podfile" "$SRC/ios/App/Podfile.lock" | sha256sum | awk '{print $1}')
NEED_POD=0
if [ "${cleanBuild ? '1' : '0'}" = "1" ] || [ ! -f "Pods/Manifest.lock" ] || [ ! -f ".pods.hash" ] || [ "$(cat .pods.hash)" != "$POD_HASH" ]; then
  NEED_POD=1
fi

if [ "$NEED_POD" = "1" ]; then
  echo "→ Pod 依赖有变化或首次构建，正在执行 pod install…"
  cp "$SRC/ios/App/Podfile.lock" "$WORK/ios/App/Podfile.lock"
  POD_SHIMS="$TMP_TEST/pod-shims"
  mkdir -p "$POD_SHIMS"
  ln -sf "$KIT/cocoapods/shims/command" "$KIT/cocoapods/shims/plutil" \\
         "$KIT/flutter/shims/xcodebuild" "$KIT/flutter/shims/xcrun" "$POD_SHIMS/"
  POD_HOME="$HOME/.local/share/omarchy-apple-dev/cocoapods"
  (
    export GEM_HOME="$POD_HOME/gems" GEM_PATH="$POD_HOME/gems"
    unset RUBYLIB BUNDLE_GEMFILE
    export RUBYOPT="-r$KIT/cocoapods/linux.rb"
    export LANG=C.UTF-8
    export PATH="$POD_SHIMS:$POD_HOME/gems/bin:$POD_HOME/ruby/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
    "$POD_HOME/ruby/bin/ruby" "$POD_HOME/gems/bin/pod" install
  )
  echo "$POD_HASH" > .pods.hash
else
  echo "→ Pod 缓存命中，跳过 pod install"
  if ! cmp -s Podfile.lock Pods/Manifest.lock 2>/dev/null; then
    cp Pods/Manifest.lock Podfile.lock
  fi
fi

if [ "${cleanBuild ? '1' : '0'}" = "1" ]; then
  rm -rf "$WORK/build-rel"
fi

START=$(date +%s)
set +e
"$KIT/linux-bin/xcodebuild" \\
  -workspace App.xcworkspace \\
  -scheme App \\
  -configuration Release \\
  -destination 'generic/platform=iOS' \\
  -derivedDataPath "$WORK/build-rel" \\
  CODE_SIGNING_ALLOWED=NO \\
  CODE_SIGNING_REQUIRED=NO \\
  CODE_SIGN_IDENTITY= \\
  MARKETING_VERSION="${version}" \\
  CURRENT_PROJECT_VERSION="${buildNumber}" \\
  build > /tmp/brew-guide-release.log 2>&1
RC=$?
set -e
if [ $RC -ne 0 ]; then
  echo "xcodebuild 编译失败（exit $RC），尾部日志：" >&2
  tail -n 60 /tmp/brew-guide-release.log >&2
  exit $RC
fi

APP="$WORK/build-rel/Build/Products/Release-iphoneos/App.app"
test -d "$APP"
test ! -e "$APP/embedded.mobileprovision"
test -f "$APP/public/index.html"
test -d "$APP/Frameworks/Capacitor.framework"
test -d "$APP/Frameworks/SQLCipher.framework"
file "$APP/App" | grep -q "arm64"

python3 - "$APP/Info.plist" "${version}" "${buildNumber}" <<'PY'
import plistlib, sys
info = plistlib.load(open(sys.argv[1], 'rb'))
assert info.get('CFBundleShortVersionString') == sys.argv[2], f"version mismatch: {info.get('CFBundleShortVersionString')}"
assert str(info.get('CFBundleVersion')) == sys.argv[3], f"build mismatch: {info.get('CFBundleVersion')}"
PY

rm -rf /tmp/brew-guide-ipa && mkdir -p /tmp/brew-guide-ipa/Payload
cp -R "$APP" /tmp/brew-guide-ipa/Payload/
find /tmp/brew-guide-ipa/Payload -name '_CodeSignature' -type d -exec rm -rf {} +
rm -f "${wslOutIpa}"
(cd /tmp/brew-guide-ipa && zip -qry "${wslOutIpa}" Payload)
unzip -tq "${wslOutIpa}"
echo "BUILD_AND_IPA_OK ($(( $(date +%s) - START ))s)"
ls -lh "${wslOutIpa}"
`;

const tmpScript = path.join(outDir, '_release_wsl.sh');
fs.writeFileSync(tmpScript, buildScript.replace(/\r\n/g, '\n'), 'utf8');
const wslTmpScript = toWslPath(tmpScript);

console.log('→ 2/3 正在 WSL 本地编译 Release-iphoneos 真机包并打包未签名 IPA…');
try {
  execFileSync('wsl', ['-d', 'Ubuntu', '--', 'bash', wslTmpScript], { stdio: 'inherit' });
} finally {
  if (fs.existsSync(tmpScript)) fs.unlinkSync(tmpScript);
}

if (!fs.existsSync(ipaPath)) throw new Error(`未生成 IPA: ${ipaPath}`);

if (dryRun) {
  console.log(`✓ --dry-run 构建完成（跳过上传 Release 与刷新自签源）。IPA 位于: ${ipaPath}`);
  process.exit(0);
}

// 4. 创建 GitHub Release 并上传 IPA
const headSha = run('git rev-parse HEAD');
const body = [
  'Brew Guide 自签安装用未签名 IPA（本地 WSL Release 编译）。包含从 Brew Guide 豆库生成的五款黑白豆卡（热敏豆签、大字、规格表、日期牌、批号牌），并可通过蓝牙连接硕方 T50、T56、T80 系列打印机直打。实际出纸效果以真机为准。',
  `- 版本：\`${version}\` · 构建号：\`${buildNumber}\``,
  customNotes ? `- 更新：${customNotes}` : '',
  '',
  '本构建基于 chuthree/brew-guide，采用 GPL-3.0-only。对应源码、许可文本及修改均随本 release 的 Git 标签提供。',
]
  .filter(line => line !== '')
  .join('\n');

console.log(`→ 3/3 正在上传 ${ipaName} 到 GitHub Release (${tag})…`);
execFileSync(
  'gh',
  [
    'release',
    'create',
    tag,
    ipaPath,
    '-R',
    repoSlug,
    '--target',
    headSha,
    '--latest',
    '--title',
    `Brew Guide ${tag} (unsigned IPA)`,
    '--notes',
    body,
  ],
  { cwd: repoDir, stdio: 'inherit' }
);

// 5. 生成并推送 source.json 到 source 分支
console.log('→ 正在刷新 source 分支自签源 (source.json)…');
const sourceJsonPath = path.join(outDir, 'source.json');
execFileSync('node', ['scripts/build-ios-source.mjs'], {
  cwd: repoDir,
  env: { ...process.env, GITHUB_REPOSITORY: repoSlug, SOURCE_OUT: sourceJsonPath },
  stdio: 'inherit',
});

const contentB64 = fs.readFileSync(sourceJsonPath).toString('base64');
let sha = '';
try {
  sha = run(`gh api "repos/${repoSlug}/contents/source.json?ref=source" --jq .sha`);
} catch {}

const payloadPath = path.join(outDir, '_put_source.json');
const putBody = {
  message: `Update Brew Guide self-signing source for ${tag}`,
  content: contentB64,
  branch: 'source',
};
if (sha) putBody.sha = sha;
fs.writeFileSync(payloadPath, JSON.stringify(putBody), 'utf8');
try {
  execFileSync(
    'gh',
    ['api', '--method', 'PUT', `repos/${repoSlug}/contents/source.json`, '--input', payloadPath, '--silent'],
    { cwd: repoDir, stdio: 'inherit' }
  );
} finally {
  if (fs.existsSync(payloadPath)) fs.unlinkSync(payloadPath);
}

console.log(`✓ 本地极速发布完成：${tag}（Release 与 source 分支已同步）`);
