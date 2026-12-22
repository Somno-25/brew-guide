#!/usr/bin/env node
/**
 * 根据 GitHub Releases 自动生成 Brew Guide 自签源（source.json）。
 * 结构与原 scripts/publish-ios-source.py 保持完全一致，供 scripts/release-local.mjs 推送到 source 分支。
 *
 * 环境变量：
 *   GITHUB_REPOSITORY  默认 Somno-25/brew-guide
 *   SOURCE_OUT         输出路径，默认 source.json
 *   DRY_RUN=1          仅打印到 stdout，不写文件
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const dryRun = process.env.DRY_RUN === '1';
const repo = process.env.GITHUB_REPOSITORY || 'Somno-25/brew-guide';
const outputPath = process.env.SOURCE_OUT || 'source.json';
const keep = 6;

const defaultDescription =
  '使用 Brew Guide 豆库生成五款黑白豆卡（热敏豆签、大字、规格表、日期牌、批号牌），支持硕方 T50、T56、T80 系列蓝牙直打。';

function gh(args) {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function parseVersion(release) {
  const tag = release.tag_name || '';
  const match = tag.match(/(?:ios-)?v?(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?$/);
  if (!match) {
    return { version: tag || release.name || '0.0.0', build: '1', tuple: [0, 0, 0, 0] };
  }
  const bodyBuild = (release.body || '').match(/构建号[：:]\s*`?(\d+)`?/);
  const build = match[4] || (bodyBuild ? bodyBuild[1] : '1');
  return {
    version: `${match[1]}.${match[2]}.${match[3]}`,
    build,
    tuple: [Number(match[1]), Number(match[2]), Number(match[3]), Number(build) || 0],
  };
}

function compareTuplesDesc(a, b) {
  for (let i = 0; i < 4; i++) {
    if (a[i] !== b[i]) return b[i] - a[i];
  }
  return 0;
}

function extractDescription(release) {
  const lines = (release.body || '')
    .split('\n')
    .map(line => line.trim().replace(/\*/g, ''))
    .filter(Boolean);
  const updateLine = lines.find(line => /^[-•]?\s*更新[：:]/.test(line));
  if (updateLine) return updateLine.replace(/^[-•]?\s*/, '');
  return defaultDescription;
}

const releases = JSON.parse(gh(['api', `repos/${repo}/releases?per_page=30`]))
  .filter(
    release =>
      !release.draft &&
      !release.prerelease &&
      (release.assets || []).some(asset => asset.name.toLowerCase().endsWith('.ipa'))
  )
  .map(release => ({ release, parsed: parseVersion(release) }))
  .sort((a, b) => compareTuplesDesc(a.parsed.tuple, b.parsed.tuple));

const versions = releases.slice(0, keep).map(({ release, parsed }) => {
  const asset = release.assets.find(item => item.name.toLowerCase().endsWith('.ipa'));
  return {
    version: parsed.version,
    buildVersion: parsed.build,
    date: release.published_at,
    localizedDescription: extractDescription(release),
    downloadURL: asset.browser_download_url,
    size: asset.size,
  };
});

const rawBase = `https://raw.githubusercontent.com/${repo}/source`;
const sourceUrl = `${rawBase}/source.json`;
const iconUrl = `${rawBase}/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png`;

const feed = {
  name: 'Brew Guide 自签源',
  identifier: 'com.chu3.brewguide.source',
  sourceURL: sourceUrl,
  iconURL: iconUrl,
  apps:
    versions.length === 0
      ? []
      : [
          {
            name: 'Brew Guide',
            bundleIdentifier: 'com.chu3.brewguide',
            developerName: 'Somno',
            subtitle: '咖啡豆管理与热敏豆卡',
            localizedDescription: defaultDescription,
            iconURL: iconUrl,
            tintColor: '1C1917',
            version: versions[0].version,
            versionDate: versions[0].date,
            versionDescription: versions[0].localizedDescription,
            downloadURL: versions[0].downloadURL,
            size: versions[0].size,
            versions,
          },
        ],
  news: [],
};

const json = `${JSON.stringify(feed, null, 2)}\n`;
if (dryRun) {
  process.stdout.write(json);
} else {
  fs.writeFileSync(outputPath, json, 'utf8');
  console.log(
    `${outputPath} · ${versions.length} 个版本，最新 ${versions[0] ? `${versions[0].version} (${versions[0].buildVersion})` : '（无）'}`
  );
}
