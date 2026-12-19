/**
 * 入口右键动作的共用判定（2026-12-19）。
 *
 * 放在 shared 的原因：渲染层（右键菜单是否显示、点了做什么）与主进程（reveal 落点）
 * 需要同一口径；只活在主进程或某个组件里的判定，门禁脚本跑不到。
 */
import type { Entry } from './schema/entry.ts';

/** 右键菜单项统一文案。 */
export const REVEAL_ENTRY_LABEL = '打开文件目录';

/**
 * 是否提供「打开文件目录」：只有应用 / 文件夹有本地路径可定位。
 * 网页没有文件目录；连锁是合成入口（target 为空）也没有。
 */
export function canRevealEntry(entry: Entry): boolean {
  return entry.type !== 'web' && entry.target.trim().length > 0;
}
