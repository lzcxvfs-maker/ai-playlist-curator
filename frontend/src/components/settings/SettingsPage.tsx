import {LanguageSwitch} from '../../layout/LanguageSwitch';
import {tr} from '../../core/i18n';
import {useEffect, useId, useMemo, useRef, useState, type CSSProperties, type JSX, type PointerEvent} from 'react';
import {
  ArrowLeft,
  Bot,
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
  modelApi,
  musicApi,
  themeApi,
  friendly,
  type Account,
  type AtmosphereMaterial,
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
  {id: 'appearance', label: tr('视觉与主题', 'Appearance'), description: tr('预览、主题、雾面材质与背景', 'Themes, effects and backgrounds'), icon: Palette},
  {id: 'netease', label: tr('网易云账号', 'NetEase account'), description: tr('扫码登录与连接状态', 'QR code and connection status'), icon: Disc3},
  {id: 'model', label: tr('对话模型', 'Chat model'), description: tr('助手服务地址与访问密钥', 'Service URL and API key'), icon: Bot},
  {id: 'engine', label: tr('音频与分析', 'Audio & analysis'), description: tr('后台预分析与曲库上限', 'Background analysis and limits'), icon: SlidersHorizontal},
  {id: 'desktop', label: tr('桌面与引导', 'Desktop & setup'), description: tr('启动、退出与新手引导', 'Startup, shutdown and welcome tour'), icon: Monitor},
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
          setError(tr('暂时无法读取网易云连接，其他设置仍可使用。', 'Couldn’t check the NetEase Cloud Music connection. Other settings are still available.'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [open, reload]);

  const qrLogin = useQrLogin({
    active: open,
    onConnected: next => {
      setAccount(next);
      connectedCallback.current(next.connected, next);
      setNotice(tr('已连接网易云，可以到「选择歌曲」挑歌了。', 'Connected to NetEase Cloud Music. Open “Select tracks” to choose music.'));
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
      if (current === generation.current) setError(tr('暂时没能完成，请检查连接后重试。', 'Check your connection and try again.'));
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
      setAtmoError(e instanceof Error ? e.message : tr('暂时无法读取这张图片', 'Couldn’t read this image.'));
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
        summary: tr('连接网易云', 'Connect to NetEase Cloud Music'),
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
      setNotice(next.connected ? tr('已连接网易云。', 'Connected to NetEase Cloud Music.') : tr('登录信息尚未生效，请检查后重试。', 'Sign-in failed. Check your details and try again.'));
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
      setMaterialNotice(tr(`已保存「${targetName}」的雾面材质`, `Saved glass effects for “${targetName}”`));
    } catch (e) {
      setMaterialError(friendly(e instanceof Error ? e.message : tr('材质保存失败，请重试。', 'Couldn’t save the effects. Try again.')));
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
      setMaterialNotice(tr(`已还原「${targetName}」的默认材质预览`, `Previewing the default effects for “${targetName}”`));
      return;
    }

    setSavingMaterial(true);
    try {
      const saved = await themeApi.setMaterial(targetId, null);
      recordSavedTheme(saved);
      void refreshThemes();
      setDraftMaterial(presetDefault);
      setDraftDirty(false);
      setMaterialNotice(tr(`已恢复「${targetName}」的默认材质`, `Restored the default effects for “${targetName}”`));
    } catch (e) {
      setMaterialError(friendly(e instanceof Error ? e.message : tr('恢复默认材质失败，请重试。', 'Couldn’t restore the default effects. Try again.')));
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
      setCriteriaNotice(tr(`已恢复「${target.name}」的出厂默认筛选条件`, `Restored the default filters for “${target.name}”`));
    } catch (e) {
      setCriteriaError(friendly(e instanceof Error ? e.message : tr('恢复默认筛选条件失败，请重试。', 'Couldn’t restore the default filters. Try again.')));
    } finally {
      setResettingCriteria(false);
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
                  <span>{tr('返回', 'Back')}</span>
                </Button>
                <div className="settings-header-crumb">
                  <h1 id={titleId} className="settings-page-title">{tr('设置', 'Settings')}</h1>
                  <span className="settings-page-sep" aria-hidden="true">/</span>
                  <span className="settings-page-section-name">{activeNav.label}</span>
                </div>
              </div>
              <LanguageSwitch/>
              <Button
                variant="icon"
                className="settings-close-btn"
                aria-label={tr('关闭设置', 'Close settings')}
                title={tr('关闭设置', 'Close settings')}
                onClick={requestClose}
              >
                <X size={18} aria-hidden="true"/>
              </Button>
            </header>

            <div className="settings-shell">
              <nav className="settings-nav" aria-label={tr('设置目录', 'Settings sections')}>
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
                              <h2>{tr('主题选择与管理', 'Manage themes')}</h2>
                              <p className="settings-card-desc">{tr('切换首页与工作台的视觉皮肤，不影响当前选曲条件与参考曲。', 'Change the look of Home and the workspace while keeping your filters and reference tracks.')}</p>
                            </div>
                            {onOpenCreateTheme && (
                              <Button
                                variant="secondary"
                                onClick={() => {
                                  onOpenCreateTheme();
                                }}
                              >
                                <Plus size={14} aria-hidden="true"/>
                                {tr('存为自定义主题', 'Save as custom theme')}
                              </Button>
                            )}
                          </div>

                          {onSelectBand && (
                            <div className="settings-theme-grid" role="radiogroup" aria-label={tr('氛围主题', 'Themes')}>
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
                                            <span className="settings-theme-custom-dot" title={tr('已调教专属雾面材质', 'Custom glass effects')}>
                                              {tr('已调材质', 'Custom')}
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
                                          aria-label={tr(`设定「${item.name}」的主题曲`, `Set a theme song for “${item.name}”`)}
                                          title={
                                            item.theme_song
                                              ? tr(`主题曲：《${item.theme_song.title}》`, `Theme song · “${item.theme_song.title}”`)
                                              : tr(`设定「${item.name}」的主题曲`, `Set a theme song for “${item.name}”`)
                                          }
                                          onClick={() => {
                                            onOpenThemeSong(item);
                                          }}
                                        >
                                          <Music size={12} aria-hidden="true"/>
                                          <span>{tr('主题曲', 'Theme song')}</span>
                                        </button>
                                      )}
                                      <TitleArtAction theme={item} labelText={tr('艺术字', 'Title art')}/>
                                      {item.has_preset && onApplyThemePreset && (
                                        <button
                                          type="button"
                                          className="theme-action-chip"
                                          title={tr(`套用「${item.name}」的筛选条件`, `Apply filters from “${item.name}”`)}
                                          onClick={() => {
                                            requestClose();
                                            onApplyThemePreset(item);
                                          }}
                                        >
                                          <SlidersHorizontal size={11} aria-hidden="true"/>
                                          {tr('套用条件', 'Use filters')}
                                        </button>
                                      )}
                                      {item.is_custom && onOpenEditTheme && (
                                        <button
                                          type="button"
                                          className="theme-action-icon"
                                          aria-label={tr(`编辑主题「${item.name}」`, `Edit theme “${item.name}”`)}
                                          title={tr(`编辑「${item.name}」`, `Edit “${item.name}”`)}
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
                                          aria-label={tr(`删除主题「${item.name}」`, `Delete theme “${item.name}”`)}
                                          title={tr(`删除「${item.name}」`, `Delete “${item.name}”`)}
                                          onClick={() => {
                                            onDeleteTheme(item);
                                          }}
                                        >
                                          <Trash2 size={13} aria-hidden="true"/>
                                          {tr('删除', 'Delete')}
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
                                  <strong>{tr('当前主题筛选条件 ·', 'Theme filters ·')} {activePreset.name}</strong>
                                  {!activePreset.is_custom && activePreset.has_custom_criteria && (
                                    <span className="settings-material-status" data-customized="true">
                                      {tr('已自定义筛选条件', 'Custom filters')}
                                    </span>
                                  )}
                                </div>
                                <p>
                                  {activePreset.has_preset
                                    ? tr('调整时会将主题条件载入当前工作台，保存后用于模板直出和每日推荐。', 'Editing loads this theme’s filters into the workspace. Saved changes apply to quick picks and Daily Picks.')
                                    : tr('这个主题目前只改变外观。可以将当前工作台的筛选条件添加为主题模板。', 'This theme only changes the appearance. Add your workspace filters to use it as a template.')}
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
                                    {activePreset.has_preset ? tr('调整筛选条件', 'Edit filters') : tr('添加筛选条件', 'Add filters')}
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
                                    {resettingCriteria ? tr('恢复中…', 'Restoring…') : tr('恢复默认条件', 'Reset filters')}
                                  </Button>
                                )}
                              </div>
                            </div>
                          )}
                        </section>

                        <section className="settings-card" data-entity-id="material-tuner" aria-labelledby={materialGroupId}>
                          <div className="settings-card-head">
                            <div>
                              <h2 id={materialGroupId}>{tr('当前主题雾面材质调教 ·', 'Glass effects ·')} {activePreset.name}</h2>
                              <p className="settings-card-desc">
                                {tr('支持系统主题与个人主题。调节雾面柔焦、明暗对比与胶片颗粒，右侧预览与当前页面同步响应。', 'Adjust blur, brightness and film grain for any theme. The preview and current page update as you go.')}
                              </p>
                            </div>
                            <span className="settings-material-status" data-customized={hasSavedMaterial || draftDirty}>
                              {draftDirty ? tr('有未保存调整', 'Unsaved changes') : hasSavedMaterial ? tr('已保存自定义材质', 'Custom effects saved') : tr('默认预设材质', 'Default effects')}
                            </span>
                          </div>

                          {activePreset.id === 'default' && !customImage && (
                            <p className="settings-inline-tip">
                              {tr('当前「原声」主题使用纯色空气感底场；若在下方上传自定义背景图，雾面柔焦、明暗与颗粒参数将直接作用于背景画面。', 'Original uses a solid background. Upload a background image below to apply blur, brightness and film grain to it.')}
                            </p>
                          )}

                          <div className="settings-template-row" role="group" aria-label={tr('套用材质模板', 'Apply an effects preset')}>
                            <span className="settings-template-label">{tr('套用材质模板', 'Apply an effects preset')}</span>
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
                                    aria-valuetext={tr(`${slider.format(value)} · ${slider.lowLabel}到${slider.highLabel}`, `${slider.format(value)} · ${slider.lowLabel} to ${slider.highLabel}`)}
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
                              {savingMaterial ? tr('正在保存…', 'Saving…') : tr('保存材质', 'Save effects')}
                            </Button>
                            <Button
                              variant="secondary"
                              disabled={!canResetMaterial}
                              onClick={() => void handleResetMaterial()}
                            >
                              <RotateCcw size={14} aria-hidden="true"/>
                              {tr('恢复默认材质', 'Reset effects')}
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
                          <h2>{tr('当前主题背景、艺术字与主题曲 ·', 'Background, title and song ·')} {activePreset.name}</h2>
                          <p className="settings-card-desc">
                            {tr('临时覆盖当前画面的氛围背景图，或为当前主题配置透明底标题艺术字、主题曲与随音自动光影。', 'Preview a different background, choose title art and a theme song, or let the lighting follow your music.')}
                          </p>

                          {onOpenThemeSong && (
                            <div className="setting-row" data-entity-id="theme-song-setting">
                              <div className="setting-row-copy">
                                <strong>{tr('主题回退主题曲', 'Fallback theme song')}</strong>
                                <p>
                                  {activePreset.theme_song
                                    ? tr(`已设：《${activePreset.theme_song.title}》 — ${activePreset.theme_song.artist || '未知歌手'}`, `“${activePreset.theme_song.title}” — ${activePreset.theme_song.artist || 'Unknown artist'}`)
                                    : tr('未设定（今日没有符合该主题的每日推荐时，将播放这里设定的主题曲）', 'No song selected. A theme song plays when none of today’s picks match this theme.')}
                                </p>
                              </div>
                              <Button
                                variant="secondary"
                                onClick={() => {
                                  onOpenThemeSong(activePreset);
                                }}
                              >
                                <Music size={14} aria-hidden="true"/>
                                {tr('选择 / 更换主题曲', 'Choose or change song')}
                              </Button>
                            </div>
                          )}

                          <div className="settings-atmo-upload">
                            {customImage && <img className="theme-upload-thumb" src={customImage} alt={tr('当前氛围图', 'Background image')}/>}
                            <input
                              ref={atmoFileRef}
                              type="file"
                              accept={THEME_IMAGE_ACCEPT}
                              hidden
                              aria-label={tr('上传自定义氛围图', 'Upload a custom background')}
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
                              {uploadingAtmo ? tr('读取中…', 'Loading…') : tr('上传氛围图', 'Upload background')}
                            </Button>
                            {customImage && (
                              <Button
                                variant="ghost"
                                onClick={() => clearCustomAtmosphere()}
                                title={tr(`恢复「${activePreset.name}」内置氛围`, `Restore the default background for “${activePreset.name}”`)}
                              >
                                <RotateCcw size={14} aria-hidden="true"/>
                                {tr('恢复', 'Restore')}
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
                              <strong>{tr('当前主题标题艺术字 ·', 'Title art ·')} {activePreset.name}</strong>
                              <p>
                                {activePreset.title_image
                                  ? tr('已设置透明艺术字，首页与预览将展示该艺术字。', 'Your custom title art appears on Home and in the preview.')
                                  : tr('当前使用宋体文字标语，可上传透明 PNG / WebP 艺术字替换。', 'The title uses serif text. Upload a transparent PNG or WebP to replace it.')}
                              </p>
                            </div>
                            <Button
                              variant="secondary"
                              aria-label={tr('管理当前主题标题艺术字', 'Manage title art for this theme')}
                              aria-haspopup="dialog"
                              onClick={() => setTitleArtModalOpen(true)}
                            >
                              <Type size={14} aria-hidden="true"/>
                              {activePreset.title_image ? tr('更换或恢复文字标题', 'Change art or restore text') : tr('上传透明艺术字', 'Upload transparent title art')}
                            </Button>
                          </div>
                          {titleArtModalOpen && (
                            <TitleArtDialog theme={activePreset} onClose={() => setTitleArtModalOpen(false)}/>
                          )}

                          {onToggleAutoAtmosphere && (
                            <div className="setting-row">
                              <div className="setting-row-copy">
                                <strong>{tr('随音/随图自动氛围', 'Adaptive lighting')}</strong>
                                <p>{tr('播放歌曲或发送图片时自动过渡氛围光影', 'Adjust lighting automatically when you play music or send an image')}</p>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={autoAtmosphere}
                                aria-label={tr('随音/随图自动氛围', 'Adaptive lighting')}
                                className="toggle-switch"
                                onClick={() => onToggleAutoAtmosphere(!autoAtmosphere)}
                              >
                                <span className="toggle-track" aria-hidden="true">
                                  <span className="toggle-thumb"/>
                                </span>
                                <span className="toggle-state">{autoAtmosphere ? tr('已开启', 'On') : tr('已关闭', 'Off')}</span>
                              </button>
                            </div>
                          )}

                        </section>
                      </div>

                      <aside className="settings-appearance-preview" aria-label={tr('实时视觉预览区', 'Live preview')}>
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
                        <h2>{tr('网易云音乐', 'NetEase Cloud Music')}</h2>
                        {qrLogin.error && <p role="alert">{qrLogin.error}</p>}
                        {loading && <p role="status">{tr('正在读取连接状态…', 'Checking connection…')}</p>}
                        {account?.connected ? (
                          <div className="account-card">
                            <div className="account-identity">
                              {account.avatar && <img src={account.avatar} alt=""/>}
                              <div>
                                <strong>{account.nickname || tr('网易云音乐', 'NetEase Cloud Music')}</strong>
                                <p>{tr('已连接', 'Connected')}</p>
                              </div>
                            </div>
                            <Button
                              variant="secondary"
                              disabled={working}
                              onClick={() =>
                                setConfirmation({
                                  title: tr('退出网易云连接？', 'Disconnect NetEase Cloud Music?'),
                                  description: tr('本地音乐和已存的歌单仍会保留。', 'Your local tracks and saved playlists will stay on this device.'),
                                  action: async () => {
                                    await bus.execute({
                                      type: 'account.logout',
                                      actor: 'user',
                                      tier: 'T3',
                                      summary: tr('退出网易云连接', 'Disconnect NetEase Cloud Music'),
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
                              {tr('退出连接', 'Disconnect')}
                            </Button>
                          </div>
                        ) : (
                          <>
                            <p className="settings-card-desc">{tr('扫码连接，收藏、每日推荐和歌单就能一起整理。', 'Scan to connect and organize your favorites, Daily Picks and playlists.')}</p>
                            <div className="settings-netease-actions">
                              <Button
                                variant="primary"
                                disabled={working || qrLogin.loading}
                                onClick={() => void qrLogin.start()}
                              >
                                {working || qrLogin.loading ? tr('正在准备…', 'Preparing…') : qr ? tr('刷新二维码', 'Refresh QR code') : tr('扫码连接网易云', 'Scan to connect to NetEase Cloud Music')}
                              </Button>
                            </div>
                            {qr && (
                              <div className="qr-area">
                                {qr.qrimg ? (
                                  <div className="qr-plate">
                                    <img src={qr.qrimg} alt={tr('网易云登录二维码', 'NetEase Cloud Music sign-in QR code')}/>
                                  </div>
                                ) : (
                                  <p>{tr('二维码暂时不可用，请刷新后重试。', 'QR code unavailable. Refresh and try again.')}</p>
                                )}
                                <p role="status">
                                  {qrCode === 800
                                    ? tr('二维码已过期，请刷新后再试', 'QR code expired. Refresh to try again.')
                                    : qrCode === 802
                                      ? tr('已扫码，请在手机端确认', 'Code scanned. Confirm on your phone.')
                                      : tr('请打开网易云手机端扫一扫', 'Scan with the NetEase Cloud Music app')}
                                </p>
                                <Button
                                  variant="secondary"
                                  onClick={() => {
                                    generation.current++;
                                    qrLogin.stop();
                                    setWorking(false);
                                  }}
                                >
                                  {tr('取消扫码', 'Cancel scan')}
                                </Button>
                              </div>
                            )}
                            <details className="settings-cookie-details">
                              <summary>{tr('手动粘贴登录信息', 'Paste sign-in details manually')}</summary>
                              <div className="field">
                                <label htmlFor={loginInfoId}>{tr('网页登录信息', 'Web sign-in details')}</label>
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
                                {tr('连接网易云', 'Connect to NetEase Cloud Music')}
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
                              {tr('重新读取连接', 'Recheck connection')}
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
                            <h2>{tr('对话助手与模型接口', 'Chat assistant and model API')}</h2>
                            <p className="settings-card-desc">
                              {tr('默认内置本地音乐助手即可直接选曲；如需更强的自然语言理解或工具调用，可在此接入兼容接口。', 'The built-in assistant can help you choose tracks right away. Connect a compatible model for more advanced requests and tool use.')}
                            </p>
                          </div>
                          <span className="settings-model-pill" data-state={modelState || 'local'}>
                            <Sparkles size={13} aria-hidden="true"/>
                            {modelState === 'connected' ? tr('外部模型已连接', 'External model connected') : modelState === 'disconnected' ? tr('连接待检查', 'Connection unchecked') : tr('内置助手', 'Built-in assistant')}
                          </span>
                        </div>

                        <OptionalModelSettings
                          modelState={modelState}
                          bus={bus}
                          open={openModelSettings}
                          onModelStateChange={onModelStateChange}
                          onConfirmClear={action =>
                            setConfirmation({
                              title: tr('清除对话助手设置？', 'Clear assistant settings?'),
                              description: tr('清除后将使用内置助手，音乐和歌单仍会保留。', 'TuneSeek will switch to the built-in assistant and keep your tracks and playlists.'),
                              confirmLabel: tr('清除设置', 'Clear settings'),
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
                        <h2>{tr('后台分析', 'Background analysis')}</h2>
                        <p className="settings-card-desc">
                          {tr('控制本地与网易云曲目的自动声学预分析开关、单批上限及后台队列运行状态。', 'Manage automatic analysis for local and NetEase tracks, set batch limits and check the background queue.')}
                        </p>
                        <AnalysisSettingsPanel/>
                      </section>
                    </div>
                  )}

                  {activeTab === 'desktop' && (
                    <div className="settings-tab-stack" data-settings-panel="desktop">
                      <section className="settings-card">
                        <h2>{tr('启动与退出', 'Startup and shutdown')}</h2>
                        <p className="settings-card-desc">
                          {tr('双击 start.bat 启动。关闭网页后服务仍在运行，双击同目录的 stop.bat 可停止服务并释放显存。', 'Double-click start.bat to launch TuneSeek. Closing the browser leaves the service running. To stop it and free GPU memory, double-click stop.bat in the same folder.')}
                        </p>
                      </section>

                      {onReplaySetup && (
                        <section className="settings-card" data-entity-id="onboarding">
                          <h2>{tr('新手引导', 'Welcome tour')}</h2>
                          <div className="setting-row">
                            <div className="setting-row-copy">
                              <strong>{tr('重新查看首次引导', 'Revisit setup')}</strong>
                              <p>{tr('重新体验扫码连接网易云与对话助手连接步骤', 'Walk through NetEase Cloud Music sign-in and assistant setup again.')}</p>
                            </div>
                            <Button
                              variant="secondary"
                              onClick={() => {
                                requestClose();
                                onReplaySetup();
                              }}
                            >
                              {tr('重新演示引导流程', 'Restart tour')}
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
          setError(tr('暂时没能读取对话设置，请重试。', 'Couldn’t load chat settings. Try again.'));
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
        summary: tr('保存对话助手设置', 'Save assistant settings'),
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
      if (result.ok) setNotice(tr('设置已保存，连接成功，可以开始对话了。', 'Settings saved. You’re connected and ready to chat.'));
      else setError(tr('设置已保存，暂时未能连上对话助手，请检查服务地址、访问密钥和模型名称后重试。', 'Settings saved, but the assistant couldn’t connect. Check the service URL, API key and model name, then try again.'));
    } catch {
      if (controller.signal.aborted || !alive.current) return;
      if (saved) onModelStateChange?.('disconnected', model.trim());
      setError(tr('暂时没能保存或连接，请检查服务地址、访问密钥和模型名称后重试。', 'Couldn’t save or connect. Check the service URL, API key and model name, then try again.'));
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
      if (result.ok) setNotice(tr('连接成功，可以开始对话了。', 'Connected. You can start chatting.'));
      else setError(tr('还没有连上对话助手，请检查已保存的设置，或继续使用内置助手。', 'The assistant couldn’t connect. Check your settings or keep using the built-in assistant.'));
    } catch {
      if (controller.signal.aborted || !alive.current) return;
      onModelStateChange?.('disconnected', settings.model);
      setError(tr('暂时没能连接，请检查服务地址、访问密钥和模型名称，也可以稍后重试。', 'Couldn’t connect. Check the service URL, API key and model name or try again later.'));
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
        summary: tr('清除对话助手设置', 'Clear assistant settings'),
        do: async () => {
          const next = await modelApi.clear();
          if (alive.current) apply(next);
        },
      });
      if (!alive.current) return;
      onModelStateChange?.('local');
      setLoadError(false);
      setNotice(tr('已清除设置，接下来使用内置助手。', 'Settings cleared. TuneSeek will use the built-in assistant.'));
    } finally {
      if (alive.current) setOperation(null);
    }
  }

  return (
    <details ref={details} className="optional-model-settings" data-entity-id="model-settings" data-ai-highlight="false">
      <summary>
        {tr('对话助手设置', 'Assistant settings')} <span>· {modelState === 'connected' ? tr('已连接', 'Connected') : settings?.mode === 'model' ? tr('尚未连接', 'Disconnected') : tr('内置助手', 'Built-in assistant')}</span>
      </summary>
      <div aria-busy={busy}>
        {loading && <p role="status">{tr('正在读取对话设置…', 'Loading chat settings…')}</p>}
        <div className="field">
          <label htmlFor={addressId}>{tr('服务地址', 'Service URL')}</label>
          <input
            id={addressId}
            type="url"
            placeholder={tr('填写服务提供方给你的地址', 'Enter the URL from your provider')}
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
          <label htmlFor={secretId}>{tr('访问密钥', 'API key')}</label>
          <input
            id={secretId}
            type="password"
            placeholder={settings?.has_key ? tr('已加密保存，留空沿用', 'Encrypted and saved. Leave blank to keep it.') : tr('粘贴你的访问密钥', 'Paste your API key')}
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
          <label htmlFor={modelId}>{tr('模型名称', 'Model name')}</label>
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
            {operation === 'save' ? tr('正在保存…', 'Saving…') : tr('保存设置', 'Save settings')}
          </Button>
          <Button
            variant="secondary"
            disabled={busy || dirty || !settings?.configured || loadError}
            onClick={() => void test()}
          >
            {operation === 'test' ? tr('正在测试…', 'Testing…') : tr('测试连接', 'Test connection')}
          </Button>
          <Button
            variant="secondary"
            disabled={busy || (!settings?.configured && !loadError)}
            onClick={() => onConfirmClear(clear)}
          >
            {tr('清除设置', 'Clear settings')}
          </Button>
        </div>
        {operation && (
          <p role="status">
            {operation === 'test' ? tr('正在尝试连接，请稍等…', 'Connecting…') : operation === 'clear' ? tr('正在清除设置…', 'Clearing settings…') : tr('正在保存设置…', 'Saving settings…')}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        {loadError && (
          <Button variant="secondary" disabled={busy} onClick={() => setReload(value => value + 1)}>
            {tr('重试读取设置', 'Reload settings')}
          </Button>
        )}
      </div>
    </details>
  );
}
