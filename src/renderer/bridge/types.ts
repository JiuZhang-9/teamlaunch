/**
 * window.tl 抽象层的类型契约 —— 渲染层与宿主能力之间的唯一接口。
 *
 * 铁律：渲染层任何文件都不得 import electron（见 eslint no-restricted-imports）。
 * 浏览器预览（无 window.tl）时自动回落到 mocks/ 下的模拟实现，UI 必须完整可交互。
 */

import type { TeamConfig } from '../../shared/schema/config.ts';
import type { PersonalConfig, Settings } from '../../shared/schema/local.ts';
import type { FeedbackItem } from '../../shared/schema/feedback.ts';
import type { Entry } from '../../shared/schema/entry.ts';
import type { ProgramIndexSnapshot } from '../../shared/schema/programs.ts';
import type { GlobalHotkeyKind } from '../../shared/app-hotkeys.ts';
import type { FavoriteItem } from '../../shared/favorites.ts';
import type { BookmarkSearchSnapshot } from '../../shared/bookmark-match.ts';

export type { FavoriteItem } from '../../shared/favorites.ts';
export type { ProgramIndexSnapshot, ProgramItem } from '../../shared/schema/programs.ts';
export type { BookmarkSearchItem, BookmarkSearchSnapshot } from '../../shared/bookmark-match.ts';

/* ------------------------------------------------------------------ *
 * 同步：8 态 + offlineReason + hasCache（架构 v1.4 T3.6 / T3.6.1）
 * 这三个值一律由同步服务写入，UI 只做「枚举 → 视觉」映射，禁止推导。
 * ------------------------------------------------------------------ */

export const SYNC_STATES = [
  'NEVER_SYNCED',
  'SYNCING',
  'ONLINE_LATEST',
  'ONLINE_UPDATE_PENDING',
  'OFFLINE_CACHED',
  'OFFLINE_EMPTY',
  'SYNC_DATA_REJECTED',
  'SYNC_FAILED_UNKNOWN',
] as const;
export type SyncState = (typeof SYNC_STATES)[number];

export const OFFLINE_REASONS = [
  'SERVICE_NOT_FOUND',
  'NETWORK_UNREACHABLE',
  'UNKNOWN',
  'CONNECTION_BLOCKED',
] as const;
export type OfflineReason = (typeof OFFLINE_REASONS)[number];

/** 同步服务推给渲染层的唯一快照形态。 */
export interface SyncSnapshot {
  state: SyncState;
  offlineReason: OfflineReason | null;
  /** 本机是否有一次成功同步留下的缓存。禁止由 UI 从"文件存在"或"卡片数"推断。 */
  hasCache: boolean;
  /** 最近一次成功同步的时刻（UTC ISO）；从未成功同步时为 null。 */
  lastSyncedAt: string | null;
  /** 缓存对应的团队版本号。 */
  revision: number | null;
  /** 有缓存时的团队配置；OFFLINE_EMPTY 时为 null。 */
  config: TeamConfig | null;
}

/* ------------------------------------------------------------------ *
 * 打开入口的结果：本机可判定的失败原因（AC-12）
 * ------------------------------------------------------------------ */

export const OPEN_FAILURES = [
  'NOT_INSTALLED',
  'PATH_MISSING',
  'NO_PERMISSION',
  'INVALID_URL',
  'LINK_UNAVAILABLE',
  'UNKNOWN',
] as const;
export type OpenFailure = (typeof OPEN_FAILURES)[number];

export type OpenResult =
  | { ok: true; /** 指定浏览器不可用、已回落系统默认浏览器打开 */ usedFallback?: true }
  | { ok: false; failure: OpenFailure };

/** 剪贴板快捷添加的识别结果（与 main/picker.ts 的 IdentifyResult 结构一致，改两处要同步）。 */
export type IdentifyResult =
  | { kind: 'web'; url: string; name: string }
  | { kind: 'app'; target: string; sourcePath: string | null; args: string | null; cwd: string | null; name: string }
  | { kind: 'folder'; target: string; name: string }
  | { kind: 'none'; reason: string };

/** 「在本机重新定位」结果：cancelled = 用户取消（不算失败、不提示错误）。 */
export type RelocateResult = { ok: true } | { ok: false; reason: 'cancelled' | OpenFailure };

