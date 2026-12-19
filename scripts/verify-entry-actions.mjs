#!/usr/bin/env node
/**
 * 右键「打开文件目录」+ 主窗口搜索「打开后自动关闭窗口」门禁（2026-12-19）。
 *
 * 守住两件事：
 *  1. 只有本地应用/文件夹才提供「打开文件目录」（网页与连锁没有文件目录），
 *     主窗口搜索、快捷窗口、主页收藏格、入口卡片菜单四处接线一致，
 *     且 reveal 通道支持直传入口对象（最近打开里未加入入口的合成 id 反查不到）；
 *  2. 「打开后自动关闭窗口」默认关、开关只在主窗口搜索栏；开启后仅成功打开才收起窗口
 *     （tl:window 'hide' → 托盘开隐藏 / 托盘关最小化，不退出进程）。
 *
 * 用法：node --experimental-transform-types scripts/verify-entry-actions.mjs
 */
import { readFile } from 'node:fs/promises';
import { canRevealEntry, REVEAL_ENTRY_LABEL } from '../src/shared/entry-actions.ts';
import { SettingsSchema } from '../src/shared/schema/local.ts';

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed += 1;
};

const entry = (type, extra = {}) => ({
  id: 'e-1',
  name: '示例',
  type,
  sort: 0,
  icon: { kind: 'fallback' },
  updatedAt: '2026-12-19T00:00:00.000Z',
  ...extra,
});

/* ---------- 纯判定 ---------- */
check('应用入口可打开文件目录', canRevealEntry(entry('app', { target: 'C:\\Windows\\notepad.exe' })));
check('文件夹入口可打开文件目录', canRevealEntry(entry('folder', { target: 'D:\\资料' })));
check('网页入口没有文件目录', !canRevealEntry(entry('web', { url: 'https://example.com' })));
check('连锁合成入口（target 空）没有文件目录', !canRevealEntry(entry('app', { target: '' })));
check('文案统一为「打开文件目录」', REVEAL_ENTRY_LABEL === '打开文件目录');

const defaults = SettingsSchema.parse({});
check('searchAutoClose 默认关闭', defaults.searchAutoClose === false);

/* ---------- 源码级接线 ---------- */
const read = (rel) => readFile(new URL(`../${rel}`, import.meta.url), 'utf8');
const results = await read('src/renderer/components/organisms/PaletteResults.tsx');
const windowSearch = await read('src/renderer/pages/WindowSearchView.tsx');
const miniPalette = await read('src/renderer/components/organisms/MiniPalette.tsx');
const miniView = await read('src/renderer/pages/MiniPaletteView.tsx');
const home = await read('src/renderer/pages/HomePageView.tsx');
const favoriteTile = await read('src/renderer/components/molecules/FavoriteTile.tsx');
const team = await read('src/renderer/pages/TeamEntriesView.tsx');
const personal = await read('src/renderer/pages/PersonalEntriesView.tsx');
const admin = await read('src/renderer/pages/AdminEditView.tsx');
const shell = await read('src/renderer/components/organisms/MainWindowShell.tsx');
const contentHeader = await read('src/renderer/components/organisms/ContentHeader.tsx');
const searchInput = await read('src/renderer/components/atoms/SearchInput.tsx');
const workbench = await read('src/renderer/store/workbenchStore.tsx');
const ipc = await read('src/main/ipc.ts');
const opener = await read('src/main/opener.ts');
const preload = await read('src/preload/index.ts');
const types = await read('src/renderer/bridge/types.ts');
const schema = await read('src/shared/schema/local.ts');
const windowManager = await read('src/main/windowManager.ts');

check(
  'PaletteResults：菜单项走统一文案 + 可定位判定',
  results.includes('REVEAL_ENTRY_LABEL') && results.includes('canRevealEntry') && results.includes('FolderOpen'),
);
check(
  '主窗口搜索浮层传 onReveal',
  windowSearch.includes('onReveal={onReveal}') && shell.includes('onReveal={(entry) => void revealEntry(entry)}'),
);
check(
  '快捷窗口传 onReveal（右键菜单共用 PaletteResults）',
  miniPalette.includes('onReveal={onReveal}') && miniView.includes('onReveal={(entry) => void revealEntry(entry)}'),
);
check(
  '主页收藏格有右键菜单 + 打开文件目录',
  favoriteTile.includes('onContextMenu') && home.includes('favMenu') && home.includes('REVEAL_ENTRY_LABEL'),
);
check(
  '入口卡片菜单（团队/个人/编辑）都有打开文件目录',
  [team, personal, admin].every((src) => src.includes('REVEAL_ENTRY_LABEL') && src.includes('revealEntry(entry)')),
);
check(
  'openEntry 返回打开结果（自动关闭只认成功）',
  workbench.includes('openEntry(entry: Entry, opts?: { record?: \'entry\' | \'direct\' }): Promise<boolean>') &&
    workbench.includes('revealEntry(entry: Entry): Promise<void>'),
);
check(
  'reveal IPC：接受入口对象并走 revealEntryTarget',
  ipc.includes("typeof raw === 'string'") && ipc.includes('EntrySchema.safeParse(raw)') && ipc.includes('revealEntryTarget(toOpenTarget(entry))'),
);
check(
  'reveal 主进程：探测存在性 + 分层解析 + showItemInFolder',
  opener.includes('export async function revealEntryTarget') &&
    opener.includes('resolveAppCandidates') &&
    opener.includes('shell.showItemInFolder(resolved)'),
);
check(
  'preload/契约：reveal 接收 Entry、返回 RevealResult',
  preload.includes("invoke<RevealResult>('tl:entries-reveal', gate.data)") &&
    types.includes('reveal(entry: Entry): Promise<RevealResult>') &&
    types.includes('export type RevealResult'),
);

check(
  '设置 schema：searchAutoClose 默认 false',
  /searchAutoClose:\s*z\.boolean\(\)\.default\(false\)/.test(schema),
);
check(
  '搜索栏按钮：SearchInput 提供 autoClose 开关',
  searchInput.includes('aria-label="打开后自动关闭窗口"') &&
    searchInput.includes('aria-pressed={autoClose}') &&
    contentHeader.includes('onToggleAutoClose={onToggleSearchAutoClose}'),
);
check(
  '主窗口接线：按钮改 settings + 成功打开后收起',
  shell.includes('searchAutoClose={settings.searchAutoClose}') &&
    shell.includes('patch({ searchAutoClose: !settings.searchAutoClose })') &&
    shell.includes('closeAfterSearchOpen') &&
    shell.includes('api.window.hide()') &&
    shell.includes('if (ok) closeAfterSearchOpen()'),
);
check(
  '收起窗口 IPC：tl:window hide → dismissMainWindow',
  ipc.includes("'min' | 'max' | 'close' | 'hide'") &&
    ipc.includes('dismissMainWindow()') &&
    windowManager.includes('export function dismissMainWindow'),
);
check(
  'preload/契约：window.hide',
  preload.includes("hide: () => invoke<void>('tl:window', 'hide')") && types.includes('hide(): Promise<void>'),
);

if (failed > 0) {
  console.error(`\nverify:entry-actions FAILED — ${failed} 项`);
  process.exit(1);
}
console.log('\nverify:entry-actions PASS');
