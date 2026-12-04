'use client';

import {
  Capacitor,
  registerPlugin,
  type Plugin as CapacitorPlugin,
} from '@capacitor/core';
import Image from 'next/image';
import { ChevronDown, ChevronRight, LoaderCircle, X } from 'lucide-react';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import ResponsiveModal from '@/components/common/ui/ResponsiveModal';
import ElasticSlider from '@/components/common/ui/ElasticSlider';
import SettingRow from '@/components/settings/atomic/SettingRow';
import SettingSelect from '@/components/settings/atomic/SettingSelect';
import SettingToggle from '@/components/settings/atomic/SettingToggle';
import { showToast } from '@/components/common/feedback/LightToast';
import { getObjectState, saveObjectState } from '@/lib/core/statePersistence';
import { modalHistory } from '@/lib/hooks/useModalHistory';
import type { CoffeeBean } from '@/types/app';
import { beanCardFields, type BeanCardFields } from './thermalCardFields';

const templates = [
  { value: '纸感豆卡', label: '纸感' },
  { value: '深色档案', label: '档案' },
  { value: '热敏豆签', label: '热敏' },
] as const;
type Template = (typeof templates)[number]['value'];

/** 前三项是热敏纸尺寸，卡面与纸张一一对应；后三项是电子卡比例，仅用于预览。 */
const sizes = [
  { value: '40×30mm', width: 280, height: 210, label: '40×30 mm' },
  { value: '40×60mm', width: 240, height: 360, label: '40×60 mm' },
  { value: '50×70mm', width: 260, height: 364, label: '50×70 mm' },
  { value: '3:4', width: 360, height: 480, label: '3:4' },
  { value: '1:1', width: 380, height: 380, label: '1:1' },
  { value: '9:16', width: 360, height: 640, label: '9:16' },
] as const;
type Size = (typeof sizes)[number]['value'];
const isThermalSize = (size: Size) => size.endsWith('mm');
const paperSizes = sizes.filter(option => isThermalSize(option.value));
const ratioSizes = sizes.filter(option => !isThermalSize(option.value));

const paperTypes = [
  { value: '1', label: '间隙纸' },
  { value: '0', label: '连续纸' },
  { value: '2', label: '黑标纸' },
] as const;
const paperTypeLabel = (paperType: number) =>
  paperTypes.find(option => Number(option.value) === paperType)?.label ??
  '间隙纸';

/** 打印校准持久化（对照原豆卡 ThermalPrintSettings：默认值即真机校准结果）。 */
interface ThermalCalibration {
  density: number;
  paperType: number;
  ignoreNoChip: boolean;
  offsetXmm: number;
  offsetYmm: number;
}
const CALIBRATION_MODULE = 'bean-thermal-print';
const DEFAULT_CALIBRATION: ThermalCalibration = {
  density: 8,
  paperType: 1,
  ignoreNoChip: true,
  offsetXmm: -2.0,
  offsetYmm: 1.0,
};
const loadCalibration = (): ThermalCalibration => ({
  ...DEFAULT_CALIBRATION,
  ...getObjectState(CALIBRATION_MODULE, 'calibration', DEFAULT_CALIBRATION),
});
const signedMm = (value: number) => (value > 0 ? '+' : '') + value.toFixed(1);

interface PrinterDevice {
  id: string;
  name: string;
  rssi: number;
  likelyPrinter: boolean;
}

interface PrinterMedia {
  widthMm: number;
  lengthMm: number;
  thirdParty: boolean;
}

interface PrinterSessionInfo {
  connected?: boolean;
  name?: string;
  batteryBars?: number;
  media?: PrinterMedia;
}

interface CardRequest {
  fields: BeanCardFields;
  template: Template;
  size: Size;
}

interface PrintOptions {
  paper: Size;
  density: number;
  paperType: number;
  ignoreNoChip: boolean;
  mirror: boolean;
  offsetXmm: number;
  offsetYmm: number;
}

interface ThermalPrinterClient extends CapacitorPlugin {
  renderCard(request: CardRequest): Promise<{ image: string }>;
  /** 开始搜索附近设备；每发现设备会触发 `devices` 事件，返回值是结束时的完整列表 */
  scan(): Promise<{ devices: PrinterDevice[] }>;
  /** 立即停止搜索，正在进行的那次 scan 随即返回 */
  stopScan(): Promise<void>;
  connect(options: { id: string }): Promise<PrinterSessionInfo>;
  getConnection(): Promise<PrinterSessionInfo>;
  printLabel(request: CardRequest & PrintOptions): Promise<void>;
  disconnect(): Promise<void>;
}