/** 「打开文件目录」结果（与主进程 revealEntryTarget 一致）：失败如实返回原因。 */
export type RevealResult = { ok: true } | { ok: false; reason: OpenFailure };

/** 自动更新事件（与 main/updater.ts 的 AppUpdateEvent 结构一致，改两处要同步）。 */
export type AppUpdateEvent =
  | { type: 'available'; version: string }
  /** 后台下载进度（主进程已节流到约 4 次/秒；100% 与 0% 永远放行）。 */
  | { type: 'progress'; version: string; percent: number }
  | { type: 'downloaded'; version: string };

/** 更新源（与 main/updater.ts 的 UpdateSource 一致，改两处要同步）。 */
export type UpdateSource = 'github' | 'mirror';

/**
 * 更新器状态快照（与 main/updater.ts 的 AppUpdateStatus 结构一致，改两处要同步）。
 *
 * 刻意不走推送：状态行只在打开设置或点「检查更新」时读一次，
 * 推送会把"每次周期检查"都变成一次渲染层唤醒。
 */
export interface AppUpdateStatus {
  /** 检查链是否已启用（只有打包版启用）。 */
  active: boolean;
  /** 是否会自动检查（设置项 autoCheckUpdates）；false = 只有手点「检查更新」才发请求。 */
  autoCheck: boolean;
  currentVersion: string;
  /** 最近一轮实际采用的源；null = 两个源都够不着（是常态，不是故障）。 */
  source: UpdateSource | null;
  /** 最近一轮的结论：已是最新 / 两个源都够不着；null = 还没跑过一轮。 */
  lastResult: 'latest' | 'unreachable' | null;
  availableVersion: string | null;
  /** 下载完成、等待用户确认安装。 */
  readyToInstall: boolean;
  /** 后台下载进度（0–100）；null = 当前没有在下载。工作区小窗的进度环读它。 */
  downloadPercent: number | null;
  /** 最近一轮失败的可读原因；null = 本轮没失败。 */
  lastError: string | null;
  /** 最近一次检查完成时间（ISO）。 */
  lastCheckedAt: string | null;
}

/** 「立即更新并重启」的结果（与 main/updater.ts 的 InstallUpdateResult 一致）。 */
export interface InstallUpdateResult {
  ok: boolean;
  /** ok=false 时能直接显示给用户的原因。 */
  reason?: string;
}

/** 收藏（2026-10-30 统一）：数据模型与纯函数在 shared/favorites.ts。 */

/**
 * 连锁收藏（2026-10-19 用户要求）：把"多选出来的一串入口 + 间隔"存成一条可复用的一键启动。
 * 同样只存入口 id（内容以当下为准）——被删掉的入口启动时如实跳过。
 */
export interface SavedChain {
  id: string;
  name: string;
  entryIds: string[];
  /** 每步之间的等待毫秒数（保存时的设置值，之后不再跟随设置变化）。 */
  intervalMs: number;
  createdAt: string;
}

/**
 * 浏览器书签（Chrome / Edge，2026-10-17）：只在用户显式打开「导入书签」时读一次本机文件。
 * 书签含个人隐私（标题与网址）——**只经 IPC 交给界面供勾选，绝不进入同步/上报链路**。
 */
export interface BookmarkItem {
  title: string;
  url: string;
}

export interface BookmarkSource {
  browser: string;
  profile: string;
  path: string;
  items: BookmarkItem[];
}

/**
 * 检测到的 Chromium 系浏览器（2026-10-18 用户要求"先识别浏览器，再选择读取"）。
 * 这一步**只看目录结构**：`profiles` 为空的浏览器是"装了但还没产生书签文件"。
 */
export interface BookmarkBrowser {
  id: string;
  name: string;
  profiles: string[];
}
/* ------------------------------------------------------------------ *
 * 反馈投递三态（AC-13 / AC-13a）：PENDING 落盘即成立，SENT 仅服务端确认
 * ------------------------------------------------------------------ */

export type FeedbackDelivery =
  | { status: 'PENDING'; queuedAt: string }
  | { status: 'SENT' }
  | { status: 'DROPPED'; reason: 'EXPIRED' | 'QUEUE_FULL' }
  | { status: 'RATE_LIMITED' };

