/**
 * 主进程入口 —— 只做装配，不含业务逻辑（Spec §4 代码组织铁律）。
 *
 * 装配顺序有依赖：单实例锁 → 窗口 → IPC → 同步广播 → 热键 → 托盘。
 * 迷你面板在窗口创建后立刻预热（K-D），不等热键第一次按下。
 */
import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import { createMainWindow, getMainWindow, getPalette, preheatPalette, setInitialActiveSurface, setPaletteOpacity, setTrayEnabledGetter, showLastSurface, showPaletteWhenReady } from './windowManager.ts';
import { applyAutoLaunch, launchedByAutostart } from './autoLaunch.ts';
import { loadLastSurface, saveLastSurface } from './surfaceState.ts';
import { logLine } from './appLog.ts';
import { planStartupSurface } from '../shared/startup-surface.ts';
import { registerIpc } from './ipc.ts';
import { bindSyncBroadcast, installSyncService, syncService } from './syncBridge.ts';
import { setAutoCheckEnabled, startAutoUpdater } from './updater.ts';
import { installServerPort } from './serverPort.ts';
import {
  bypassLanProxy,
  createAdminSyncPort,
  createFallbackSyncPort,
  createLocalServerPort,
  startEmbeddedService,
  stopEmbeddedService,
  sweepService,
} from './backendService.ts';
import { registerHotkeys, unregisterAll, type HotkeyReport } from './hotkey.ts';
import { startProgramIndex, stopProgramIndex } from './programIndex.ts';
import { createTray, destroyTray } from './tray.ts';
import { acquireSingleInstanceLock, markQuitting } from './lifecycle.ts';
import { localStore } from './localStore.ts';
import { setBrowserPreference } from './browserPref.ts';
import { ensureDeviceIdentity } from './deviceIdentity.ts';
import { SettingsSchema, type Settings } from '../shared/schema/local.ts';
import { createMemberSyncClient, type MemberSyncClient } from './syncClient.ts';
import { createMemberServerPort } from './memberServerPort.ts';

/**
 * 多档案支持（单机双角色测试用）：`TL_PROFILE=emp` 让该实例用独立数据目录。
 * 必须在 ready 之前、取单实例锁之前设置——锁正是按 userData 目录隔离的，
 * 管理员档案与员工档案因此可以同机并存、互不干扰。
 */
const profile = process.env.TL_PROFILE?.trim();
if (profile && profile !== 'default') {
  app.setPath('userData', path.join(app.getPath('appData'), `TeamLaunch-${profile}`));
}

/* Windows 任务栏身份（2026-12-09）：进程不设 AppUserModelID 时，任务栏找不到应用身份，
   可能显示"未知应用"占位图标（用户实测）。这里与 electron-builder 的 appId 保持一致；
   NSIS 建出的开始菜单快捷方式用的也是这个 id，运行中/固定的按钮与快捷方式才能对上。 */
if (process.platform === 'win32') app.setAppUserModelId('com.teamlaunch.app');

/** 装配期读到的设置，之后由设置面板的 patch 同步更新（客户端按它决定发现与轮询）。 */
let currentSettings: Settings = SettingsSchema.parse({});
let memberClient: MemberSyncClient | null = null;

/* 窗口状态机需要托盘的实时开关（托盘关着时「收起主窗口」只能最小化）。
   这里注入 getter 而不是值：设置里随时可改，热键每次按下都按当时的值决定。 */
setTrayEnabledGetter(() => currentSettings.trayEnabled);

/**
 * 装配后端（D-02：同步服务内嵌在管理员客户端进程内）。
 *
 * 角色闸门在这里：`role === 'admin'` 才起服务，默认 member 不起（安全默认值）。
 * 起不来就保持 syncBridge / serverPort 的保守回落，绝不伪造"已同步"。
 */
async function wireBackend(): Promise<void> {
  bypassLanProxy();
  currentSettings = await readSettingsSafe();
  setBrowserPreference(currentSettings.browserExe);
  await rewire(currentSettings.role);
}

/** 设置读取的守门人：手改/损坏的 settings.json 绝不能 brick 整个应用启动（回落默认值）。 */
async function readSettingsSafe(): Promise<Settings> {
  const stored = await localStore.settings<Partial<Settings>>({});
  const gate = SettingsSchema.safeParse(stored);
  return gate.success ? gate.data : SettingsSchema.parse({});
}

/**
 * 按角色装配：先收尾旧的，再按新角色起新的。
 *
 * 抽成独立函数是为了让**角色切换免重启**：用户在设置里开启管理员角色后，这里直接
 * 重新装配（停同步客户端 → 起内嵌服务 → 重装端口），界面随后就能设置口令。
 * installSyncService 会把广播订阅一起迁到新端口，渲染层立刻拿到新快照。
 */
