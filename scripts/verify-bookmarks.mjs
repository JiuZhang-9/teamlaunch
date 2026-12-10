#!/usr/bin/env node
/**
 * 书签浏览器识别门禁（1.10.0，2026-11-21）。
 *
 * 背景：用户反馈"明明电脑上有好几种浏览器，为什么只识别 Chrome 和 Edge"。
 * 根因是旧的固定路径白名单；现在改为"固定表 + 动态扫描"，这个门禁用临时目录
 * 构造几种真实形态，断言：
 *   - 不在固定表里的 Chromium 浏览器（夸克 / 豆包 / 任意 vendor/product）能被发现；
 *   - Opera 这种"宿主目录下直接是 profile"的形态能被发现；
 *   - 非浏览器目录不会被误报；
 *   - 固定表目录使用友好名、动态目录用目录名/映射名；
 *   - scan 只读 list 登记过的目录，且能正确解析 Bookmarks。
 *
 * 用法：node --experimental-transform-types scripts/verify-bookmarks.mjs
 */
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listBookmarkBrowsersAt, scanBookmarks } from '../src/main/bookmarks.ts';
import { pickBrowserDataDir } from '../src/shared/browser-match.ts';
import {
  bookmarkEntryOf,
  rankBookmarks,
  scoreBookmark,
  BOOKMARK_SEARCH_MAX,
} from '../src/shared/bookmark-match.ts';

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed += 1;
};

const BOOKMARKS = JSON.stringify({
  roots: {
    bookmark_bar: {
      children: [
        { type: 'url', name: 'Example', url: 'https://example.com/' },
        { type: 'folder', name: '组', children: [{ type: 'url', name: '', url: 'https://team.test/' }] },
      ],
    },
  },
});

async function touch(path, content = '') {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, content, 'utf8');
}

async function makeProfile(dataDir, profile) {
  await mkdir(join(dataDir, profile), { recursive: true });
  await writeFile(join(dataDir, profile, 'Bookmarks'), BOOKMARKS, 'utf8');
}

const base = await mkdtemp(join(tmpdir(), 'tl-bookmarks-'));
const local = join(base, 'Local');
const roaming = join(base, 'Roaming');