/* ------------------------------------------------------------------ *
 * 发布（AC-06）与诊断（AC-17 / K-01）
 * ------------------------------------------------------------------ */

export const PUBLISH_ERRORS = [
  'REVISION_CONFLICT',
  'INSTANCE_MISMATCH',
  'SIGNATURE_INVALID',
  'VALIDATION_FAILED',
  'PAYLOAD_TOO_LARGE',
  'RATE_LIMITED',
  'NETWORK_UNREACHABLE',
] as const;
export type PublishError = (typeof PUBLISH_ERRORS)[number];

export type PublishOutcome =
  | { ok: true; revision: number; changedCount: number }
  | { ok: false; error: PublishError };

export type DiagnosticLevel = 'ok' | 'warn' | 'bad';

export interface DiagnosticRow {
  key: string;
  value: string;
  level: DiagnosticLevel;
  /** 未持令牌的员工视角：服务端侧字段一律占位（不要留空白或 ***） */
  locked?: boolean;
}

export interface DiagnosticConclusion {
  level: 'warn' | 'bad';
  title: string;
  detail: string;
  actions: Array<{ id: 'switch-guide' | 'repair' | 'view-settings'; label: string }>;
}

export interface DiagnosticSnapshot {
  rows: DiagnosticRow[];
  conclusion: DiagnosticConclusion | null;
  raw: string;
}

/* ------------------------------------------------------------------ *
 * 个人入口导入（两段式）
 * ------------------------------------------------------------------ */

/** 冲突处置只有这三种，没有任何"默认覆盖"的分支（AC-15）。 */
export type ConflictAction = 'skip' | 'overwrite' | 'copy';
/** `ask` 是默认：不显式选过就不许走覆盖。 */
export type ConflictPolicy = 'ask' | ConflictAction;

export interface ImportConflict {
  /** 导入文件里的 id —— 逐项决定的键用的是这个，不是现有 id。 */
  incomingId: string;
  incomingName: string;
  existingId: string;
  existingName: string;
  /** id 重复 = 同一条；target 重复 = 目标一致但 id 不同。 */
  kind: 'id' | 'target';
}

export interface ImportPreview {
  /** 导入文件中的入口总数（含重复 id）。 */
  total: number;
  added: number;
  overwritten: number;
  conflicts: ImportConflict[];
}

export type ImportPreviewResult =
  | { ok: true; preview: ImportPreview }
  | { ok: false; reason: string; details?: string[] };

export interface ImportApplied {
  added: number;
  overwritten: number;
  skipped: number;
  copied: number;
}

export type ImportCommitResult =
  /**
   * 回带落盘后的规范配置（与 `PersonalSaveResult.ok:true` 同一形态），
   * 供调用方刷新本地缓存——否则导入成功后 `get()` 仍返回旧值，
   * 界面上就是"导入了但没变化"，和"保存了但没变化"是同一个 bug 的第二个入口。
   */
  | { kind: 'applied'; result: ImportApplied; config: PersonalConfig }
  /** ask 且仍有未决定的项：不落盘，把冲突清单交回界面。 */
  | { kind: 'needs-decision'; conflicts: ImportConflict[] }
  /** 提交阶段被容量闸拦下（文件合法、无冲突，但合并后超限）：未做任何改动。 */
  | { kind: 'error'; reason: string };

export type PersonalSaveResult =
  /** 回带落盘后的规范配置（schema 补齐默认值后的那份），供调用方刷新本地缓存。 */
  | { ok: true; config: PersonalConfig }
  /**
   * 未通过 schema 或容量闸：**一个字节都不写**。
   * 返回而不是抛错——抛出去在界面上就是"点了保存没反应"，与静默失败无法区分。
   */
  | { ok: false; reason: string; details?: string[] };

export interface ImportDecisions {
  policy: ConflictPolicy;
  perEntry?: Record<string, ConflictAction>;
}

/* ------------------------------------------------------------------ *
 * 宿主能力总接口
 * ------------------------------------------------------------------ */

