import {useEffect, useId, useMemo, useRef, useState, type CSSProperties, type JSX, type PointerEvent} from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  Disc3,
  ImagePlus,
  Monitor,
  Music,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import {
  api,
  launcherPrefsApi,
  modelApi,
  musicApi,
  themeApi,
  friendly,
  type Account,
  type AtmosphereMaterial,
  type LauncherCloseBehavior,
  type ModelSettings,
} from '../../core/api';
import type {CommandBus} from '../../core/commandBus';
import {getTheme, setTheme, subscribeThemeStorage, type Theme} from '../../core/theme';
import {
  PRESET_ATMOSPHERE_MATERIALS,
  THEME_IMAGE_ACCEPT,
  applyAtmosphereMaterialVars,
  clearCustomAtmosphere,
  getThemeMaterial,
  getThemePreset,
  isValidAccentRgb,
  recordSavedTheme,
  refreshThemes,
  restoreActiveThemeDom,
  setCustomAtmosphere,
  useAtmosphere,
  type ThemeId,
  type ThemePreset,
} from '../../core/themes';
import {useQrLogin} from '../useQrLogin';
import {Button} from '../primitives/Button';
import {ConfirmDialog} from '../primitives/ConfirmDialog';
import {TitleArtAction, TitleArtDialog} from '../themes/TitleArtDialog';
import {MATERIAL_SLIDERS, MATERIAL_TEMPLATES, areMaterialsEqual} from '../themes/materialConfig';
import {AnalysisSettingsPanel} from '../../layout/BackgroundQueue';
import {SettingsVisualPreview} from './SettingsVisualPreview';
import './settings-page.css';

export type SettingsCategoryId = 'appearance' | 'netease' | 'model' | 'engine' | 'desktop';

type NavItem = {
  id: SettingsCategoryId;
  label: string;
  description: string;
  icon: typeof Palette;
};

const SETTINGS_NAV_ITEMS: readonly NavItem[] = [
  {id: 'appearance', label: '视觉与主题', description: '预览、主题、雾面材质与背景', icon: Palette},
  {id: 'netease', label: '网易云账号', description: '扫码登录与连接状态', icon: Disc3},
  {id: 'model', label: '对话模型', description: '助手服务地址与访问密钥', icon: Bot},
  {id: 'engine', label: '音频与分析', description: '后台预分析与曲库上限', icon: SlidersHorizontal},
  {id: 'desktop', label: '桌面与引导', description: '关闭窗口行为与新手引导', icon: Monitor},
];

export type SettingsPageProps = {
  open: boolean;
  modelState?: string;
  openModelSettings?: boolean;
  section?: SettingsCategoryId;
  onModelStateChange?: (state: 'connected' | 'local' | 'disconnected', model?: string) => void;
  onReplaySetup?: () => void;
  onThemeChange?: (theme: Theme) => void;
  onSelectBand?: (themeId: ThemeId) => void;
  onApplyThemePreset?: (theme: ThemePreset) => void;
  onOpenThemeSong?: (theme: ThemePreset) => void;
  onOpenCreateTheme?: () => void;
  onOpenEditTheme?: (theme: ThemePreset) => void;
  onDeleteTheme?: (theme: ThemePreset) => void;
  onEditThemeCriteria?: (theme: ThemePreset) => void;
  onResetThemeCriteria?: (theme: ThemePreset) => Promise<unknown>;
  onToggleAutoAtmosphere?: (enabled: boolean) => void;
  onClose: () => void;
  onConnected: (connected: boolean, account?: Account, opts?: {passive?: boolean}) => void;
  bus: CommandBus;
};