try {
  /* 固定表：Chrome */
  await touch(join(local, 'Google', 'Chrome', 'User Data', 'Local State'));
  await makeProfile(join(local, 'Google', 'Chrome', 'User Data'), 'Default');

  /* 动态：夸克（vendor/User Data，无固定表） */
  await touch(join(local, 'Quark', 'User Data', 'Local State'));
  await makeProfile(join(local, 'Quark', 'User Data'), 'Default');

  /* 动态：豆包（有 Bookmarks，没有 Local State 也要认） */
  await makeProfile(join(local, 'Doubao', 'User Data'), 'Profile 1');

  /* 动态：任意 vendor/product/User Data */
  await touch(join(local, 'FakeVendor', 'FakeBrowser', 'User Data', 'Local State'));
  await makeProfile(join(local, 'FakeVendor', 'FakeBrowser', 'User Data'), 'Default');

  /* Opera：宿主目录下直接是 profile */
  await makeProfile(join(roaming, 'Opera Software'), 'Opera Stable');

  /* 非浏览器目录：不能被误报 */
  await touch(join(local, 'NotABrowser', 'readme.txt'), 'not a browser');
  await touch(join(roaming, 'SomeApp', 'data.txt'), 'not a browser');

  /* Electron 应用：userData 里有 Chromium 的 Local State，但没有 Bookmarks——
     2026-11-21 实机就是这么把几十个 AppData 目录误报成浏览器的。 */
  await touch(join(roaming, 'ElectronApp', 'Local State'), '{}');
  await mkdir(join(roaming, 'ElectronApp', 'Default'), { recursive: true });

  const browsers = await listBookmarkBrowsersAt(local, roaming);
  const names = browsers.map((b) => b.name);
  const byName = (name) => browsers.find((b) => b.name === name);

  check('固定表目录用友好名（Google Chrome）', byName('Google Chrome') !== undefined, names.join(' / '));
  check('固定表 id 保持稳定（chrome）', byName('Google Chrome')?.id === 'chrome');
  check('动态发现夸克（目录名映射为中文）', byName('夸克浏览器') !== undefined, names.join(' / '));
  check('动态发现豆包（无 Local State，仅凭 Bookmarks）', byName('豆包浏览器') !== undefined, names.join(' / '));
  check('动态发现任意 vendor/product 浏览器', byName('FakeBrowser') !== undefined, names.join(' / '));
  check('Opera 宿主目录形态被发现并保留固定表名', byName('Opera') !== undefined, names.join(' / '));
  check('非浏览器目录不误报', byName('NotABrowser') === undefined && byName('SomeApp') === undefined);
  check('Electron 应用（有 Local State、无 Bookmarks）不误报', byName('ElectronApp') === undefined);
  check('夸克 profile 列表正确', JSON.stringify(byName('夸克浏览器')?.profiles) === JSON.stringify(['Default']));
  check('Chrome 只出现一次', browsers.filter((b) => b.name === 'Google Chrome').length === 1);

  /* scan：只认 list 登记过的目录 */
  const chrome = byName('Google Chrome');
  const chromeSources = await scanBookmarks(chrome?.id);
  check('scan 已知浏览器：读到 1 个 profile', chromeSources.length === 1);
  check('scan 解析书签：标题/网址正确', chromeSources[0]?.items[0]?.title === 'Example' && chromeSources[0]?.items[0]?.url === 'https://example.com/');
  check('scan 解析嵌套文件夹', chromeSources[0]?.items.some((item) => item.url === 'https://team.test/'));

  const quark = byName('夸克浏览器');
  const quarkSources = await scanBookmarks(quark?.id);
  check('scan 动态发现浏览器也能读', quarkSources.length === 1 && quarkSources[0]?.items.length === 2);

  check('scan 未登记 id 返回空（不按任意路径读盘）', (await scanBookmarks('auto:c:\\not\\allowed')).length === 0);

  /* ---- 搜索书签（1.12.0）：设置里的浏览器 exe → 数据目录，以及书签打分 ---- */
  const dirs = [
    { name: 'Google Chrome', dir: join(local, 'Google', 'Chrome', 'User Data') },
    { name: 'Microsoft Edge', dir: join(local, 'Microsoft', 'Edge', 'User Data') },
    { name: 'Tabbit Browser', dir: join(local, 'Tabbit Browser', 'User Data') },
    { name: '千问浏览器', dir: join(local, 'Qianwen', 'User Data') },
  ];
  check(
    'exe 映射：chrome.exe → Chrome 数据目录',
    pickBrowserDataDir('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', dirs)?.name === 'Google Chrome',
  );
  check(
    'exe 映射：msedge.exe → Edge 数据目录',
    pickBrowserDataDir('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', dirs)?.name === 'Microsoft Edge',
  );
  check(
    'exe 映射：Tabbit Browser.exe → Tabbit 数据目录',
    pickBrowserDataDir('D:\\Program Files\\Tabbit Browser\\Application\\Tabbit Browser.exe', dirs)?.name === 'Tabbit Browser',
  );
  check(
    'exe 映射：qianwen.exe 与 Qianwen 目录（包含关系）',
    pickBrowserDataDir('C:\\Users\\x\\AppData\\Local\\Programs\\QianwenApp\\qianwen.exe', dirs)?.name === '千问浏览器',
  );
  check('exe 映射：Firefox 不误配 Chromium 目录', pickBrowserDataDir('C:\\Program Files\\Mozilla Firefox\\firefox.exe', dirs) === null);
  check('exe 映射：空路径返回 null', pickBrowserDataDir('', dirs) === null);

  const bm = { id: 'bm-1', title: '飞书 - 协作平台', url: 'https://www.feishu.cn/download', browser: 'Chrome', profile: 'Default' };
  check('书签打分：标题命中 > 仅网址命中', scoreBookmark(bm, '飞书') > scoreBookmark(bm, 'download'));
  check('书签打分：域名命中', scoreBookmark(bm, 'feishu.cn') > 0);
  check('书签打分：不命中为 0', scoreBookmark(bm, '完全无关的词') === 0);
  check('书签打分：空查询为 0', scoreBookmark(bm, '   ') === 0);
  const ranked = rankBookmarks([
    { ...bm, id: 'bm-2', title: '飞书文档', url: 'https://docs.feishu.cn/' },
    { ...bm, id: 'bm-3', title: '飞书', url: 'https://www.feishu.cn/' },
    { ...bm, id: 'bm-4', title: '其他', url: 'https://example.com/飞书' },
  ], '飞书', 3);
  check('书签排序：完整标题相等排最前', ranked[0]?.item.id === 'bm-3');
  check('书签排序：limit=0 返回空', rankBookmarks([bm], '飞书', 0).length === 0);
  check('索引上限是正数且不超过入口单页上限的合理倍数', BOOKMARK_SEARCH_MAX >= 100 && BOOKMARK_SEARCH_MAX <= 5000);
  const longTitle = '很长的书签标题'.repeat(10);
  const entry = bookmarkEntryOf({ ...bm, title: longTitle });
  check('书签合成入口：名称截到 40 字、类型 web、id 稳定', entry.type === 'web' && entry.name.length <= 40 && entry.id === 'bm-1');
  check('书签合成入口：网址原样保留', entry.url === bm.url);
  const noTitle = bookmarkEntryOf({ ...bm, title: '   ' });
  check('书签合成入口：无标题时用域名兜底', noTitle.name === 'feishu.cn');
} finally {
  await rm(base, { recursive: true, force: true });
}

console.log('');
console.log(failed === 0 ? '书签识别门禁：全部通过。' : `书签识别门禁：${failed} 项失败。`);
process.exit(failed === 0 ? 0 : 1);