const capacitorThermalPrinter =
  registerPlugin<ThermalPrinterClient>('ThermalPrinter');

const getErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const SLIDER_HEIGHT = 32;
const SLIDER_RADIUS = 4;
const sliderBase = {
  height: SLIDER_HEIGHT,
  radius: SLIDER_RADIUS,
  textClassName: 'text-xs',
  trackClassName: 'bg-neutral-100 dark:bg-neutral-800',
  fillClassName:
    'bg-neutral-200/45 group-data-[active=true]/elastic-slider:bg-neutral-200/60 dark:bg-neutral-700/25 dark:group-data-[active=true]/elastic-slider:bg-neutral-700/35',
  handleClassName: 'bg-neutral-400/80 dark:bg-neutral-500/80',
  hashMarkClassName:
    'group-data-[active=true]/elastic-slider:bg-neutral-400/15 dark:group-data-[active=true]/elastic-slider:bg-neutral-500/25',
};

// 与「打印标签」面板、设置页共用的 chips 样式；这里落在设置面板的底色上，所以底色深一档
const chipClass = (selected: boolean) =>
  `rounded-[3px] bg-neutral-200/70 px-3 py-2 text-xs font-medium text-neutral-700 transition-all hover:bg-neutral-200 dark:bg-neutral-700/60 dark:text-neutral-200 dark:hover:bg-neutral-700 ${
    selected ? 'opacity-100' : 'opacity-50 hover:opacity-70'
  }`;
const primaryButtonClass =
  'flex w-full items-center justify-center gap-2 rounded-full bg-neutral-900 px-4 py-3 text-sm font-medium text-white transition-transform active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100 dark:bg-white dark:text-neutral-900';
const iconButtonClass =
  'flex h-8 w-8 items-center justify-center rounded-full bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700';
const smallButtonClass =
  'rounded-full bg-neutral-200/60 px-3 py-1.5 text-xs font-medium text-neutral-700 transition active:scale-95 disabled:opacity-50 disabled:active:scale-100 dark:bg-neutral-700 dark:text-neutral-200';
const textButtonClass =
  'px-2 py-1 text-xs text-neutral-500 hover:text-neutral-700 disabled:opacity-50 dark:text-neutral-400 dark:hover:text-neutral-300';
const hintTextClass = 'text-xs text-neutral-500 dark:text-neutral-400';
const errorTextClass = 'text-xs text-red-600 dark:text-red-400';
const spinnerClass = 'animate-spin motion-reduce:animate-none';

/** 设置面板容器，与设置页的分组一致。 */
const SettingGroup: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => (
  <div className="setting-surface overflow-hidden bg-neutral-100 dark:bg-neutral-800/40">
    {children}
  </div>
);

const Chip: React.FC<{
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ selected, disabled, onClick, children }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className={chipClass(selected)}
  >
    {children}
  </button>
);

const Section: React.FC<{
  title: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, footer, children }) => (
  <div className="space-y-3">
    <h3 className="pl-3.5 text-sm font-semibold tracking-wider text-neutral-500 dark:text-neutral-400">
      {title}
    </h3>
    <SettingGroup>{children}</SettingGroup>
    {footer && (
      <div className={`space-y-1.5 px-3.5 ${hintTextClass}`}>{footer}</div>
    )}
  </div>
);

interface ThermalBeanCardProps {
  bean: CoffeeBean;
  onClose: () => void;
  /** 传入即视为蓝牙打印可用；默认使用打包 iOS 应用里的原生插件。 */
  client?: ThermalPrinterClient;
}

