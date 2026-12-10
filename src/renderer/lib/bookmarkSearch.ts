/**
 * 搜索书签索引（2026-12-04，1.12.0）。
 *
 * 只在搜索态打开时向主进程要一次索引；主进程按「设置·通用·打开网页的浏览器」
 * 读取那个浏览器自己的书签（未指定时系统默认），只读、仅本机、不进同步/上报。
 *
 * 为什么不在启动时预取：书签是个人隐私，搜索态没打开就不该碰它；
 * 打开时读一次（主进程缓存 60 秒），用户改浏览器设置后下一次搜索自然换源。
 */
import { useEffect, useState } from 'react';
import { EMPTY_BOOKMARK_SEARCH, type BookmarkSearchSnapshot } from '../../shared/bookmark-match.ts';
import { api } from '../bridge/index.ts';

export function useBookmarkSearch(enabled: boolean): BookmarkSearchSnapshot {
  const [snapshot, setSnapshot] = useState<BookmarkSearchSnapshot>(EMPTY_BOOKMARK_SEARCH);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void api.bookmarks
      .searchIndex()
      .then((next) => {
        if (!cancelled) setSnapshot(next);
      })
      .catch(() => {
        /* 读不到不打扰输入：没有书签结果，其余搜索照常。失败原因在设置页不展示。 */
        if (!cancelled) setSnapshot(EMPTY_BOOKMARK_SEARCH);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return snapshot;
}