/** 仅浏览器预览提供的演示开关（产品 UI 里不存在这些东西）。 */
export interface DemoControls {
  feedbackMode: 'online' | 'offline' | 'rate_limited';
  setFeedbackMode(mode: 'online' | 'offline' | 'rate_limited'): void;
  publishError: PublishError | null;
  setPublishError(error: PublishError | null): void;
  diagnosticsScenario: 'normal' | 'public-network' | 'firewall-missing';
  setDiagnosticsScenario(s: 'normal' | 'public-network' | 'firewall-missing'): void;
}

/** 网页搜索（1.11.0）：用浏览器默认搜索引擎打开结果页。 */
export interface WebSearchEngineInfo {
  /** 引擎显示名（如「百度」）；读不到回退时是「Bing」。 */
  engine: string;
  /** 引擎来源浏览器（如「Google Chrome」）；回退时为 null。 */
  browser: string | null;
  /** browser = 来自浏览器默认配置；fallback = 读不到时的兜底。 */
  source: 'browser' | 'fallback';
}

export interface WebSearchRunResult extends WebSearchEngineInfo {
  ok: boolean;
  /** 打开失败的真实原因（成功时无）。 */
  reason?: string;
}

export interface TeamLaunchApi {
  readonly kind: 'electron' | 'mock';
  /**
   * 预热完成信号（R23，2026-10-17）。
   *
   * `settings.get()` / `personal.get()` / `sync.snapshot()` 是**同步**读缓存；
   * 首帧早于 preload 预热完成时，读到的是默认值（隐私门重弹、「个人入口」空白）。
   * 渲染层挂载后 `await api.ready` 再重取一次缓存即可对齐真值——首帧仍不挂 loading。
   */
  readonly ready: Promise<void>;
  /**
   * 真实运行中的应用版本（主进程经 additionalArguments 下发）。
   * 空串 = 拿不到（浏览器预览 Harness），调用方回落到构建期常量 `__APP_VERSION__`。
   * 界面显示版本一律走 `lib/appVersion.ts` 的 APP_VERSION，不要直接用构建期常量。
   */
  readonly appVersion: string;
  readonly demo?: DemoControls;

  entries: {
    open(entryId: string): Promise<OpenResult>;
    /** 直接按入口对象打开（不经 id 解析）：编辑态草稿未发布，id 解析不到它。 */
    openObject(entry: Entry): Promise<OpenResult>;
    /**
     * 本机图标提取（data URL）；取不到返回 null，由 UI 回退 Lucide。
     * 直传入口对象而非 id（与 openObject 同构）：团队入口的编辑草稿/未发布改动
     * 在主进程反查不到（resolveEntry 只认已发布配置与个人落盘），按 id 查会
     * 拿到旧引用（已发布的表情）或 null（草稿新建）——换图标永远"不生效"。
     */
    icon(entry: Entry): Promise<string | null>;
    copyTarget(entryId: string): Promise<boolean>;
    /**
     * 多选批量复制：传入口对象数组，主进程逐个取目标后**一次**写入多行（每行一条）。
     * 循环调 copyTarget 只会互相覆盖剪贴板，所以单独开一条通道。
     */
    copyMany(entries: Entry[]): Promise<boolean>;
    /**
     * 打开文件所在的目录并在资源管理器中选中它（2026-12-19，右键「打开文件目录」）。
     * 直传入口对象：最近打开里未加入入口项的 id 是渲染层合成的，主进程按 id 反查不到。
     */
    reveal(entry: Entry): Promise<RevealResult>;
    openExternal(url: string): Promise<void>;
    /**
     * 打开系统选择框，让用户从本机挑一个程序或文件夹。
     *
     * 一个对话框不能同时选文件和文件夹（Windows 限制），所以由调用方先定 kind。
     * 快捷方式会被解析成真实 exe 路径，同时保留 .lnk 原路径（sourcePath）。
     */
    pick(kind: 'app' | 'folder'): Promise<PickResult>;
    /** 扫描本机入口点（开始菜单 / 桌面 / 任务栏 / 已安装程序），返回候选（去重、排序、有上限）。 */
    scanStartMenu(): Promise<ScanResult>;
    /** 剪贴板快捷添加（方案 A）：识别一段文本可否快速成入口；kind=none 时给可读原因。 */
    identify(text: string): Promise<IdentifyResult>;
    /**
     * 取网页标题（新建网页入口时把名称从域名升级成真实标题用）。
     * 超时 5 秒、只读前 64KB；**任何失败都返回 null**，调用方回落到域名。
     */
    pageTitle(url: string): Promise<string | null>;
    /** 在本机重新定位应用入口：选一次、本机记住、立刻尝试打开。 */
    relocate(entry: Entry): Promise<RelocateResult>;
  };

