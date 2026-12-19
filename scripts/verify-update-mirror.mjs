#!/usr/bin/env node
/**
 * 局域网镜像开关门禁（2026-12-10）。
 *
 * 三件事必须由机器守住：
 *  1. 开关默认关，且**不参与 contentHash**——旧客户端（≤1.12.2）会剥离这个未知字段，
 *     一旦进哈希，旧客户端重算不一致会把整份团队配置判成 SYNC_DATA_REJECTED；
 *  2. 更新器在开关关闭时连镜像都不探（不是探了不用）；
 *  3. 管理员端 / 员工端 / 设置页 / 发布变更摘要四处接线齐全。
 *
 * 用法：node --experimental-transform-types scripts/verify-update-mirror.mjs
 */
import { readFile } from 'node:fs/promises';
import { computeContentHash } from '../src/shared/canonical-hash.ts';
import {
  getUpdateFeedBase,
  isMirrorEnabled,
  setMirrorEnabled,
  setUpdateFeedBase,
} from '../src/main/updateFeed.ts';

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed += 1;
};

/* ---------- updateFeed 状态机 ---------- */
setUpdateFeedBase('http://127.0.0.1:17891/');
setMirrorEnabled(false);
check('默认关闭：isMirrorEnabled=false', isMirrorEnabled() === false);
check('base 去尾斜杠', getUpdateFeedBase() === 'http://127.0.0.1:17891');
setMirrorEnabled(true);
check('可开启：isMirrorEnabled=true', isMirrorEnabled() === true);
setUpdateFeedBase(null);
check('base 清空', getUpdateFeedBase() === null);
setMirrorEnabled(false);

/* ---------- contentHash 必须忽略 mirrorEnabled ---------- */
const base = {
  schemaVersion: 1,
  instanceId: '0f7a2c94-3d51-4f0a-9b17-6e8c1a2d4f30',
  publishedAt: '2026-12-10T00:00:00.000Z',
  groups: [],
  announcements: [],
};
const hashWithout = computeContentHash(base);
const hashWith = computeContentHash({ ...base, mirrorEnabled: true });
check('contentHash 忽略 mirrorEnabled（旧客户端兼容）', hashWithout === hashWith, hashWithout.slice(0, 12));

/* ---------- 源码级接线 ---------- */
const read = (rel) => readFile(new URL(`../${rel}`, import.meta.url), 'utf8');
const schema = await read('src/shared/schema/config.ts');
const hash = await read('src/shared/canonical-hash.ts');
const updater = await read('src/main/updater.ts');
const syncClient = await read('src/main/syncClient.ts');
const backend = await read('src/main/backendService.ts');
const settings = await read('src/renderer/components/organisms/SettingsPanel.tsx');
const settingsView = await read('src/renderer/pages/SettingsPanelView.tsx');
const editStore = await read('src/renderer/store/editStore.tsx');
const publish = await read('src/renderer/lib/publish.ts');

check('schema：mirrorEnabled 默认 false', /mirrorEnabled:\s*z\.boolean\(\)\.default\(false\)/.test(schema));
check('canonical-hash 不包含 mirrorEnabled', !hash.includes('mirrorEnabled'));
check('updater：关闭时连镜像都不探', updater.includes('isMirrorEnabled()') && updater.includes('return null'));
check(
  '员工端：缓存/配置两条路径都写开关',
  syncClient.includes('setMirrorEnabled(cache?.config.mirrorEnabled === true)') &&
    syncClient.includes('setMirrorEnabled(gate.config.mirrorEnabled === true)'),
);
check(
  '管理员端：启动与发布后都写开关',
  backend.includes('setMirrorEnabled(ctx.teamConfig.current?.mirrorEnabled === true)') &&
    backend.includes('setMirrorEnabled(gate.data.mirrorEnabled === true)'),
);
check(
  '设置页：开关存在且非管理员禁用',
  settings.includes('使用局域网镜像') && settings.includes('disabled={!mirrorEditable}'),
);
check(
  '设置视图：非管理员不可写 + 自动进编辑',
  settingsView.includes('if (!isAdminRole) return;') && settingsView.includes('edit.setMirrorEnabled(next)'),
);
check('editStore：有 setMirrorEnabled', editStore.includes('setMirrorEnabled(next: boolean)'));
check('发布变更摘要：只改开关也能发布', publish.includes('__mirror__'));

if (failed > 0) {
  console.error(`\nverify:update-mirror FAILED — ${failed} 项`);
  process.exit(1);
}
console.log('\nverify:update-mirror PASS');
