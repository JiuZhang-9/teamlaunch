/**
 * V-04 窗口内搜索结果。
 *
 * 三条纪律：
 *  - 入口搜索**只作用于当前 Tab**（跨 Tab 混合会让用户搞不清搜到的东西属于谁）；
 *  - 防抖 120ms 内保留上一次结果，不闪空；
 *  - Enter 打开后**不关闭搜索态**（用户经常要连开好几个入口）。
 *
 * 1.4.0（2026-10-27）：结果区改用与快捷窗口共用的 `PaletteResults`——
 * 剪贴板候选、收藏、最近打开、本机程序与面板走同一套构造与去重逻辑。
 * 主窗口不再显示 Alt+序号，但右键菜单与快捷窗口共用（1.12.2 起）。
 *
 * 1.8.7（2026-11-15）：从「替换整个内容区」改成「顶部浮层卡」——外壳把本组件装进一张
 * 限高（面板 50%）的圆角卡片，底下当前页透出并被遮罩压暗。因此根节点从 h-full 换成
 * flex-1 min-h-0（高度由卡片约束，超出时 PaletteResults 自己滚动），并自带卡内边距。
 */
import { PaletteResults } from '../components/organisms/PaletteResults.tsx';
import type { PaletteHit } from '../lib/palette-source.ts';
import { useSettings } from '../store/settingsStore.tsx';
import type { EntryRuntime } from '../store/workbenchStore.tsx';
import type { Entry } from '../../shared/schema/entry.ts';

export interface WindowSearchViewProps {
  query: string;
  hits: PaletteHit[];
  /** 防抖未完成：计数行显示「搜索中…」，但旧结果保留 */
  debouncing: boolean;
  /** 搜索框聚焦且还没输入：显示收藏 / 最近打开的图标格。 */
  quickAccess: boolean;
  tabLabel: string;
  icons: Record<string, string | null>;
  runtime: Record<string, EntryRuntime>;
  selectedIndex: number;
  onSelectIndex(i: number): void;
  onOpen(hit: PaletteHit): void;
  /** 剪贴板新内容 / 本机程序行的「加为入口」。 */
  onAddToPersonal(hit: PaletteHit): void;
  /** 最近打开里未加入入口的项 → 个人入口（右键「添加到入口（固定到快捷栏）」）。 */
  onAddRecentEntry?(hit: PaletteHit): void;
  /** 最近打开里未加入入口的项 → 加为入口并收藏（右键「添加收藏」）。 */
  onFavoriteRecent?(hit: PaletteHit): void;
  /** 最近打开记录总数（含被开关隐藏的直接项）：标题行与「已隐藏」提示用。 */
  recentCount: number;
  onClear(): void;
  programScanning: boolean;
  programError: string | null;
  teamUnavailable: boolean;
  /** 收藏拖拽排序（1.10.0）：传拖动后的可见收藏 id 顺序给主进程。 */
  onReorderFavorites?(orderedIds: string[]): void;
  /** 收藏 / 取消收藏（1.12.0）：收藏格右上角 X、最近打开格右上角星标。 */
  onToggleFavorite?(entryId: string): void;
  /** 该入口当前是否已收藏（右键菜单用；主窗口不传 enableFavoriteMenu）。 */
  isFavorite?(entryId: string): boolean;
  /** 右键「打开文件目录」（2026-12-19）：应用与文件夹才有。 */
  onReveal?(entry: Entry): void;
  /** 网页搜索（1.11.0）：查询非空且不像网址/路径时，结果区底部显示一行。 */
  webSearch?: { query: string; engine?: string; onRun(): void };
}

export function WindowSearchView({
  query, hits, debouncing, quickAccess, tabLabel, icons, runtime, selectedIndex, onSelectIndex, onOpen, onAddToPersonal, onAddRecentEntry, onFavoriteRecent, recentCount, onClear,
  programScanning, programError, teamUnavailable, onReorderFavorites, onToggleFavorite, isFavorite, onReveal, webSearch,
}: WindowSearchViewProps) {
  const { settings, patch } = useSettings();
  return (
    <div data-tl-search-surface className="flex min-h-0 flex-1 flex-col px-3 pb-1 pt-3">
      <p className="t-2xs mb-2 shrink-0 px-2 text-[var(--muted)]" aria-live="polite">
        {debouncing
          ? '搜索中…'
          : quickAccess
            ? '输入名称搜索入口和本机程序'
            : `找到 ${hits.length} 个结果 · ${tabLabel}`}
      </p>
      <PaletteResults
        hits={hits}
        query={query}
        selectedIndex={selectedIndex}
        onSelectIndex={onSelectIndex}
        iconFor={(id) => icons[id] ?? null}
        onOpen={onOpen}
        onAddToPersonal={onAddToPersonal}
        onAddRecentEntry={onAddRecentEntry}
        onFavoriteRecent={onFavoriteRecent}
        recentCount={recentCount}
        recentIncludeUnlisted={settings.recentIncludeUnlisted}
        onToggleRecentIncludeUnlisted={(next) => void patch({ recentIncludeUnlisted: next })}
        onToggleFavorite={onToggleFavorite}
        isFavorite={isFavorite}
        onReveal={onReveal}
        enableFavoriteMenu
        showAltHints={false}
        scope="entries"
        /* 方格模式（1.9.0）：86×86 正方格自适应列数，一行放更多（用户反馈扁格太宽）。 */
        tileSquare
        programScanning={programScanning}
        programError={programError}
        teamUnavailable={teamUnavailable}
        onClear={onClear}
        rowGlyphSize={24}
        rowIconSize={24}
        phaseFor={(id) => {
          const rt = runtime[id];
          return rt?.phase === 'opening' ? 'opening' : rt?.phase === 'failed' ? 'failed' : 'idle';
        }}
        onReorderFavorites={onReorderFavorites}
        webSearch={webSearch}
      />
    </div>
  );
}