  /** 网页搜索（1.11.0）：用目标浏览器的默认搜索引擎新标签打开结果页。 */
  webSearch: {
    /** 用浏览器默认搜索引擎打开当前词的搜索结果页（不写最近打开）。 */
    run(query: string): Promise<WebSearchRunResult>;
    /** 读当前会用的引擎名与来源（只读解析，不打开浏览器）。 */
    info(): Promise<WebSearchEngineInfo>;
  };

  /** 收藏（本机持久化；主页与快捷窗口共用同一份）。 */
  favorites: {
    get(): Promise<FavoriteItem[]>;
    /** 单条收藏 / 取消收藏；返回主进程落盘后的完整列表（跨窗口一致）。 */
    toggle(entryId: string): Promise<FavoriteItem[]>;
    /** 完整替换（只用于首次迁移旧「固定」数据）。 */
    save(list: FavoriteItem[]): Promise<FavoriteItem[]>;
    /** 多选批量：一次设定成同一个状态；返回落盘后的完整列表。 */
    setMany(entryIds: string[], on: boolean): Promise<FavoriteItem[]>;
    /** 手动排序（1.10.0）：按拖动后的 id 顺序重写 sort；返回落盘后的完整列表。 */
    reorder(orderedIds: string[]): Promise<FavoriteItem[]>;
  };

  /** 连锁收藏（本机持久化，2026-10-19）：保存/读取"一串入口 + 间隔"的一键启动。 */
  chains: {
    get(): Promise<SavedChain[]>;
    save(list: SavedChain[]): Promise<void>;
  };

  /**
   * 连锁的窗口位置记忆（2026-10-19 进阶需求）：把"应用窗口/文件夹窗口的位置与大小"
   * 记一次，连锁启动时对记过的那些窗口摆位。匹配按 exe 路径 / 文件夹 URL 做（详见 main/windowLayout.ts）。
   */
  windowLayout: {
    /** 记一次：调用前请把要记的窗口都开着并摆好。 */
    capture(chainId: string, steps: Array<{ entryId: string; kind: 'app' | 'folder'; target: string }>): Promise<{ saved: number; missing: string[]; reason?: string }>;
    /** 摆一条（连锁启动每一步调用；没记过的直接跳过，不打扰）。 */
    apply(chainId: string, entryId: string): Promise<{ ok: boolean; reason?: string }>;
    /** 这条连锁记过几条。 */
    info(chainId: string): Promise<number>;
    clear(chainId: string): Promise<boolean>;
  };

  /**
   * 本机用量统计（2026-10-17 用户拍板"仅本机记录"）：入口点击结果与功能使用次数，
   * 只写 userData/config/usage-stats.json——**不上报、不进 UI**。失败静默（绝不连累打开入口）。
   */
  usage: {
    bump(event: { kind: 'entry' | 'feature'; key: string; ok?: boolean }): Promise<boolean>;
  };

  /**
   * 浏览器书签（Chromium 系）：两步走——先识别装了哪些浏览器（不读书签内容），
   * 用户选定后再读那一个浏览器的书签。全程**只读**，结果只给界面勾选用，
   * 不写任何同步/上报通道。
   */
  bookmarks: {
    browsers(): Promise<BookmarkBrowser[]>;
    scan(browserId: string): Promise<BookmarkSource[]>;
    /**
     * 搜索书签（2026-12-04，1.12.0）：按「设置·通用·打开网页的浏览器」读取它的书签；
     * 未指定时用系统默认浏览器。只在搜索态打开时调用；只读、只进本机、不进同步/上报。
     */
    searchIndex(): Promise<BookmarkSearchSnapshot>;
  };

  /** 设置·关于页：随包分发的内容（目前只有更新日志）。读不到返回 null，界面如实说明。 */
  about: {
    changelog(): Promise<string | null>;
  };