export default function ThermalBeanCard({
  bean,
  onClose,
  client,
}: ThermalBeanCardProps) {
  const active = useRef(true);
  const printingRef = useRef(false);
  const connectingRef = useRef<string | null>(null);
  const scanningRef = useRef(false);
  const printer = client ?? capacitorThermalPrinter;
  const available =
    client !== undefined ||
    (Capacitor.getPlatform() === 'ios' &&
      Capacitor.isPluginAvailable('ThermalPrinter'));

  const [template, setTemplate] = useState<Template>('热敏豆签');
  const [size, setSize] = useState<Size>('40×30mm');
  const request = useMemo(
    () => ({ fields: beanCardFields(bean), template, size }),
    [bean, template, size]
  );
  const [preview, setPreview] = useState<{
    request: CardRequest;
    image?: string;
    error?: string;
  }>();
  const currentPreview = preview?.request === request ? preview : undefined;
  const canvas = sizes.find(option => option.value === size) ?? sizes[0];

  const [calibration, setCalibration] =
    useState<ThermalCalibration>(DEFAULT_CALIBRATION);
  // 滑块拖动期间只更新界面与该引用，松手时再落盘，避免每帧写存储
  const calibrationRef = useRef(DEFAULT_CALIBRATION);
  const applyCalibration = useCallback(
    (patch: Partial<ThermalCalibration>, persist: boolean) => {
      const next = { ...calibrationRef.current, ...patch };
      calibrationRef.current = next;
      setCalibration(next);
      if (persist) saveObjectState(CALIBRATION_MODULE, 'calibration', next);
    },
    []
  );
  const [calibrationOpen, setCalibrationOpen] = useState(false);

  const [session, setSession] = useState<PrinterSessionInfo>();
  const [devices, setDevices] = useState<PrinterDevice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [showOtherDevices, setShowOtherDevices] = useState(false);
  const [connectingId, setConnectingId] = useState<string>();
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState('');

  const scan = useCallback(async () => {
    if (scanningRef.current) return;
    scanningRef.current = true;
    setScanning(true);
    setScanError('');
    // 原生侧每次开始搜索都会清空已发现列表（对照原版 startScan），界面同步清空，
    // 否则点到列表里已失效的设备会被原生拒绝
    setDevices([]);
    try {
      const { devices: found } = await printer.scan();
      if (active.current) setDevices(found);
    } catch (error) {
      if (active.current) setScanError(getErrorMessage(error));
    } finally {
      scanningRef.current = false;
      if (active.current) setScanning(false);
    }
  }, [printer]);

  const connect = useCallback(
    async (device: PrinterDevice) => {
      if (connectingRef.current !== null || printingRef.current) return;
      connectingRef.current = device.id;
      setConnectingId(device.id);
      setScanError('');
      // 选定设备后不再继续搜索
      await printer.stopScan().catch(() => {});
      try {
        const info = await printer.connect({ id: device.id });
        if (!active.current) return;
        setSession(info);
        showToast({
          type: 'success',
          title: `已连接 ${info.name || device.name}`,
          duration: 1800,
        });
      } catch (error) {
        if (active.current) setScanError(getErrorMessage(error));
      } finally {
        connectingRef.current = null;
        if (active.current) setConnectingId(undefined);
      }
    },
    [printer]
  );

  const disconnect = useCallback(async () => {
    if (connectingRef.current !== null || printingRef.current) return;
    await printer.disconnect().catch(() => {});
    if (!active.current) return;
    setSession(undefined);
    void scan();
  }, [printer, scan]);

  useEffect(() => {
    active.current = true;
    if (!available) return;
    const saved = loadCalibration();
    calibrationRef.current = saved;
    setCalibration(saved);
    let disposed = false;

    // 边搜边报：设备一出现就进列表
    const listener = printer.addListener('devices', (data: unknown) => {
      const found = (data as { devices?: PrinterDevice[] } | undefined)
        ?.devices;
      if (active.current && found) setDevices(found);
    });

    // 连接由原生侧保持；未连接时打开面板即开始搜索（对照原版 ThermalPrintSheet）
    const start = (info: PrinterSessionInfo) => {
      if (disposed) return;
      if (info.connected) setSession(info);
      else void scan();
    };
    void printer.getConnection().then(start, () => start({ connected: false }));

    return () => {
      disposed = true;
      active.current = false;
      void Promise.resolve(listener).then(handle => handle.remove());
      // 关闭面板只停止搜索，连接保留，下次打开可以直接打印
      void printer.stopScan().catch(() => {});
    };
  }, [available, printer, scan]);

  useEffect(() => {
    if (!available) return;
    let current = true;
    void printer.renderCard(request).then(
      ({ image }) => {
        if (current) setPreview({ request, image });
      },
      (error: unknown) => {
        if (current)
          setPreview({
            request,
            error: getErrorMessage(error),
          });
      }
    );
    return () => {
      current = false;
    };
  }, [available, printer, request]);

  const changeTemplate = useCallback((next: Template) => {
    setTemplate(next);
    // 模板与尺寸联动，对照原豆卡 CardPreviewView：切换模板时换到对应的默认尺寸
    setSize(previous => {
      const thermal = isThermalSize(previous);
      if (next === '热敏豆签' && !thermal) return '40×30mm';
      if (next !== '热敏豆签' && thermal) return '3:4';
      return previous;
    });
  }, []);

  const printable = isThermalSize(size);

  const print = useCallback(async () => {
    if (printingRef.current || connectingRef.current !== null) return;
    if (!session?.connected) {
      showToast({ title: '请先连接打印机' });
      if (!scanningRef.current) void scan();
      return;
    }
    printingRef.current = true;
    setPrinting(true);
    setPrintError('');
    try {
      await printer.printLabel({
        ...request,
        paper: size,
        density: calibrationRef.current.density,
        paperType: calibrationRef.current.paperType,
        ignoreNoChip: calibrationRef.current.ignoreNoChip,
        mirror: true,
        offsetXmm: calibrationRef.current.offsetXmm,
        offsetYmm: calibrationRef.current.offsetYmm,
      });
      if (active.current)
        showToast({ type: 'success', title: '已发送到打印机', duration: 1800 });
    } catch (error) {
      if (!active.current) return;
      setPrintError(getErrorMessage(error));
      // 原生侧出错后通常仍保持连接（对照原版：中断只发 stopPrint，不断连）
      void printer.getConnection().then(
        info => {
          if (active.current) {
            setSession(info.connected ? info : undefined);
          }
        },
        () => {
          if (active.current) setSession(undefined);
        }
      );
    } finally {
      printingRef.current = false;
      if (active.current) setPrinting(false);
    }
  }, [printer, request, scan, session?.connected, size]);

  const connected = session?.connected ? session : undefined;
  const printerSummary = connected
    ? [
        typeof connected.batteryBars === 'number'
          ? `电量 ${connected.batteryBars}/4`
          : '',
        connected.media
          ? `${connected.media.widthMm}×${connected.media.lengthMm} mm`
          : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  const likelyPrinters = devices.filter(device => device.likelyPrinter);
  const otherDevices = devices.filter(device => !device.likelyPrinter);
  const visibleDevices = showOtherDevices
    ? [...likelyPrinters, ...otherDevices]
    : likelyPrinters;
  const busy = printing || connectingId !== undefined;

  // 分组下方：搜索状态与文字操作（对照原版状态行的「停止 / 重新扫描」）。
  // 列表为空时状态行已经在转圈，这里不再重复。
  const printerFooter = connected
    ? '支持硕方 T50、T56、T80 系列蓝牙打印机'
    : scanning
      ? visibleDevices.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-2">
            <span className="flex items-center gap-1.5">
              <LoaderCircle className={`size-3.5 ${spinnerClass}`} />
              正在搜索附近的设备
            </span>
            <button
              type="button"
              className={textButtonClass}
              disabled={busy}
              onClick={() => void printer.stopScan().catch(() => {})}
            >
              停止
            </button>
          </div>
        )
      : devices.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-2">
            <button
              type="button"
              className={textButtonClass}
              disabled={busy}
              onClick={() => void scan()}
            >
              重新搜索
            </button>
            {otherDevices.length > 0 && (
              <button
                type="button"
                className={textButtonClass}
                disabled={busy}
                onClick={() => setShowOtherDevices(current => !current)}
              >
                {showOtherDevices
                  ? '收起其他设备'
                  : `显示其他 ${otherDevices.length} 台附近设备`}
              </button>
            )}
          </div>
        );

  if (!available) {
    return (
      <ResponsiveModal isOpen onClose={onClose}>
        <p role="status" className="p-6 text-sm text-neutral-500">
          蓝牙热敏打印可在打包的 Brew Guide iOS 应用中使用。
        </p>
      </ResponsiveModal>
    );
  }

  return (
    <ResponsiveModal
      isOpen
      onClose={onClose}
      historyId="bean-thermal-print"
      drawerMaxWidth="480px"
      drawerHeight="90vh"
    >
      {({ isMediumScreen }) => (
        <div className="flex h-full flex-col overflow-hidden">
          <div
            className={`sticky top-0 z-10 flex items-center justify-between bg-neutral-50 px-4 pb-3 dark:bg-neutral-900 ${
              isMediumScreen ? 'rounded-t-3xl pt-3' : ''
            }`}
          >
            <button
              type="button"
              onClick={() => modalHistory.back()}
              aria-label="关闭"
              className={iconButtonClass}
            >
              <X className="h-4 w-4" />
            </button>
            <h2 className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-sm text-neutral-600 dark:text-neutral-400">
              热敏豆卡
            </h2>
            <span className="w-8" aria-hidden />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="space-y-5 p-4">
              <div className="flex min-h-48 justify-center rounded bg-neutral-100 p-4 dark:bg-neutral-800">
                {currentPreview?.image ? (
                  <Image
                    unoptimized
                    src={'data:image/png;base64,' + currentPreview.image}
                    alt={bean.name}
                    width={canvas.width}
                    height={canvas.height}
                    className="h-auto max-h-[42vh] w-auto max-w-full rounded-sm object-contain"
                  />
                ) : (
                  <p role="status" className="self-center text-sm">
                    {currentPreview?.error ?? '正在绘制豆卡…'}
                  </p>
                )}
              </div>
              {template === '深色档案' && (
                <p className={hintTextClass}>
                  深色底在热敏纸上会糊成一片，打印时会改用黑字白底的版本。
                </p>
              )}

              {/* 模板与尺寸各自带标签，标签在选项上方（设置页「顶部边距」等行的排法） */}
              <SettingGroup>
                <SettingRow label="模板" vertical>
                  <div className="flex flex-wrap gap-2">
                    {templates.map(option => (
                      <Chip
                        key={option.value}
                        selected={template === option.value}
                        disabled={printing}
                        onClick={() => changeTemplate(option.value)}
                      >
                        {option.label}
                      </Chip>
                    ))}
                  </div>
                </SettingRow>
                <SettingRow label="尺寸" vertical isLast>
                  {/* 热敏纸尺寸与电子卡比例各占一行 */}
                  <div className="space-y-2">
                    {[paperSizes, ratioSizes].map(group => (
                      <div
                        key={group[0].value}
                        className="flex flex-wrap gap-2"
                      >
                        {group.map(option => (
                          <Chip
                            key={option.value}
                            selected={size === option.value}
                            disabled={printing}
                            onClick={() => setSize(option.value)}
                          >
                            {option.label}
                          </Chip>
                        ))}
                      </div>
                    ))}
                  </div>
                </SettingRow>
              </SettingGroup>

              <Section title="打印机" footer={printerFooter}>
                {connected ? (
                  <SettingRow
                    label={connected.name || '硕方打印机'}
                    description={printerSummary || '已连接'}
                    isLast
                  >
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void disconnect()}
                      className={smallButtonClass}
                    >
                      断开
                    </button>
                  </SettingRow>
                ) : (
                  <>
                    {visibleDevices.length === 0 && (
                      <SettingRow
                        label={
                          scanning
                            ? '正在搜索附近的打印机'
                            : scanError
                              ? '搜索失败'
                              : '没有找到附近的蓝牙设备'
                        }
                        description={
                          scanning
                            ? '请让打印机保持开机，并退出硕方官方 App'
                            : scanError
                              ? undefined
                              : '点击重新搜索'
                        }
                        error={scanError || undefined}
                        onClick={scanning ? undefined : () => void scan()}
                        disabled={busy}
                        isLast
                      >
                        {scanning ? (
                          <LoaderCircle
                            className={`size-4 ${spinnerClass} text-neutral-400`}
                          />
                        ) : (
                          <ChevronRight className="size-4 text-neutral-400" />
                        )}
                      </SettingRow>
                    )}
                    {visibleDevices.map((device, index) => (
                      <SettingRow
                        key={device.id}
                        label={device.name || '未命名设备'}
                        description={`${device.likelyPrinter ? '硕方热敏打印机 · 信号' : '附近蓝牙设备 ·'} ${device.rssi} dBm`}
                        onClick={() => void connect(device)}
                        disabled={busy}
                        isLast={index === visibleDevices.length - 1}
                      >
                        {connectingId === device.id ? (
                          <LoaderCircle
                            className={`size-4 ${spinnerClass} text-neutral-400`}
                          />
                        ) : (
                          <ChevronRight className="size-4 text-neutral-400" />
                        )}
                      </SettingRow>
                    ))}
                  </>
                )}
              </Section>
              {scanError && visibleDevices.length > 0 && (
                <p role="alert" className={`-mt-2 ${errorTextClass}`}>
                  {scanError}
                </p>
              )}

              <Section title="打印设置">
                <SettingRow
                  label="打印校准"
                  description={`浓度 ${calibration.density} · ${paperTypeLabel(calibration.paperType)} · 左右 ${signedMm(calibration.offsetXmm)} mm`}
                  onClick={() => setCalibrationOpen(open => !open)}
                  isLast={!calibrationOpen}
                >
                  <ChevronDown
                    className={`size-4 text-neutral-400 transition-transform duration-200 ${
                      calibrationOpen ? 'rotate-180' : ''
                    }`}
                  />
                </SettingRow>
                {calibrationOpen && (
                  <>
                    <div className="grid grid-cols-3 gap-2 p-3">
                      <div data-vaul-no-drag>
                        <ElasticSlider
                          label="浓度"
                          min={1}
                          max={15}
                          step={1}
                          value={calibration.density}
                          onValueChange={value =>
                            applyCalibration({ density: value }, false)
                          }
                          onValueCommit={value =>
                            applyCalibration({ density: value }, true)
                          }
                          {...sliderBase}
                          aria-label="打印浓度"
                        />
                      </div>
                      <div data-vaul-no-drag>
                        <ElasticSlider
                          label="左右"
                          min={-8}
                          max={8}
                          step={0.5}
                          value={calibration.offsetXmm}
                          formatValue={value => signedMm(value) + ' mm'}
                          onValueChange={value =>
                            applyCalibration({ offsetXmm: value }, false)
                          }
                          onValueCommit={value =>
                            applyCalibration({ offsetXmm: value }, true)
                          }
                          {...sliderBase}
                          aria-label="左右微调"
                        />
                      </div>
                      <div data-vaul-no-drag>
                        <ElasticSlider
                          label="上下"
                          min={-5}
                          max={5}
                          step={0.5}
                          value={calibration.offsetYmm}
                          formatValue={value => signedMm(value) + ' mm'}
                          onValueChange={value =>
                            applyCalibration({ offsetYmm: value }, false)
                          }
                          onValueCommit={value =>
                            applyCalibration({ offsetYmm: value }, true)
                          }
                          {...sliderBase}
                          aria-label="上下微调"
                        />
                      </div>
                    </div>
                    <div className="setting-divider" />
                    <SettingRow label="纸张类型">
                      <SettingSelect
                        value={String(calibration.paperType)}
                        options={paperTypes}
                        onChange={value =>
                          applyCalibration({ paperType: Number(value) }, true)
                        }
                        ariaLabel="纸张类型"
                      />
                    </SettingRow>
                    <SettingRow label="第三方纸模式" isLast>
                      <SettingToggle
                        checked={calibration.ignoreNoChip}
                        onChange={checked =>
                          applyCalibration({ ignoreNoChip: checked }, true)
                        }
                        ariaLabel="第三方纸模式"
                      />
                    </SettingRow>
                  </>
                )}
              </Section>
              {calibrationOpen && (
                <p className={`-mt-3 px-3.5 ${hintTextClass}`}>
                  使用无芯片标签纸时请保持第三方纸模式开启；打印偏淡时把浓度调到
                  9–11。
                </p>
              )}
            </div>
          </div>

          {/* 打印按钮固定在底部，不随内容滚动（对照原版 BrewBottomActionBar） */}
          <div className="shrink-0 space-y-2 px-4 pt-3 pb-4">
            {printError && (
              <p role="alert" className={errorTextClass}>
                {printError}
              </p>
            )}
            {!printable && (
              <p className={hintTextClass}>
                电子卡比例只用于预览，选择带 mm 的尺寸后可以打印。
              </p>
            )}
            <button
              type="button"
              className={primaryButtonClass}
              disabled={printing || !printable || !currentPreview?.image}
              onClick={() => void print()}
            >
              {printing ? (
                <>
                  <LoaderCircle className={`size-4 ${spinnerClass}`} />
                  正在打印…
                </>
              ) : (
                '打印一张'
              )}
            </button>
          </div>
        </div>
      )}
    </ResponsiveModal>
  );
}
