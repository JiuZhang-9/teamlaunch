/**
 * 浏览器书签搜索（2026-12-04，1.12.0）。
 *
 * 用户需求：主窗口 / 快捷窗口搜索时，除了入口和本机程序，也要能匹配
 * **已关联浏览器**（设置·通用·打开网页的浏览器；未指定时系统默认浏览器）的书签。
 *
 * 口径（与入口/程序搜索一致）：
 *  - 空查询不铺书签——书签是"按名找"的，全部铺出来既慢又没方向；
 *  - 标题（书签名）/网址/域名都参与匹配，标题前缀优先，其次域名，最后网址；
 *  - 书签**不是入口**：不占个人入口容量、不进同步、不自动落库；
 *    打开时按普通网页走（仍用设置里的浏览器），失败如实提示。
 *
 * 纯函数放 shared：主进程索引与渲染层打分用同一套规则，避免"索引里有、搜不到"。
 */
import type { Entry } from './schema/entry.ts';
import { CAPACITY } from './schema/common.ts';

/** 一条可用于搜索的书签（主进程只给标题/网址/来源，不含文件夹层级等隐私细节）。 */
export interface BookmarkSearchItem {
  /** `bm-` + 网址哈希：跨窗口/跨搜索稳定，供 React key 与图标缓存使用。 */
  id: string;
  title: string;
  url: string;
  /** 来源浏览器显示名（如「Google Chrome」「Tabbit Browser」）。 */
  browser: string;
  /** profile 名（Default / Profile 1 …）；仅用于诊断，不展示在结果里。 */
  profile: string;
}

/** 主进程推给渲染层的索引快照。 */
export interface BookmarkSearchSnapshot {
  items: BookmarkSearchItem[];
  /** 上次成功读取时间；null = 还没读过（或没有可读来源）。 */
  scannedAt: string | null;
  /** 实际读取的浏览器显示名；null = 没能确定来源。 */
  browserName: string | null;
  /** browser=设置指定的浏览器；system=系统默认浏览器；none=没找到可读书签的浏览器。 */
  source: 'browser' | 'system' | 'none';
  /** 读取失败的人话原因（找不到浏览器/书签文件读不了）；成功为 null。 */
  error: string | null;
}

/** 安全空态：不伪造"已索引"。 */
export const EMPTY_BOOKMARK_SEARCH: BookmarkSearchSnapshot = {
  items: [],
  scannedAt: null,
  browserName: null,
  source: 'none',
  error: null,
};

/** 索引硬顶：书签能上万，IPC 与内存都要有上限。 */
export const BOOKMARK_SEARCH_MAX = 3000;

/** 查询归一：小写、去首尾空白、连续空白压成一个。 */
function normalizeQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * 书签打分：0 = 不命中。
 *
 * 分值只用于排序，不是精确度指标。标题命中 > 域名命中 > 网址命中；
 * 完整相等 / 前缀命中再加权——搜「飞书」时标题就叫「飞书」的应该排第一。
 */
export function scoreBookmark(item: Pick<BookmarkSearchItem, 'title' | 'url'>, query: string): number {
  const q = normalizeQuery(query);
  if (q.length === 0) return 0;
  const title = item.title.toLowerCase();
  const url = item.url.toLowerCase();
  const host = hostOf(item.url);

  let score = 0;
  if (title === q) score += 160;
  else if (title.startsWith(q)) score += 120;
  else if (title.includes(q)) score += 80;

  const bareHost = host;
  if (bareHost.length > 0) {
    if (bareHost === q) score += 140;
    else if (bareHost.startsWith(q)) score += 100;
    else if (bareHost.includes(q)) score += 60;
  }

  if (url.includes(q)) score += 40;

  /* 多词查询：所有词都出现才加分，避免"任意一词命中"把噪声顶上来。 */
  const tokens = q.split(' ').filter((t) => t.length > 0);
  if (tokens.length > 1 && tokens.every((t) => title.includes(t) || url.includes(t))) score += 30;

  return score;
}

/** 书签排序后的命中：score 降序，同分按标题、再按网址稳定排序。 */
export function rankBookmarks(
  items: readonly BookmarkSearchItem[],
  query: string,
  limit: number,
): Array<{ item: BookmarkSearchItem; score: number }> {
  if (normalizeQuery(query).length === 0 || limit <= 0) return [];
  return items
    .map((item) => ({ item, score: scoreBookmark(item, query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) =>
      b.score - a.score ||
      a.item.title.localeCompare(b.item.title, 'zh-CN') ||
      a.item.url.localeCompare(b.item.url),
    )
    .slice(0, limit);
}

/**
 * 书签 → 可交给既有打开/图标链路的临时网页入口。
 *
 * 不是入口：不落库、不进同步、不占容量。名称压到 40 字以内（EntrySchema 上限），
 * 完整标题仍保留在结果副标题里；超长网址直接不进索引（主进程侧已过滤）。
 */
export function bookmarkEntryOf(item: BookmarkSearchItem): Entry {
  const fallback = hostOf(item.url) || item.url;
  const name = (item.title.trim() || fallback).slice(0, CAPACITY.MAX_NAME_LEN);
  return {
    id: item.id,
    name,
    type: 'web',
    url: item.url,
    sort: 0,
    description: null,
    icon: { kind: 'fallback' },
    iconAssetHash: null,
    updatedAt: new Date().toISOString(),
  };
}