  /**
   * 系统通知（2026-10-19 用户要求"右下角弹窗改成全局的 Windows 弹窗"）。
   * 只给"值得在应用外也知道"的事（新公告 / 新版本）；交互内的即时反馈继续用应用内 Toast。
   * 返回 false = 系统不支持或被系统设置吞掉（不抛错，功能不受影响）。
   */
  notify: {
    system(payload: { title: string; body: string }): Promise<boolean>;
  };

  /**
   * 拖拽添加（2026-10-19 用户要求）：把桌面图标 / 文件夹拖进窗口时，取被拖文件的真实路径。
   * 渲染层拿不到 fs，也拿不到 File.path（Electron 32+ 已移除）——统一走这里。
   * 取不到路径返回空串（调用方据此跳过并如实提示）。
   */
  files: {
    pathFor(file: File): string;
  };

  /** 自动更新（打包版才有行为；开发态 install 不会被执行——入口根本不启动）。 */
  updater: {
    /**
     * 静默安装已下载的更新并重启。
     * per-user 安装无提权、秒装；per-machine 安装会要一次管理员确认。
     * ok=false 时 reason 是能直接给用户看的一句话（例如安装包不在了）。
     */
    install(): Promise<InstallUpdateResult>;
    /** 打开更新分发目录（管理员把构建产物放进来）。 */
    openUpdatesFolder(): Promise<boolean>;
    /** 手动跑一轮检查，返回检查后的状态。 */
    check(): Promise<AppUpdateStatus>;
    /** 读当前更新状态（设置页状态行）。 */
    status(): Promise<AppUpdateStatus>;
  };

  sync: {
    snapshot(): SyncSnapshot;
    subscribe(listener: (s: SyncSnapshot) => void): () => void;
    refresh(): Promise<void>;
    /** 挂载后主动拉一次当前快照：preload 预热与首帧有竞态，推送可能还没来。 */
    pull(): Promise<SyncSnapshot>;
    /** 仅 mock 传输层提供：让预览 Harness 演示 8 态（不是 UI 推导的口子）。 */
    demoForce?(patch: Partial<Pick<SyncSnapshot, 'state' | 'offlineReason' | 'hasCache'>>): void;
  };

  settings: {
    get(): Settings;
    patch(patch: Partial<Settings>): Promise<Settings>;
  };

  personal: {
    get(): PersonalConfig;
    /**
     * 保存走与导入同一道容量闸 + schema 校验，失败返回可展示的原因而不抛错。
     * 以前这里是无条件写盘（不过任何闸），上限因此可以被绕过。
     */
    save(config: PersonalConfig): Promise<PersonalSaveResult>;
    exportJson(): Promise<{ ok: true; path: string; count: number } | { ok: false; reason: string }>;
    /**
     * 导入两段式（与后端 personal.service 的 previewImport / commitImport 一一对应）。
     *
     * 顺序不可颠倒：**先预览（不读写现有数据）→ 有冲突就逐项问 → 再提交**。
     * 预览过关不代表提交一定成功：文件合法、无冲突、但合并后总数超限的情况，
     * 预览会通过而提交被拦（容量闸在落盘前）。UI 必须能呈现这个失败。
     */
    previewImport(text: string, current: PersonalConfig): Promise<ImportPreviewResult>;
    commitImport(text: string, decisions: ImportDecisions): Promise<ImportCommitResult>;
    /**
     * 文件损坏诊断（R25，2026-10-17）。
     *
     * `config/personal.json` 被手改坏时（少字段 / 字段名写错），`get()` 会返回**空配置**
     * ——那和"本来就没有个人入口"在界面上完全一样。这条通道给界面一个如实说明的机会：
     * 磁盘上的原文件没有被改动，修好它再重启即可恢复。
     */
    corruption(): Promise<{ corrupt: boolean; reason: string | null }>;
  };

  feedback: {
    submit(item: FeedbackItem): Promise<FeedbackDelivery>;
  };

  publish: {
    /**
     * 发布必须携带**完整草稿**与它基于的版本号：服务端按 baseRevision 做乐观并发、
     * 按草稿内容生成新版本。此前只传 summary，服务端拿不到配置，发布从未真正成功过。
     */
    put(req: PublishRequestPayload): Promise<PublishOutcome>;
  };

  diagnostics: {
    fetch(): Promise<DiagnosticSnapshot | null>;
    repair(): Promise<boolean>;
  };