async function rewire(role: string): Promise<void> {
  try {
    memberClient?.stop();
    memberClient = null;
    await stopEmbeddedService();

    const userData = app.getPath('userData');
    const started = await startEmbeddedService(userData, role);
    if (started) {
      // 管理员本机即权威源，直接给真实快照（不经 HTTP 往返）。
      installSyncService(createAdminSyncPort());
      installServerPort(createLocalServerPort());
      void syncService().refresh();
      return;
    }

    // 员工机：起同步客户端（L0→L3 发现 → 拉取 → 三重闸门 → 缓存 → 反馈队列）。
    // 遥测闸门在这里也过一遍：隐私门没确认就零上报（AC-18）。
    const identity = await ensureDeviceIdentity(userData);
    memberClient = await createMemberSyncClient({
      root: userData,
      deviceId: identity.deviceId,
      getSettings: () => currentSettings,
    });
    installSyncService(memberClient);
    installServerPort(createMemberServerPort(memberClient));
    // 遥测不在装配时做任何动作：canReportTelemetry 为 false 时上报函数直接返回 false。
  } catch {
    // 装配失败：如实回落 NEVER_SYNCED，手动刷新触发重试——绝不吞成冻结的旧状态。
    installSyncService(createFallbackSyncPort(() => rewire(currentSettings.role)));
  }
}

const allWindows = (): BrowserWindow[] =>
  [getMainWindow(), getPalette()].filter((w): w is BrowserWindow => Boolean(w) && !w!.isDestroyed());

/** 托盘开关真实生效：开启且不存在则创建，关闭则销毁（PRD 11.5：托盘常驻可关闭）。 */
function syncTray(): void {
  if (currentSettings.trayEnabled) void createTray({ refresh: () => void syncService().refresh() });
  else destroyTray();
}

