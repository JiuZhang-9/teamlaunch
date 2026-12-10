/**
 * 浏览器书签搜索索引（2026-12-04，1.12.0）。
 *
 * 用户需求：搜索时能匹配**已关联浏览器**的书签。关联口径（用户 2026-12-04 确认）：
 *  - 默认跟随「设置 · 通用 · 打开网页的浏览器」（`settings.browserExe`，可手动改）；
 *  - 未指定时用**系统默认浏览器**；
 *  - 只读那个浏览器自己的 Bookmarks 文件（Chromium 系），不跨浏览器借书签。
 *
 * 三条纪律（与导入书签一致）：
 *  - **按需读取**：只有搜索态打开时渲染层才调这个 IPC；不在启动时扫、不后台巡逻；
 *  - **只进本机**：书签标题与网址只经 IPC 交给界面，不写盘、不进同步/上报；
 *  - **失败如实**：找不到浏览器 / 对不上数据目录 / 文件读不了，返回 ``error``，
 *    不假装"没有书签"。
 *
 * 缓存 60 秒：同一次搜索里反复输入不重复读盘；浏览器刚改的书签最迟 1 分钟后可见。
 */
import { createHash } from 'node:crypto';
import { pickBrowserDataDir } from '../shared/browser-match.ts';
import {
  BOOKMARK_SEARCH_MAX,
  EMPTY_BOOKMARK_SEARCH,
  type BookmarkSearchItem,
  type BookmarkSearchSnapshot,
} from '../shared/bookmark-match.ts';
import { CAPACITY } from '../shared/schema/common.ts';
import { listBrowserDataDirsAt, scanBookmarkDir } from './bookmarks.ts';
import { getBrowserPreference } from './browserPref.ts';
import { scanBrowsers } from './browsers.ts';

const CACHE_TTL_MS = 60_000;

interface CacheEntry {
  exe: string;
  at: number;
  snapshot: BookmarkSearchSnapshot;
}

let cache: CacheEntry | null = null;
let inflight: { exe: string; promise: Promise<BookmarkSearchSnapshot> } | null = null;

/** 网址 → 稳定的书签 id（只用于 React key / 图标缓存，不是安全边界）。 */
export function bookmarkIdOf(url: string): string {
  return `bm-${createHash('sha1').update(url).digest('hex').slice(0, 16)}`;
}

/** 设置里的浏览器（优先）或系统默认浏览器；都没有则 null。 */
async function resolveSourceExe(): Promise<{ exe: string; source: 'browser' | 'system' } | null> {
  const pref = (getBrowserPreference() ?? '').trim();
  if (pref.length > 0) return { exe: pref, source: 'browser' };
  try {
    const browsers = await scanBrowsers();
    const fallback = browsers.find((b) => b.isDefault);
    if (fallback !== undefined) return { exe: fallback.path, source: 'system' };
  } catch {
    /* 注册表读不到 = 没有系统默认浏览器可查；下面如实返回"没有来源" */
  }
  return null;
}

/** 一个数据目录 → 搜索条目（去重、限长）。 */
function toItems(sources: Awaited<ReturnType<typeof scanBookmarkDir>>): BookmarkSearchItem[] {
  const out: BookmarkSearchItem[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    for (const bookmark of source.items) {
      if (out.length >= BOOKMARK_SEARCH_MAX) return out;
      const url = bookmark.url.trim();
      /* EntrySchema 对网址有 2048 上限：合成临时入口后要过校验，超长的宁可不要。 */
      if (url.length === 0 || url.length > CAPACITY.MAX_URL_LEN || seen.has(url)) continue;
      seen.add(url);
      out.push({
        id: bookmarkIdOf(url),
        title: bookmark.title.trim() || url,
        url,
        browser: source.browser,
        profile: source.profile,
      });
    }
  }
  return out;
}

async function loadSnapshot(exe: string, source: 'browser' | 'system'): Promise<BookmarkSearchSnapshot> {
  const dirs = await listBrowserDataDirsAt(process.env.LOCALAPPDATA ?? '', process.env.APPDATA ?? '');
  const picked = pickBrowserDataDir(exe, dirs);
  if (picked === null) {
    /* 最常见原因：默认浏览器是 Firefox（不支持）或 exe 是手动挑的程序。如实说明，
       界面据此不显示书签段；设置页的提示已经说明"只支持 Chromium 系浏览器"。 */
    return {
      items: [],
      scannedAt: null,
      browserName: null,
      source,
      error: '没有找到这个浏览器的书签目录（只支持 Chromium 系浏览器）',
    };
  }
  const items = toItems(await scanBookmarkDir(picked.dir, picked.name));
  return {
    items,
    scannedAt: new Date().toISOString(),
    browserName: picked.name,
    source,
    error: null,
  };
}

/** 测试用：清掉缓存与在途请求。 */
export function resetBookmarkSearchCache(): void {
  cache = null;
  inflight = null;
}

/**
 * 取书签搜索索引（渲染层在搜索态打开时调用）。
 * 永远不抛错：失败返回带 ``error`` 的空快照。
 */
export async function getBookmarkSearchSnapshot(force = false): Promise<BookmarkSearchSnapshot> {
  const resolved = await resolveSourceExe();
  if (resolved === null) {
    return {
      ...EMPTY_BOOKMARK_SEARCH,
      error: '没能确定用哪个浏览器，未读取书签',
    };
  }
  const { exe, source } = resolved;
  if (!force && cache !== null && cache.exe === exe && Date.now() - cache.at < CACHE_TTL_MS) {
    return cache.snapshot;
  }
  if (inflight !== null && inflight.exe === exe) return inflight.promise;

  const promise = loadSnapshot(exe, source)
    .catch((): BookmarkSearchSnapshot => ({
      items: [],
      scannedAt: null,
      browserName: null,
      source,
      error: '读取浏览器书签失败（文件可能被占用或格式不认识）',
    }))
    .then((snapshot) => {
      /* 只缓存成功读取的；失败下次搜索会重试。 */
      if (snapshot.error === null) cache = { exe, at: Date.now(), snapshot };
      if (inflight?.promise === promise) inflight = null;
      return snapshot;
    });
  inflight = { exe, promise };
  return promise;
}