  /**
   * 管理员口令：**必须先能设置，再谈验证**。
   *
   * 只暴露 unlock 时，全新安装的机器没有任何途径写入口令——用户输什么都是错的，
   * 而且界面不会告诉他"你还没设置过"。所以 status / enroll / unlock 三者是一套：
   *   status → 未设置则走 enroll（设置 + 直接进入已解锁，不要求再输一遍）
   *          → 已设置则走 unlock
   * enroll 失败的原因一律用通用文案，不回传"至少 N 位"之类的规则（PRD §14.1）。
   */
  admin: {
    status(): Promise<AdminStatus>;
    enroll(passphrase: string): Promise<{ ok: boolean; reason?: string }>;
    unlock(passphrase: string): Promise<{ ok: boolean }>;
    /** 本机匿名设备标识（identity.json），设置页展示用。 */
    deviceId(): Promise<string>;
  };

  /**
   * 「设置 · 通用 · 打开网页的浏览器」的候选列表。
   * 只读注册表（Clients\StartMenuInternet），不做任何本机写入；默认浏览器按 UserChoice 标注。
   */
  browsers: {
    list(): Promise<BrowserInfo[]>;
  };

  /** 迷你面板窗口（palette）的专属控制：渲染层 Esc/关闭动作请主进程收起窗口。 */
  palette: {
    hide(): Promise<void>;
    /**
     * 主窗口 Ctrl+Tab → 快捷面板（2026-10-21 用户要求「主窗口和快捷搜索栏互换」）。
     * 托盘开启时主窗口隐藏到托盘；托盘关着时主窗口留在后面、面板盖上来。
     */
    show(): Promise<boolean>;
    /**
     * 「进入主窗口」（2026-10-18 用户要求"调出该窗口后能一键进入主窗口"）：
     * 收起面板 → 还原（如果最小化）→ 显示并聚焦主窗口。不改动任何数据。
     */
    openMain(): Promise<boolean>;
    /**
     * 面板里「加为入口」：主进程收起面板、唤起并聚焦主窗口，把文本转给主窗口，
     * 由主窗口走与 Ctrl+V 粘贴添加同一套预填编辑器（面板窗口装不下对话框）。
     */
    quickAdd(text: string): Promise<boolean>;
  };

  /**
   * 本机程序索引（2026-10-24）：快捷窗口搜索开始菜单里的程序。
   *
   * 只读内存缓存：索引在主进程构建并落盘，渲染层不发起扫描（面板打开预算是 80ms 级）。
   * 索引里的条目**不是入口**——不占容量、不同步，`Ctrl+回车` 才走既有添加流程。
   */
  programs: {
    /** 当前快照（preload 同步缓存，首帧即可用）。 */
    snapshot(): ProgramIndexSnapshot;
    /** 订阅索引更新（启动扫描 / 文件变化 / 手动刷新都会推送）。 */
    subscribe(cb: (snapshot: ProgramIndexSnapshot) => void): () => void;
    /** 手动重扫开始菜单；返回扫描完成后的快照。 */
    refresh(): Promise<ProgramIndexSnapshot>;
  };

  clipboard: {
    /** 只读剪贴板文本（快捷面板的剪贴板候选行）；单条判定与去重在渲染层做。 */
    read(): Promise<string>;
    write(text: string): Promise<boolean>;
  };

  /**
   * 窗口控制（主进程 `tl:window`）。
   *
   * 三个动作都是 no-return：调用方不做成功/失败分支——窗口操作要么生效要么进程已退出，
   * 中间没有可恢复的失败态。界面上的反馈由 TitleBar 依据 `isMockHost` 决定是否提示，
   * 这样契约保持最简，也避免 UI 去猜"这次到底生效了没有"。
   */
  window: {
    min(): Promise<void>;
    toggleMax(): Promise<void>;
    close(): Promise<void>;
    /** 收起主窗口（2026-12-19）：托盘开启时隐藏到托盘，托盘关闭时最小化；不退出进程。 */
    hide(): Promise<void>;
    /** 浏览器式缩放（百分比 80–150）：窗口不变，字体与内部 UI 等比缩放。 */
    setZoom(zoomPercent: number): Promise<void>;
  };