if (!acquireSingleInstanceLock((argv) => {
  /* 登录自启触发的第二实例不抢前台（用户要求：自启只在后台）。
     手动再次启动 = 恢复上次关闭时的那一面（2026-11-07 用户拍板）。 */
  if (launchedByAutostart(argv)) return;
  showLastSurface();
})) {
  // 同一档案已有实例在跑：把焦点交给它，自己退出。
  app.quit();
} else {
  app.whenReady().then(async () => {
    await wireBackend();

    // 开机自启登记（打包版）：每次启动按设置双向对齐——true 写登录项，false 清残留。
    // 登录项同时带上 `--autostart`，启动时才能区分"登录拉起"和"用户双击"。
    applyAutoLaunch(currentSettings.autoLaunch);

    /* 启动面（2026-11-07 用户拍板）：
       - 开机自启 → 静默后台（托盘关着时退回主窗口，避免没有任何可见入口）；
       - 手动启动 → 恢复上次关闭时的那一面，首装默认快捷搜索栏。 */
    const dataDir = app.getPath('userData');
    const autostart = launchedByAutostart();
    const lastSurface = loadLastSurface(dataDir);
    setInitialActiveSurface(lastSurface ?? 'main');
    const startupSurface = planStartupSurface({
      autostart,
      trayEnabled: currentSettings.trayEnabled,
      lastSurface,
    });
    logLine('TL-SURFACE', 'startup', `autostart=${autostart} last=${lastSurface ?? 'none'} plan=${startupSurface}`);
    if (startupSurface !== 'none') {
      /* 首次启动就把结果写下来：否则只显示过快捷栏的用户永远没有"上次记录"，
         每次都被当成首装（2026-11-07 用户反馈"启动先弹快捷窗口"）。 */
      saveLastSurface(dataDir, startupSurface);
    }

    // 读回上次的窗口位置与大小（2026-10-18）：异步读盘，所以这一步要 await。
    // closeToTray 传 getter 而不是值：托盘开关在设置里随时可改，关窗时按当时的值决定。
    const main = await createMainWindow(() => currentSettings.trayEnabled);
    if (startupSurface === 'main') main.once('ready-to-show', () => main.show());
    /* 热键注册发生在窗口 load 期间，早于渲染层订阅：启动时的注册结果必须先缓存，
       等窗口加载完再补发一次——否则"Ctrl+Alt+F 被占用"这类提示会永远看不到。 */
    let lastHotkeyReports: HotkeyReport[] = [];
    const sendHotkeyReport = (report: HotkeyReport): void => {
      lastHotkeyReports = [...lastHotkeyReports.filter((r) => r.kind !== report.kind), report];
      if (!main.isDestroyed()) main.webContents.send('tl:hotkey-status', report);
    };
    const resendHotkeyReports = (): void => {
      if (main.isDestroyed()) return;
      for (const report of lastHotkeyReports) main.webContents.send('tl:hotkey-status', report);
    };
    main.webContents.once('did-finish-load', resendHotkeyReports);
    preheatPalette();
    // 面板不透明度（2026-10-19）：窗口刚建出来就应用一次，否则面板会一直是不透明的原样。
    setPaletteOpacity(currentSettings.paletteOpacity);

    // 自动更新客户端（打包版才启用）：进展直推主窗口，由 toast 呈现。
    // 设置项 autoCheckUpdates 必须在排程**之前**落到位，否则关掉开关的机器仍会跑首次检查（O-07）。
    setAutoCheckEnabled(currentSettings.autoCheckUpdates);
    startAutoUpdater((event) => {
      const win = getMainWindow();
      if (win && !win.isDestroyed()) win.webContents.send('tl:app-update', event);
    });

    registerIpc({
      getWindows: allWindows,
      onHotkey: sendHotkeyReport,
      // 设置一改，客户端下一轮就按新值走（手动端点 / 轮询间隔 / 遥测开关）。
      // 角色变化必须重新装配：否则改了 role 也要重启应用才生效，用户会以为开关没用。
      onSettingsPatch: (next) => {
        const roleChanged = currentSettings.role !== next.role;
        currentSettings = next;
        // 打开网页的浏览器偏好：改完立刻生效（不用重启）。
        setBrowserPreference(next.browserExe);
        // 全局快捷窗口的不透明度：改完立刻生效（面板窗口一直预热着，随时能设）。
        setPaletteOpacity(next.paletteOpacity);
        // 自动检查更新的开关：关掉立刻停掉后续定时检查（不必等下一轮到点）。
        setAutoCheckEnabled(next.autoCheckUpdates);
        if (roleChanged) void rewire(next.role);
        syncTray();
        // 设置变更广播给所有窗口：主题（data-theme）在每个窗口各自的
        // SettingsProvider 里生效——不广播的话快捷窗口永远停在旧主题上。
        for (const win of allWindows()) {
          if (!win.isDestroyed()) win.webContents.send('tl:settings', next);
        }
      },
    });

    bindSyncBroadcast(allWindows);

    registerHotkeys(
      { surface: currentSettings.hotkey, search: currentSettings.searchHotkey },
      main,
      sendHotkeyReport,
    );
    // 窗口已经加载完（file:// 加载很快）时 did-finish-load 已错过：立即补发一次。
    if (!main.webContents.isLoading()) resendHotkeyReports();

    /* 本机程序索引（2026-10-24）：先读磁盘缓存广播（快捷窗口立刻可搜），
       缓存缺失/过期再后台扫开始菜单；之后靠文件监听 + TTL 收敛。
       必须在真实启动路径上调用——只导出不调用是 K-13 的老坑。 */
    startProgramIndex((snapshot) => {
      for (const win of allWindows()) {
        if (!win.isDestroyed()) win.webContents.send('tl:programs', snapshot);
      }
    });

    syncTray();

    // 恢复持久化的界面缩放（浏览器式 zoom，只影响主窗口）。
    main.webContents.setZoomFactor(currentSettings.uiZoom / 100);

    /* 快捷搜索栏启动（手动启动且上次是面板 / 首装）：等面板加载完再显示。
       放在 IPC / 托盘注册之后，避免首帧渲染时通道还没就绪。 */
    if (startupSurface === 'palette') showPaletteWhenReady('entries');

    // 清扫定时器：服务内不起定时器，由主进程驱动（挑战/令牌/nonce/限流窗口）
    const sweeper = setInterval(() => sweepService(), 60_000);

    app.on('before-quit', () => {
      // 先立退出标记再走关窗流程：palette 的 close 只有看到标记才会放行。
      markQuitting();
      clearInterval(sweeper);
      // 轮询定时器不清，进程退出后就是野定时器；客户端与服务都要显式收尾。
      memberClient?.stop();
      // 优雅关闭，否则 Fastify 会变成僵尸进程占着 17890
      void stopEmbeddedService();
    });

    app.on('will-quit', () => {
      unregisterAll();
      stopProgramIndex();
      destroyTray();
    });

    app.on('window-all-closed', () => {
      // 关窗=隐藏（托盘常驻）时不会走到这里；托盘关闭时 X 就是真退出。
      if (process.platform !== 'darwin') app.quit();
    });
  });
}