export function SettingsPage({
  open,
  modelState,
  openModelSettings,
  section,
  onModelStateChange,
  onReplaySetup,
  onThemeChange,
  onSelectBand,
  onApplyThemePreset,
  onOpenThemeSong,
  onOpenCreateTheme,
  onOpenEditTheme,
  onDeleteTheme,
  onEditThemeCriteria,
  onResetThemeCriteria,
  onToggleAutoAtmosphere,
  onClose,
  onConnected,
  bus,
}: SettingsPageProps): JSX.Element {
  const {themes, themeId, heroTitle, autoAtmosphere, customImage, customRgb} = useAtmosphere();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const loginInfoId = useId();
  const materialGroupId = useId();
  const outsidePointer = useRef<number | null>(null);
  const atmoFileRef = useRef<HTMLInputElement>(null);

  const [activeTab, setActiveTab] = useState<SettingsCategoryId>(() => (openModelSettings ? 'model' : section || 'appearance'));
  const [theme, updateTheme] = useState(getTheme);
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [loginInfo, setLoginInfo] = useState('');
  const [uploadingAtmo, setUploadingAtmo] = useState(false);
  const [atmoError, setAtmoError] = useState('');
  const [titleArtModalOpen, setTitleArtModalOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<{
    title: string;
    description: string;
    confirmLabel?: string;
    action: () => Promise<void>;
  } | null>(null);

  const activePreset = getThemePreset(themeId, themes);
  const savedBaseMaterial = useMemo<AtmosphereMaterial>(() => {
    return activePreset.atmosphere_material
      ? {...activePreset.atmosphere_material}
      : {...PRESET_ATMOSPHERE_MATERIALS[activePreset.base_theme_id]};
  }, [activePreset.atmosphere_material, activePreset.base_theme_id]);

  const [draftMaterial, setDraftMaterial] = useState<AtmosphereMaterial>(() => ({...savedBaseMaterial}));
  const [draftDirty, setDraftDirty] = useState(false);
  const [savingMaterial, setSavingMaterial] = useState(false);
  const [materialNotice, setMaterialNotice] = useState('');
  const [materialError, setMaterialError] = useState('');
  const [resettingCriteria, setResettingCriteria] = useState(false);
  const [criteriaNotice, setCriteriaNotice] = useState('');
  const [criteriaError, setCriteriaError] = useState('');

  const [closeBehavior, setCloseBehavior] = useState<LauncherCloseBehavior>('exit');
  const [prefsLoading, setPrefsLoading] = useState(false);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsNotice, setPrefsNotice] = useState('');
  const [prefsError, setPrefsError] = useState('');

  const activeOpenRef = useRef(open);
  const generation = useRef(0);
  const connectedCallback = useRef(onConnected);
  const prevPresetIdRef = useRef(activePreset.id);
  activeOpenRef.current = open;
  connectedCallback.current = onConnected;

  useEffect(() => subscribeThemeStorage(updateTheme), []);

  // Open / close native modal <dialog>
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Prevent background scroll when wheel fires directly on the dialog shell
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const contain = (event: WheelEvent) => {
      if (event.target === dialog) event.preventDefault();
    };
    dialog.addEventListener('wheel', contain, {passive: false});
    return () => dialog.removeEventListener('wheel', contain);
  }, []);

  // Sync active tab when opened or when openModelSettings triggers
  useEffect(() => {
    if (!open) return;
    generation.current++;
    setLoginInfo('');
    setNotice('');
    setError('');
    setAtmoError('');
    setTitleArtModalOpen(false);
    setWorking(false);
    setMaterialNotice('');
    setMaterialError('');
    setCriteriaNotice('');
    setCriteriaError('');
    setPrefsNotice('');
    setPrefsError('');
    if (openModelSettings) {
      setActiveTab('model');
    } else {
      setActiveTab(section || 'appearance');
    }
  }, [open, openModelSettings, section]);

  // Sync material draft whenever active theme or its saved material changes
  useEffect(() => {
    setDraftMaterial({...savedBaseMaterial});
    setDraftDirty(false);
    setMaterialError('');
    if (prevPresetIdRef.current !== activePreset.id) {
      setMaterialNotice('');
      setCriteriaNotice('');
      setCriteriaError('');
      prevPresetIdRef.current = activePreset.id;
    }
  }, [activePreset.id, savedBaseMaterial]);

  // Live DOM optical feedback while dragging sliders inside Settings; restore when closing without save
  useEffect(() => {
    if (!open) {
      restoreActiveThemeDom();
      return;
    }
    if (draftDirty) {
      applyAtmosphereMaterialVars(draftMaterial);
    }
  }, [open, draftDirty, draftMaterial]);

  useEffect(() => () => restoreActiveThemeDom(), []);

  // Load NetEase account status when Settings opens
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void musicApi
      .account(controller.signal)
      .then(next => {
        if (!controller.signal.aborted) {
          setAccount(next);
          connectedCallback.current(next.connected, next, {passive: true});
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError('暂时无法读取网易云连接，其他设置仍可使用。');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [open, reload]);

  // Load TuneSeek.exe launcher close-behavior preference when Settings opens
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setPrefsLoading(true);
    setPrefsError('');
    void launcherPrefsApi
      .get(controller.signal)
      .then(prefs => {
        if (!controller.signal.aborted && (prefs.close_behavior === 'exit' || prefs.close_behavior === 'tray')) {
          setCloseBehavior(prefs.close_behavior);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPrefsError('暂时未能读取桌面启动器偏好，可稍后重试。');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setPrefsLoading(false);
      });
    return () => controller.abort();
  }, [open]);

  const qrLogin = useQrLogin({
    active: open,
    onConnected: next => {
      setAccount(next);
      connectedCallback.current(next.connected, next);
      setNotice('已连接网易云，可以到「选择歌曲」挑歌了。');
    },
  });
  const {qr, code: qrCode} = qrLogin;

  async function run(work: () => Promise<void>) {
    const current = generation.current;
    setWorking(true);
    setError('');
    try {
      await work();
    } catch {
      if (current === generation.current) setError('暂时没能完成，请检查连接后重试。');
    } finally {
      if (current === generation.current) setWorking(false);
    }
  }

  function requestClose() {
    restoreActiveThemeDom();
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
    } else {
      onClose();
    }
  }

  function changeTheme(next: Theme) {
    setTheme(next);
    updateTheme(next);
    onThemeChange?.(next);
  }

  async function handleAtmoUpload(file: File | undefined) {
    if (!file || uploadingAtmo) return;
    setUploadingAtmo(true);
    setAtmoError('');
    try {
      await setCustomAtmosphere(file);
    } catch (e) {
      setAtmoError(e instanceof Error ? e.message : '暂时无法读取这张图片');
    } finally {
      setUploadingAtmo(false);
    }
  }

  async function connect() {
    const current = generation.current;
    await run(async () => {
      await bus.execute({
        type: 'account.connect',
        actor: 'user',
        tier: 'T3',
        summary: '连接网易云',
        do: async () => {
          await api('/netease/cookie', {cookie: loginInfo});
        },
      });
      const next = await musicApi.account();
      if (!activeOpenRef.current || current !== generation.current) return;
      setLoginInfo('');
      setAccount(next);
      connectedCallback.current(next.connected, next);
      qrLogin.stop();
      setNotice(next.connected ? '已连接网易云。' : '登录信息尚未生效，请检查后重试。');
    });
  }

  function handleMaterialSlider(key: keyof AtmosphereMaterial, value: number) {
    if (!Number.isFinite(value)) return;
    setDraftMaterial(prev => {
      const next = {...prev, [key]: value};
      setDraftDirty(!areMaterialsEqual(next, savedBaseMaterial));
      return next;
    });
    setMaterialNotice('');
    setMaterialError('');
  }

  function handleApplyMaterialTemplate(template: AtmosphereMaterial) {
    const next = {...template};
    setDraftMaterial(next);
    setDraftDirty(!areMaterialsEqual(next, savedBaseMaterial));
    setMaterialNotice('');
    setMaterialError('');
  }

  async function handleSaveMaterial() {
    if (savingMaterial) return;
    const targetId = activePreset.id;
    const targetName = activePreset.name;
    setSavingMaterial(true);
    setMaterialError('');
    setMaterialNotice('');
    try {
      const saved = await themeApi.setMaterial(targetId, draftMaterial);
      recordSavedTheme(saved);
      void refreshThemes();
      setDraftDirty(false);
      setMaterialNotice(`已保存「${targetName}」的雾面材质`);
    } catch (e) {
      setMaterialError(friendly(e instanceof Error ? e.message : '材质保存失败，请重试。'));
    } finally {
      setSavingMaterial(false);
    }
  }

  async function handleResetMaterial() {
    if (savingMaterial) return;
    const targetId = activePreset.id;
    const targetName = activePreset.name;
    const presetDefault = {...PRESET_ATMOSPHERE_MATERIALS[activePreset.base_theme_id]};
    setMaterialError('');
    setMaterialNotice('');

    if (!activePreset.atmosphere_material) {
      setDraftMaterial(presetDefault);
      setDraftDirty(false);
      restoreActiveThemeDom();
      setMaterialNotice(`已还原「${targetName}」的默认材质预览`);
      return;
    }

    setSavingMaterial(true);
    try {
      const saved = await themeApi.setMaterial(targetId, null);
      recordSavedTheme(saved);
      void refreshThemes();
      setDraftMaterial(presetDefault);
      setDraftDirty(false);
      setMaterialNotice(`已恢复「${targetName}」的默认材质`);
    } catch (e) {
      setMaterialError(friendly(e instanceof Error ? e.message : '恢复默认材质失败，请重试。'));
    } finally {
      setSavingMaterial(false);
    }
  }

  async function handleResetCriteria(target: ThemePreset) {
    if (!onResetThemeCriteria || resettingCriteria) return;
    setResettingCriteria(true);
    setCriteriaNotice('');
    setCriteriaError('');
    try {
      await onResetThemeCriteria(target);
      setCriteriaNotice(`已恢复「${target.name}」的出厂默认筛选条件`);
    } catch (e) {
      setCriteriaError(friendly(e instanceof Error ? e.message : '恢复默认筛选条件失败，请重试。'));
    } finally {
      setResettingCriteria(false);
    }
  }

  async function handleChangeCloseBehavior(next: LauncherCloseBehavior) {
    if (prefsSaving || next === closeBehavior) return;
    const prev = closeBehavior;
    setCloseBehavior(next);
    setPrefsSaving(true);
    setPrefsError('');
    setPrefsNotice('');
    try {
      const saved = await launcherPrefsApi.set(next);
      setCloseBehavior(saved.close_behavior);
      setPrefsNotice(
        saved.close_behavior === 'tray'
          ? '已保存：关闭窗口时退到系统托盘待命（TuneSeek.exe 下次关闭时生效）'
          : '已保存：关闭窗口时自动退出并释放显存（TuneSeek.exe 下次关闭时生效）',
      );
    } catch (e) {
      setCloseBehavior(prev);
      setPrefsError(friendly(e instanceof Error ? e.message : '保存关闭窗口偏好失败，请重试。'));
    } finally {
      setPrefsSaving(false);
    }
  }

  const activeNav = SETTINGS_NAV_ITEMS.find(item => item.id === activeTab) || SETTINGS_NAV_ITEMS[0];
  const isOutside = (event: PointerEvent<HTMLDialogElement>) => {
    const r = event.currentTarget.getBoundingClientRect();
    return (
      event.target === event.currentTarget &&
      (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)
    );
  };

  const hasSavedMaterial = Boolean(activePreset.atmosphere_material);
  const canSaveMaterial = !savingMaterial && (draftDirty || !areMaterialsEqual(draftMaterial, savedBaseMaterial));
  const canResetMaterial = !savingMaterial && (hasSavedMaterial || draftDirty);

  return (
    <>
      <dialog
        ref={dialogRef}
        className="settings-page-dialog"
        aria-labelledby={titleId}
        data-entity-id="drawer:settings"
        data-ai-highlight="false"
        onCancel={event => {
          event.preventDefault();
          requestClose();
        }}
        onClose={() => {
          restoreActiveThemeDom();
          if (dialogRef.current) dialogRef.current.returnValue = '';
          onClose();
        }}
        onPointerDown={e => {
          outsidePointer.current = isOutside(e) ? e.pointerId : null;
        }}
        onPointerUp={e => {
          const shouldClose = outsidePointer.current === e.pointerId && isOutside(e);
          outsidePointer.current = null;
          if (shouldClose) requestClose();
        }}
        onPointerCancel={() => {
          outsidePointer.current = null;
        }}
      >
        {open && (
          <>
            <header className="settings-header">
              <div className="settings-header-left">
                <Button variant="ghost" className="settings-back-btn" onClick={requestClose}>
                  <ArrowLeft size={16} aria-hidden="true"/>
                  <span>返回</span>
                </Button>
                <div className="settings-header-crumb">
                  <h1 id={titleId} className="settings-page-title">设置</h1>
                  <span className="settings-page-sep" aria-hidden="true">/</span>
                  <span className="settings-page-section-name">{activeNav.label}</span>
                </div>
              </div>
              <Button
                variant="icon"
                className="settings-close-btn"
                aria-label="关闭设置"
                title="关闭设置"
                onClick={requestClose}
              >
                <X size={18} aria-hidden="true"/>
              </Button>
            </header>

            <div className="settings-shell">
              <nav className="settings-nav" aria-label="设置目录">
                {SETTINGS_NAV_ITEMS.map(item => {
                  const Icon = item.icon;
                  const current = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="settings-nav-item"
                      data-settings-tab={item.id}
                      aria-current={current ? 'page' : undefined}
                      onClick={() => setActiveTab(item.id)}
                    >
                      <Icon size={17} className="settings-nav-icon" aria-hidden="true"/>
                      <span className="settings-nav-copy">
                        <strong>{item.label}</strong>
                        <small>{item.description}</small>
                      </span>
                    </button>
                  );
                })}
              </nav>

              <main className="settings-content" aria-label={activeNav.label}>
                <div className={`settings-content-inner${activeTab === 'appearance' ? ' is-appearance' : ''}`}>
                  {activeTab === 'appearance' && (
                    <div className="settings-appearance-split" data-settings-panel="appearance">
                      <div className="settings-appearance-controls">
                        <section className="settings-card" data-entity-id="theme" data-ai-highlight="false">
                          <div className="settings-card-head">
                            <div>
                              <h2>主题选择与管理</h2>
                              <p className="settings-card-desc">切换首页与工作台的视觉皮肤，不影响当前选曲条件与参考曲。</p>
                            </div>
                            {onOpenCreateTheme && (
                              <Button
                                variant="secondary"
                                onClick={() => {
                                  onOpenCreateTheme();
                                }}
                              >
                                <Plus size={14} aria-hidden="true"/>
                                存为自定义主题
                              </Button>
                            )}
                          </div>

                          {onSelectBand && (
                            <div className="settings-theme-grid" role="radiogroup" aria-label="氛围主题">
                              {themes.map(item => {
                                const useRgb = item.is_custom && isValidAccentRgb(item.accent_rgb);
                                const swatchClass = useRgb
                                  ? 'theme-swatch is-custom-rgb'
                                  : `theme-swatch swatch-${item.base_theme_id}`;
                                const swatchStyle = useRgb
                                  ? ({'--swatch-custom-rgb': item.accent_rgb} as CSSProperties)
                                  : undefined;
                                const material = getThemeMaterial(item);
                                const isActive = themeId === item.id;
                                return (
                                  <div key={item.id} className="settings-theme-item" data-settings-theme-item={item.id}>
                                    <button
                                      type="button"
                                      role="radio"
                                      aria-checked={isActive}
                                      data-theme-id={item.id}
                                      className="settings-theme-card"
                                      data-active={isActive}
                                      onClick={() => onSelectBand(item.id)}
                                    >
                                      <span className={swatchClass} style={swatchStyle} aria-hidden="true"/>
                                      <span className="settings-theme-card-copy">
                                        <strong>
                                          {item.name}
                                          {item.atmosphere_material && (
                                            <span className="settings-theme-custom-dot" title="已调教专属雾面材质">
                                              已调材质
                                            </span>
                                          )}
                                        </strong>
                                        <small>{material.label}</small>
                                      </span>
                                    </button>
                                    <div className="settings-theme-item-actions">
                                      {onOpenThemeSong && (
                                        <button
                                          type="button"
                                          className="theme-action-chip settings-theme-song-chip"
                                          data-has-song={Boolean(item.theme_song)}
                                          aria-label={`设定「${item.name}」的主题曲`}
                                          title={
                                            item.theme_song
                                              ? `主题曲：《${item.theme_song.title}》`
                                              : `设定「${item.name}」的主题曲`
                                          }
                                          onClick={() => {
                                            onOpenThemeSong(item);
                                          }}
                                        >
                                          <Music size={12} aria-hidden="true"/>
                                          <span>主题曲</span>
                                        </button>
                                      )}
                                      <TitleArtAction theme={item} labelText="艺术字"/>
                                      {item.has_preset && onApplyThemePreset && (
                                        <button
                                          type="button"
                                          className="theme-action-chip"
                                          title={`套用「${item.name}」的筛选条件`}
                                          onClick={() => {
                                            requestClose();
                                            onApplyThemePreset(item);
                                          }}
                                        >
                                          <SlidersHorizontal size={11} aria-hidden="true"/>
                                          套用条件
                                        </button>
                                      )}
                                      {item.is_custom && onOpenEditTheme && (
                                        <button
                                          type="button"
                                          className="theme-action-icon"
                                          aria-label={`编辑主题「${item.name}」`}
                                          title={`编辑「${item.name}」`}
                                          onClick={() => {
                                            onOpenEditTheme(item);
                                          }}
                                        >
                                          <Pencil size={13} aria-hidden="true"/>
                                        </button>
                                      )}
                                      {item.is_custom && onDeleteTheme && (
                                        <button
                                          type="button"
                                          className="theme-action-chip"
                                          aria-label={`删除主题「${item.name}」`}
                                          title={`删除「${item.name}」`}
                                          onClick={() => {
                                            onDeleteTheme(item);
                                          }}
                                        >
                                          <Trash2 size={13} aria-hidden="true"/>
                                          删除
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {(activePreset.has_preset || activePreset.is_custom) && (onEditThemeCriteria || (!activePreset.is_custom && activePreset.has_custom_criteria && onResetThemeCriteria)) && (
                            <div className="setting-row settings-theme-criteria-row" data-entity-id="settings-theme-criteria">
                              <div className="setting-row-copy">
                                <div className="settings-theme-criteria-title">
                                  <strong>当前主题筛选条件 · {activePreset.name}</strong>
                                  {!activePreset.is_custom && activePreset.has_custom_criteria && (
                                    <span className="settings-material-status" data-customized="true">
                                      已自定义筛选条件
                                    </span>
                                  )}
                                </div>
                                <p>
                                  {activePreset.has_preset
                                    ? '调整时会将主题条件载入当前工作台，保存后用于模板直出和每日推荐。'
                                    : '这个主题目前只改变外观。可以将当前工作台的筛选条件添加为主题模板。'}
                                </p>
                                {criteriaNotice && (
                                  <p className="settings-feedback" role="status">
                                    {criteriaNotice}
                                  </p>
                                )}
                                {criteriaError && (
                                  <p className="settings-feedback is-error" role="alert">
                                    {criteriaError}
                                  </p>
                                )}
                              </div>
                              <div className="settings-theme-criteria-actions">
                                {onEditThemeCriteria && (
                                  <Button
                                    variant="secondary"
                                    disabled={resettingCriteria}
                                    data-entity-id="settings-edit-theme-criteria"
                                    onClick={() => {
                                      requestClose();
                                      onEditThemeCriteria(activePreset);
                                    }}
                                  >
                                    <SlidersHorizontal size={14} aria-hidden="true"/>
                                    {activePreset.has_preset ? '调整筛选条件' : '添加筛选条件'}
                                  </Button>
                                )}
                                {!activePreset.is_custom && activePreset.has_custom_criteria && onResetThemeCriteria && (
                                  <Button
                                    variant="ghost"
                                    disabled={resettingCriteria}
                                    data-entity-id="settings-reset-theme-criteria"
                                    onClick={() => void handleResetCriteria(activePreset)}
                                  >
                                    <RotateCcw size={14} aria-hidden="true"/>
                                    {resettingCriteria ? '恢复中…' : '恢复默认条件'}
                                  </Button>
                                )}
                              </div>
                            </div>
                          )}
                        </section>

                        <section className="settings-card" data-entity-id="material-tuner" aria-labelledby={materialGroupId}>
                          <div className="settings-card-head">
                            <div>
                              <h2 id={materialGroupId}>当前主题雾面材质调教 · {activePreset.name}</h2>
                              <p className="settings-card-desc">
                                支持系统主题与个人主题。调节雾面柔焦、明暗对比与胶片颗粒，右侧预览与当前页面同步响应。
                              </p>
                            </div>
                            <span className="settings-material-status" data-customized={hasSavedMaterial || draftDirty}>
                              {draftDirty ? '有未保存调整' : hasSavedMaterial ? '已保存自定义材质' : '默认预设材质'}
                            </span>
                          </div>

                          {activePreset.id === 'default' && !customImage && (
                            <p className="settings-inline-tip">
                              当前「原声」主题使用纯色空气感底场；若在下方上传自定义背景图，雾面柔焦、明暗与颗粒参数将直接作用于背景画面。
                            </p>
                          )}

                          <div className="settings-template-row" role="group" aria-label="套用材质模板">
                            <span className="settings-template-label">套用材质模板</span>
                            <div className="settings-template-chips">
                              {MATERIAL_TEMPLATES.map(tpl => {
                                const matched = areMaterialsEqual(draftMaterial, tpl.material);
                                return (
                                  <button
                                    key={tpl.id}
                                    type="button"
                                    className="settings-template-chip"
                                    aria-pressed={matched}
                                    disabled={savingMaterial}
                                    onClick={() => handleApplyMaterialTemplate(tpl.material)}
                                  >
                                    {tpl.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="settings-material-grid">
                            {MATERIAL_SLIDERS.map(slider => {
                              const sliderId = `${materialGroupId}-${slider.key}`;
                              const value = draftMaterial[slider.key];
                              return (
                                <div key={slider.key} className="theme-material-row settings-material-row">
                                  <div className="theme-material-row-head">
                                    <label htmlFor={sliderId}>{slider.label}</label>
                                    <output htmlFor={sliderId}>{slider.format(value)}</output>
                                  </div>
                                  <input
                                    id={sliderId}
                                    type="range"
                                    min={slider.min}
                                    max={slider.max}
                                    step={slider.step}
                                    value={value}
                                    disabled={savingMaterial}
                                    aria-valuetext={`${slider.format(value)} · ${slider.lowLabel}到${slider.highLabel}`}
                                    onChange={event => handleMaterialSlider(slider.key, event.currentTarget.valueAsNumber)}
                                  />
                                  <div className="theme-material-poles" aria-hidden="true">
                                    <span>{slider.lowLabel}</span>
                                    <span>{slider.highLabel}</span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          <div className="settings-material-actions">
                            <Button
                              variant="primary"
                              disabled={!canSaveMaterial}
                              onClick={() => void handleSaveMaterial()}
                            >
                              <Save size={14} aria-hidden="true"/>
                              {savingMaterial ? '正在保存…' : '保存材质'}
                            </Button>
                            <Button
                              variant="secondary"
                              disabled={!canResetMaterial}
                              onClick={() => void handleResetMaterial()}
                            >
                              <RotateCcw size={14} aria-hidden="true"/>
                              恢复默认材质
                            </Button>
                          </div>
                          {materialNotice && (
                            <p className="settings-feedback" role="status">
                              {materialNotice}
                            </p>
                          )}
                          {materialError && (
                            <p className="settings-feedback is-error" role="alert">
                              {materialError}
                            </p>
                          )}
                        </section>

                        <section className="settings-card" data-entity-id="atmosphere-extras">
                          <h2>当前主题背景、艺术字与主题曲 · {activePreset.name}</h2>
                          <p className="settings-card-desc">
                            临时覆盖当前画面的氛围背景图，或为当前主题配置透明底标题艺术字、主题曲与随音自动光影。
                          </p>

                          {onOpenThemeSong && (
                            <div className="setting-row" data-entity-id="theme-song-setting">
                              <div className="setting-row-copy">
                                <strong>主题回退主题曲</strong>
                                <p>
                                  {activePreset.theme_song
                                    ? `已设：《${activePreset.theme_song.title}》 — ${activePreset.theme_song.artist || '未知歌手'}`
                                    : '未设定（今日没有符合该主题的每日推荐时，将播放这里设定的主题曲）'}
                                </p>
                              </div>
                              <Button
                                variant="secondary"
                                onClick={() => {
                                  onOpenThemeSong(activePreset);
                                }}
                              >
                                <Music size={14} aria-hidden="true"/>
                                选择 / 更换主题曲
                              </Button>
                            </div>
                          )}

                          <div className="settings-atmo-upload">
                            {customImage && <img className="theme-upload-thumb" src={customImage} alt="当前氛围图"/>}
                            <input
                              ref={atmoFileRef}
                              type="file"
                              accept={THEME_IMAGE_ACCEPT}
                              hidden
                              aria-label="上传自定义氛围图"
                              onChange={e => {
                                void handleAtmoUpload(e.target.files?.[0]);
                                e.target.value = '';
                              }}
                            />
                            <Button
                              variant="secondary"
                              disabled={uploadingAtmo}
                              onClick={() => atmoFileRef.current?.click()}
                            >
                              <ImagePlus size={14} aria-hidden="true"/>
                              {uploadingAtmo ? '读取中…' : '上传氛围图'}
                            </Button>
                            {customImage && (
                              <Button
                                variant="ghost"
                                onClick={() => clearCustomAtmosphere()}
                                title={`恢复「${activePreset.name}」内置氛围`}
                              >
                                <RotateCcw size={14} aria-hidden="true"/>
                                恢复
                              </Button>
                            )}
                          </div>
                          {atmoError && (
                            <p className="settings-feedback is-error" role="alert">
                              {atmoError}
                            </p>
                          )}

                          <div className="setting-row">
                            <div className="setting-row-copy">
                              <strong>当前主题标题艺术字 · {activePreset.name}</strong>
                              <p>
                                {activePreset.title_image
                                  ? '已设置透明艺术字，首页与预览将展示该艺术字。'
                                  : '当前使用宋体文字标语，可上传透明 PNG / WebP 艺术字替换。'}
                              </p>
                            </div>
                            <Button
                              variant="secondary"
                              aria-label="管理当前主题标题艺术字"
                              aria-haspopup="dialog"
                              onClick={() => setTitleArtModalOpen(true)}
                            >
                              <Type size={14} aria-hidden="true"/>
                              {activePreset.title_image ? '更换或恢复文字标题' : '上传透明艺术字'}
                            </Button>
                          </div>
                          {titleArtModalOpen && (
                            <TitleArtDialog theme={activePreset} onClose={() => setTitleArtModalOpen(false)}/>
                          )}

                          {onToggleAutoAtmosphere && (
                            <div className="setting-row">
                              <div className="setting-row-copy">
                                <strong>随音/随图自动氛围</strong>
                                <p>播放歌曲或发送图片时自动过渡氛围光影</p>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={autoAtmosphere}
                                aria-label="随音/随图自动氛围"
                                className="toggle-switch"
                                onClick={() => onToggleAutoAtmosphere(!autoAtmosphere)}
                              >
                                <span className="toggle-track" aria-hidden="true">
                                  <span className="toggle-thumb"/>
                                </span>
                                <span className="toggle-state">{autoAtmosphere ? '已开启' : '已关闭'}</span>
                              </button>
                            </div>
                          )}

                        </section>
                      </div>

                      <aside className="settings-appearance-preview" aria-label="实时视觉预览区">
                        <SettingsVisualPreview
                          preset={activePreset}
                          themes={themes}
                          material={draftMaterial}
                          unsavedMaterial={draftDirty}
                          customImage={customImage}
                          customRgb={customRgb}
                          colorMode={theme}
                          onColorModeChange={changeTheme}
                          heroTitle={heroTitle}
                        />
                      </aside>
                    </div>
                  )}

                  {activeTab === 'netease' && (
                    <div className="settings-tab-stack" data-settings-panel="netease">
                      <section className="settings-card" data-entity-id="netease">
                        <h2>网易云音乐</h2>
                        {qrLogin.error && <p role="alert">{qrLogin.error}</p>}
                        {loading && <p role="status">正在读取连接状态…</p>}
                        {account?.connected ? (
                          <div className="account-card">
                            <div className="account-identity">
                              {account.avatar && <img src={account.avatar} alt=""/>}
                              <div>
                                <strong>{account.nickname || '网易云音乐'}</strong>
                                <p>已连接</p>
                              </div>
                            </div>
                            <Button
                              variant="secondary"
                              disabled={working}
                              onClick={() =>
                                setConfirmation({
                                  title: '退出网易云连接？',
                                  description: '本地音乐和已存的歌单仍会保留。',
                                  action: async () => {
                                    await bus.execute({
                                      type: 'account.logout',
                                      actor: 'user',
                                      tier: 'T3',
                                      summary: '退出网易云连接',
                                      do: async () => {
                                        await api('/netease/logout', {});
                                      },
                                    });
                                    connectedCallback.current(false, {connected: false});
                                    setAccount({connected: false});
                                    qrLogin.stop();
                                    setReload(value => value + 1);
                                  },
                                })
                              }
                            >
                              退出连接
                            </Button>
                          </div>
                        ) : (
                          <>
                            <p className="settings-card-desc">扫码连接，收藏、每日推荐和歌单就能一起整理。</p>
                            <div className="settings-netease-actions">
                              <Button
                                variant="primary"
                                disabled={working || qrLogin.loading}
                                onClick={() => void qrLogin.start()}
                              >
                                {working || qrLogin.loading ? '正在准备…' : qr ? '刷新二维码' : '扫码连接网易云'}
                              </Button>
                            </div>
                            {qr && (
                              <div className="qr-area">
                                {qr.qrimg ? (
                                  <div className="qr-plate">
                                    <img src={qr.qrimg} alt="网易云登录二维码"/>
                                  </div>
                                ) : (
                                  <p>二维码暂时不可用，请刷新后重试。</p>
                                )}
                                <p role="status">
                                  {qrCode === 800
                                    ? '二维码已过期，请刷新后再试'
                                    : qrCode === 802
                                      ? '已扫码，请在手机端确认'
                                      : '请打开网易云手机端扫一扫'}
                                </p>
                                <Button
                                  variant="secondary"
                                  onClick={() => {
                                    generation.current++;
                                    qrLogin.stop();
                                    setWorking(false);
                                  }}
                                >
                                  取消扫码
                                </Button>
                              </div>
                            )}
                            <details className="settings-cookie-details">
                              <summary>手动粘贴登录信息</summary>
                              <div className="field">
                                <label htmlFor={loginInfoId}>网页登录信息</label>
                                <textarea
                                  id={loginInfoId}
                                  autoComplete="off"
                                  spellCheck={false}
                                  value={loginInfo}
                                  disabled={working}
                                  onChange={event => setLoginInfo(event.target.value)}
                                />
                              </div>
                              <Button
                                variant="secondary"
                                disabled={working || loginInfo.trim().length < 10}
                                onClick={() => void connect()}
                              >
                                连接网易云
                              </Button>
                            </details>
                          </>
                        )}
                        {notice && <p role="status">{notice}</p>}
                        {error && (
                          <div className="settings-error-retry">
                            <p role="alert">{error}</p>
                            <Button
                              variant="secondary"
                              disabled={loading || working}
                              onClick={() => setReload(value => value + 1)}
                            >
                              重新读取连接
                            </Button>
                          </div>
                        )}
                      </section>
                    </div>
                  )}

                  {activeTab === 'model' && (
                    <div className="settings-tab-stack" data-settings-panel="model">
                      <section className="settings-card">
                        <div className="settings-card-head">
                          <div>
                            <h2>对话助手与模型接口</h2>
                            <p className="settings-card-desc">
                              默认内置本地音乐助手即可直接选曲；如需更强的自然语言理解或工具调用，可在此接入兼容接口。
                            </p>
                          </div>
                          <span className="settings-model-pill" data-state={modelState || 'local'}>
                            <Sparkles size={13} aria-hidden="true"/>
                            {modelState === 'connected' ? '外部模型已连接' : modelState === 'disconnected' ? '连接待检查' : '内置助手'}
                          </span>
                        </div>

                        <OptionalModelSettings
                          modelState={modelState}
                          bus={bus}
                          open={openModelSettings}
                          onModelStateChange={onModelStateChange}
                          onConfirmClear={action =>
                            setConfirmation({
                              title: '清除对话助手设置？',
                              description: '清除后将使用内置助手，音乐和歌单仍会保留。',
                              confirmLabel: '清除设置',
                              action,
                            })
                          }
                        />
                      </section>
                    </div>
                  )}

                  {activeTab === 'engine' && (
                    <div className="settings-tab-stack" data-settings-panel="engine">
                      <section className="settings-card" data-entity-id="engine">
                        <h2>后台分析</h2>
                        <p className="settings-card-desc">
                          控制本地与网易云曲目的自动声学预分析开关、单批上限及后台队列运行状态。
                        </p>
                        <AnalysisSettingsPanel/>
                      </section>
                    </div>
                  )}

                  {activeTab === 'desktop' && (
                    <div className="settings-tab-stack" data-settings-panel="desktop">
                      <section className="settings-card" data-entity-id="launcher-prefs">
                        <div className="settings-card-head">
                          <div>
                            <h2>TuneSeek.exe 关闭窗口行为</h2>
                            <p className="settings-card-desc">
                              仅在使用独立桌面启动器时生效。用 start.bat 启动的服务，请双击 stop.bat 退出。
                            </p>
                          </div>
                          {prefsLoading && <span className="settings-inline-badge">读取中…</span>}
                        </div>

                        <div className="settings-choice-grid" role="radiogroup" aria-label="关闭窗口行为">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={closeBehavior === 'exit'}
                            className="settings-choice-card"
                            data-close-behavior="exit"
                            data-active={closeBehavior === 'exit'}
                            disabled={prefsSaving}
                            onClick={() => void handleChangeCloseBehavior('exit')}
                          >
                            <span className="settings-choice-head">
                              <strong>关闭窗口时自动退出并释放显存</strong>
                              {closeBehavior === 'exit' && <Check size={15} className="settings-choice-check" aria-hidden="true"/>}
                            </span>
                            <small>关闭全部窗口后自动停止本地推理服务，立即释放 GPU 显存与内存。</small>
                          </button>

                          <button
                            type="button"
                            role="radio"
                            aria-checked={closeBehavior === 'tray'}
                            className="settings-choice-card"
                            data-close-behavior="tray"
                            data-active={closeBehavior === 'tray'}
                            disabled={prefsSaving}
                            onClick={() => void handleChangeCloseBehavior('tray')}
                          >
                            <span className="settings-choice-head">
                              <strong>关闭窗口时退到系统托盘待命</strong>
                              {closeBehavior === 'tray' && <Check size={15} className="settings-choice-check" aria-hidden="true"/>}
                            </span>
                            <small>保持后台服务待命，双击右下角托盘图标即可快速唤回窗口。</small>
                          </button>
                        </div>

                        {prefsNotice && (
                          <p className="settings-feedback" role="status">
                            {prefsNotice}
                          </p>
                        )}
                        {prefsError && (
                          <p className="settings-feedback is-error" role="alert">
                            {prefsError}
                          </p>
                        )}
                      </section>

                      {onReplaySetup && (
                        <section className="settings-card" data-entity-id="onboarding">
                          <h2>新手引导</h2>
                          <div className="setting-row">
                            <div className="setting-row-copy">
                              <strong>重新查看首次引导</strong>
                              <p>重新体验扫码连接网易云与对话助手连接步骤</p>
                            </div>
                            <Button
                              variant="secondary"
                              onClick={() => {
                                requestClose();
                                onReplaySetup();
                              }}
                            >
                              重新演示引导流程
                            </Button>
                          </div>
                        </section>
                      )}
                    </div>
                  )}
                </div>
              </main>
            </div>
          </>
        )}
      </dialog>

      <ConfirmDialog
        open={!!confirmation}
        title={confirmation?.title || ''}
        description={confirmation?.description || ''}
        confirmLabel={confirmation?.confirmLabel}
        variant="danger"
        onClose={() => setConfirmation(null)}
        onConfirm={async () => {
          await confirmation?.action();
        }}
      />
    </>
  );
}

function OptionalModelSettings({
  bus,
  onConfirmClear,
  open,
  onModelStateChange,
  modelState,
}: {
  modelState?: string;
  bus: CommandBus;
  onConfirmClear: (action: () => Promise<void>) => void;
  open?: boolean;
  onModelStateChange?: (state: 'connected' | 'local' | 'disconnected', model?: string) => void;
}) {
  const addressId = useId();
  const secretId = useId();
  const modelId = useId();
  const details = useRef<HTMLDetailsElement>(null);
  const alive = useRef(true);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      request.current?.abort();
    };
  }, []);

  const [settings, setSettings] = useState<ModelSettings | null>(null);
  const [address, setAddress] = useState('');
  const [secret, setSecret] = useState('');
  const [model, setModel] = useState('');
  const [loading, setLoading] = useState(true);
  const [operation, setOperation] = useState<'save' | 'test' | 'clear' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const busy = loading || operation !== null;

  useEffect(() => {
    if (!open || loading) return;
    const element = details.current;
    if (!element) return;
    element.open = true;
    const frame = requestAnimationFrame(() => element.scrollIntoView({block: 'nearest', behavior: 'auto'}));
    return () => cancelAnimationFrame(frame);
  }, [open, loading]);

  const apply = (next: ModelSettings) => {
    setSettings(next);
    setAddress(next.configured ? next.base_url : '');
    setModel(next.configured ? next.model : '');
    setSecret('');
  };

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setLoadError(false);
    void modelApi
      .settings(controller.signal)
      .then(next => {
        if (!controller.signal.aborted) apply(next);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoadError(true);
          setError('暂时没能读取对话设置，请重试。');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reload]);

  const dirty =
    address.trim() !== (settings?.configured ? settings.base_url : '') ||
    model.trim() !== (settings?.configured ? settings.model : '') ||
    !!secret;

  let validAddress = false;
  let localAddress = false;
  try {
    const url = new URL(address.trim());
    localAddress = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    validAddress =
      !!url.hostname &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !/[\s<>\\]/.test(address.trim()) &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && localAddress));
  } catch {
    /* An incomplete address stays editable. */
  }
  const needsSecret = !localAddress && !(settings?.has_key && address.trim() === settings.base_url);
  const canSave = validAddress && !!model.trim() && (!needsSecret || !!secret.trim()) && !/\s/.test(secret);

  async function save() {
    if (busy || !canSave) return;
    setOperation('save');
    setError('');
    setNotice('');
    const controller = new AbortController();
    request.current = controller;
    let saved: ModelSettings | null = null;
    try {
      await bus.execute({
        type: 'model.settings.save',
        actor: 'user',
        tier: 'T3',
        targetKey: 'model-settings',
        summary: '保存对话助手设置',
        do: async () => {
          if (controller.signal.aborted) return;
          const next = await modelApi.save({base_url: address.trim(), model: model.trim(), api_key: secret});
          saved = next;
          if (alive.current) apply(next);
        },
      });
      if (controller.signal.aborted || !alive.current) return;
      const result = await modelApi.test(controller.signal);
      if (controller.signal.aborted || !alive.current) return;
      onModelStateChange?.(result.ok ? 'connected' : 'disconnected', model.trim());
      if (result.ok) setNotice('设置已保存，连接成功，可以开始对话了。');
      else setError('设置已保存，暂时未能连上对话助手，请检查服务地址、访问密钥和模型名称后重试。');
    } catch {
      if (controller.signal.aborted || !alive.current) return;
      if (saved) onModelStateChange?.('disconnected', model.trim());
      setError('暂时没能保存或连接，请检查服务地址、访问密钥和模型名称后重试。');
    } finally {
      if (alive.current) {
        setSecret('');
        setOperation(null);
      }
    }
  }

  async function test() {
    if (busy || dirty || !settings?.configured) return;
    setOperation('test');
    setError('');
    setNotice('');
    const controller = new AbortController();
    request.current = controller;
    try {
      const result = await modelApi.test(controller.signal);
      if (controller.signal.aborted || !alive.current) return;
      onModelStateChange?.(result.ok ? 'connected' : 'disconnected', settings.model);
      if (result.ok) setNotice('连接成功，可以开始对话了。');
      else setError('还没有连上对话助手，请检查已保存的设置，或继续使用内置助手。');
    } catch {
      if (controller.signal.aborted || !alive.current) return;
      onModelStateChange?.('disconnected', settings.model);
      setError('暂时没能连接，请检查服务地址、访问密钥和模型名称，也可以稍后重试。');
    } finally {
      if (alive.current) setOperation(null);
    }
  }

  async function clear() {
    setOperation('clear');
    setError('');
    setNotice('');
    try {
      await bus.execute({
        type: 'model.settings.clear',
        actor: 'user',
        tier: 'T3',
        targetKey: 'model-settings',
        summary: '清除对话助手设置',
        do: async () => {
          const next = await modelApi.clear();
          if (alive.current) apply(next);
        },
      });
      if (!alive.current) return;
      onModelStateChange?.('local');
      setLoadError(false);
      setNotice('已清除设置，接下来使用内置助手。');
    } finally {
      if (alive.current) setOperation(null);
    }
  }

  return (
    <details ref={details} className="optional-model-settings" data-entity-id="model-settings" data-ai-highlight="false">
      <summary>
        对话助手设置 <span>· {modelState === 'connected' ? '已连接' : settings?.mode === 'model' ? '尚未连接' : '内置助手'}</span>
      </summary>
      <div aria-busy={busy}>
        {loading && <p role="status">正在读取对话设置…</p>}
        <div className="field">
          <label htmlFor={addressId}>服务地址</label>
          <input
            id={addressId}
            type="url"
            placeholder="填写服务提供方给你的地址"
            autoComplete="off"
            spellCheck={false}
            maxLength={500}
            value={address}
            disabled={busy || loadError}
            onChange={e => {
              setAddress(e.target.value);
              setNotice('');
            }}
          />
        </div>
        <div className="field">
          <label htmlFor={secretId}>访问密钥</label>
          <input
            id={secretId}
            type="password"
            placeholder={settings?.has_key ? '已加密保存，留空沿用' : '粘贴你的访问密钥'}
            autoComplete="new-password"
            spellCheck={false}
            maxLength={4096}
            value={secret}
            disabled={busy || loadError}
            onChange={e => {
              setSecret(e.target.value);
              setNotice('');
            }}
          />
        </div>
        <div className="field">
          <label htmlFor={modelId}>模型名称</label>
          <input
            id={modelId}
            placeholder="deepseek-flash"
            autoComplete="off"
            spellCheck={false}
            maxLength={150}
            value={model}
            disabled={busy || loadError}
            onChange={e => {
              setModel(e.target.value);
              setNotice('');
            }}
          />
        </div>
        <div className="model-settings-actions">
          <Button variant="primary" disabled={busy || loadError || !canSave || !dirty} onClick={() => void save()}>
            {operation === 'save' ? '正在保存…' : '保存设置'}
          </Button>
          <Button
            variant="secondary"
            disabled={busy || dirty || !settings?.configured || loadError}
            onClick={() => void test()}
          >
            {operation === 'test' ? '正在测试…' : '测试连接'}
          </Button>
          <Button
            variant="secondary"
            disabled={busy || (!settings?.configured && !loadError)}
            onClick={() => onConfirmClear(clear)}
          >
            清除设置
          </Button>
        </div>
        {operation && (
          <p role="status">
            {operation === 'test' ? '正在尝试连接，请稍等…' : operation === 'clear' ? '正在清除设置…' : '正在保存设置…'}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        {loadError && (
          <Button variant="secondary" disabled={busy} onClick={() => setReload(value => value + 1)}>
            重试读取设置
          </Button>
        )}
      </div>
    </details>
  );
}