  /**
   * 主进程推送类事件（preload 转发）。每个方法返回**取消订阅**函数。
   *
   * 这些通道必须由主进程驱动、界面被动消费：
   *  - `onHotkeyConflict`：AC-05。热键注册不上必须告知并引导改键，且**每次会话只提示一次**——
   *    Ctrl+Space 与中文输入法冲突概率很高，反复弹窗会把人烦走。
   *  - `onPaletteShown/Hidden`：迷你面板窗口的 open 状态由主进程驱动（显示/失焦/热键切换）。
   */
  events: {
    onHotkeyConflict(cb: (info: { accelerator: string; kind: GlobalHotkeyKind }) => void): () => void;
    onHotkeyStatus(cb: (info: { registered: boolean; accelerator: string; kind: GlobalHotkeyKind }) => void): () => void;
    /** 面板显示：payload.scope 决定本次是入口搜索还是本机程序搜索。 */
    onPaletteShown(cb: (info: { scope: 'entries' | 'programs' }) => void): () => void;
    onPaletteHidden(cb: () => void): () => void;
    /** 主窗口被重新唤起（热键 / 托盘 / 通知）：搜索框聚焦并重读剪贴板。 */
    onMainShown(cb: () => void): () => void;
    /** 任意窗口改了设置都广播到这里：跨窗口主题/热键/缩放同步的唯一通道。 */
    onSettingsChanged(cb: (settings: Settings) => void): () => void;
    /**
     * 任意窗口改了「个人入口」都广播到这里（2026-10-21）。
     * 快捷面板是独立窗口，各自持有一份 store；没有这条通道时，主窗口新加的入口
     * 在面板里要重启才搜得到。preload 同时会刷新自己的同步缓存，回调里直接读新值即可。
     */
    onPersonalChanged(cb: (config: PersonalConfig) => void): () => void;
    /** 任意窗口改了收藏（主页 / 快捷窗口）都广播完整列表：两个窗口立即一致。 */
    onFavoritesChanged(cb: (list: FavoriteItem[]) => void): () => void;
    /** 自动更新进展：available=发现新版本开始后台下载；downloaded=已就绪可安装。 */
    onAppUpdate(cb: (event: AppUpdateEvent) => void): () => void;
    /** 主进程转发的"把这段文本走一遍粘贴添加"（快捷面板的「加为入口」用）。 */
    onQuickAdd(cb: (text: string) => void): () => void;
    /** 本机程序索引更新（启动扫描 / 开始菜单变化 / 手动刷新）。 */
    onProgramsChanged(cb: (snapshot: ProgramIndexSnapshot) => void): () => void;
    /** 用户点了系统通知：界面据此做"去主页看公告"这类收尾（窗口前台化由主进程已做掉）。 */
    onNoticeClick(cb: () => void): () => void;
  };
}

/** 发布请求载荷：草稿 + 它基于的版本 + 变更说明。 */
export interface PublishRequestPayload {
  summary: string;
  config: TeamConfig;
  baseRevision: number;
}

/**
 * 管理员口令状态。
 *
 * `canEnroll`（这台机器能不能设置口令）与 `enrolled`（口令是否已设置）必须分开：
 * 混为一谈会让全新安装的机器显示"请输入口令"——而口令不存在、也没有设置入口，用户被卡死。
 */
/** 已安装浏览器（`tl:browsers-scan`）：path 是 exe 绝对路径，isDefault 按系统 UserChoice 判定。 */
export interface BrowserInfo {
  name: string;
  path: string;
  isDefault: boolean;
}

export interface AdminStatus {
  enrolled: boolean;
  role: 'admin' | 'member';
  canEnroll: boolean;
}

/** 本机选择框的返回。target 是真实目标，sourcePath 是原始选择（lnk 时两者不同）。 */
export interface PickResult {
  ok: boolean;
  kind: 'app' | 'folder';
  name: string;
  target: string;
  sourcePath: string;
  reason?: string;
}

export interface ScanCandidate {
  name: string;
  target: string;
  sourcePath: string;
  /** 来源标签：开始菜单 / 桌面 / 任务栏 / 已安装程序（只用于界面标注）。 */
  source?: string;
}

export interface ScanResult {
  ok: boolean;
  items: ScanCandidate[];
  reason?: string;
}

declare global {
  interface Window {
    tl?: TeamLaunchApi;
  }
}
