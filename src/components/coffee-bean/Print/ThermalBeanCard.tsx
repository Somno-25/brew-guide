'use client';

import { Capacitor, registerPlugin } from '@capacitor/core';
import Image from 'next/image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ResponsiveModal from '@/components/common/ui/ResponsiveModal';
import ElasticSlider from '@/components/common/ui/ElasticSlider';
import { X } from 'lucide-react';
import { getObjectState, saveObjectState } from '@/lib/core/statePersistence';
import { modalHistory } from '@/lib/hooks/useModalHistory';
import type { CoffeeBean } from '@/types/app';
import { beanCardFields } from './thermalCardFields';

const templates = ['纸感豆卡', '深色档案', '热敏豆签'] as const;
const electronicSizes = ['3:4', '1:1', '9:16'] as const;
const thermalSizes = ['40×30mm', '40×60mm', '50×70mm'] as const;
const paperTypes = [
  { value: 1, label: '间隙纸' },
  { value: 0, label: '连续纸' },
  { value: 2, label: '黑标纸' },
] as const;
const sizes = {
  '3:4': [360, 480],
  '1:1': [380, 380],
  '9:16': [360, 640],
  '40×30mm': [280, 210],
  '40×60mm': [240, 360],
  '50×70mm': [260, 364],
} as const;
type Template = (typeof templates)[number];
type Size = keyof typeof sizes;

const templateShortTitles: Record<Template, string> = {
  纸感豆卡: '纸感',
  深色档案: '档案',
  热敏豆签: '热敏',
};

const isThermalSize = (size: Size) =>
  (thermalSizes as readonly string[]).includes(size);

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

function cardFields(bean: CoffeeBean) {
  return beanCardFields(bean);
}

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
  fields: ReturnType<typeof cardFields>;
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

const printer = registerPlugin<{
  renderCard(request: CardRequest): Promise<{ image: string }>;
  scan(): Promise<{ devices: PrinterDevice[] }>;
  connect(options: { id: string }): Promise<PrinterSessionInfo>;
  getConnection(): Promise<PrinterSessionInfo>;
  printLabel(request: CardRequest & PrintOptions): Promise<void>;
  disconnect(): Promise<void>;
}>('ThermalPrinter');

const buttonClass =
  'rounded-lg border border-neutral-300 px-4 py-2 text-sm disabled:opacity-50 dark:border-neutral-700';

const chipClass = (on: boolean) =>
  `rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
    on
      ? 'bg-neutral-800 text-white dark:bg-neutral-200 dark:text-neutral-900'
      : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700'
  }`;

const SLIDER_HEIGHT = 32;
const SLIDER_RADIUS = 4;
const signedMm = (value: number) =>
  (value > 0 ? '+' : '') + value.toFixed(1) + 'mm';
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

export default function ThermalBeanCard({
  bean,
  onClose,
}: {
  bean: CoffeeBean;
  onClose: () => void;
}) {
  const active = useRef(true);
  const pending = useRef(false);
  const native =
    Capacitor.getPlatform() === 'ios' &&
    Capacitor.isPluginAvailable('ThermalPrinter');

  const [template, setTemplate] = useState<Template>('热敏豆签');
  const [size, setSize] = useState<Size>('40×30mm');
  const request = useMemo(
    () => ({ fields: cardFields(bean), template, size }),
    [bean, template, size]
  );
  const [preview, setPreview] = useState<{
    request: CardRequest;
    image?: string;
    error?: string;
  }>();
  const currentPreview = preview?.request === request ? preview : undefined;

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
  const [devices, setDevices] = useState<PrinterDevice[]>([]);
  const [session, setSession] = useState<PrinterSessionInfo>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    active.current = true;
    if (native) {
      const saved = loadCalibration();
      calibrationRef.current = saved;
      setCalibration(saved);
      // 恢复面板时若插件仍保持连接，直接回显状态
      void printer
        .getConnection()
        .then(info => {
          if (active.current && info.connected) setSession(info);
        })
        .catch(() => {});
    }
    return () => {
      active.current = false;
    };
  }, [native]);

  useEffect(() => {
    if (!native) return;
    let current = true;
    void printer.renderCard(request).then(
      ({ image }) => {
        if (current) setPreview({ request, image });
      },
      (error: unknown) => {
        if (current)
          setPreview({
            request,
            error: error instanceof Error ? error.message : String(error),
          });
      }
    );
    return () => {
      current = false;
    };
  }, [native, request]);

  const changeTemplate = useCallback((next: Template) => {
    setTemplate(next);
    // 模板与尺寸联动，对照原豆卡 CardPreviewView：热敏模板只给热敏纸型
    setSize(previous => {
      if (next === '热敏豆签' && !isThermalSize(previous)) return '40×30mm';
      if (next !== '热敏豆签' && isThermalSize(previous)) return '3:4';
      return previous;
    });
  }, []);

  const run = useCallback(
    async (status: string, action: () => Promise<void>) => {
      if (pending.current) return;
      pending.current = true;
      setBusy(true);
      setMessage(status);
      try {
        await action();
      } catch (error) {
        if (active.current) {
          setMessage(error instanceof Error ? error.message : String(error));
          // 原生侧出错后通常仍保持连接（对照原版：中断只发 stopPrint，不断连），
          // 这里以插件实际状态为准，也不清空设备列表，方便直接换一台重试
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
        }
      } finally {
        pending.current = false;
        if (active.current) setBusy(false);
      }
    },
    []
  );

  const handleScan = useCallback(
    () =>
      run('正在搜索附近蓝牙设备…', async () => {
        setDevices([]);
        const { devices: found } = await printer.scan();
        if (!active.current) return;
        setDevices(found);
        const likely = found.filter(device => device.likelyPrinter).length;
        setMessage(
          found.length
            ? '扫到 ' +
                found.length +
                ' 台设备，其中 ' +
                likely +
                ' 台疑似硕方，已排在前面。'
            : '8 秒内没有收到附近蓝牙广播。请让打印机保持开机并靠近 iPhone 后重试。'
        );
      }),
    [run]
  );

  const handleConnect = useCallback(
    (device: PrinterDevice) =>
      run('正在连接并核验硕方打印服务…', async () => {
        const info = await printer.connect({ id: device.id });
        if (!active.current) return;
        setSession(info);
        setMessage('');
      }),
    [run]
  );

  const paper: Size = isThermalSize(size) ? size : '40×30mm';

  if (!native) {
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
              className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700"
            >
              <X className="h-4 w-4" />
            </button>
            <h2 className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-sm text-neutral-600 dark:text-neutral-400">
              热敏豆卡
            </h2>
            <span className="text-xs text-neutral-400">203 DPI · 硕方</span>
          </div>

          <div className="flex-1 overflow-y-auto pb-4">
            <div className="space-y-5 p-4">
              {/* 模板与尺寸 */}
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  {templates.map(option => (
                    <button
                      key={option}
                      type="button"
                      className={chipClass(template === option)}
                      disabled={busy}
                      onClick={() => changeTemplate(option)}
                    >
                      {templateShortTitles[option]}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  {(template === '热敏豆签'
                    ? thermalSizes
                    : electronicSizes
                  ).map(option => (
                    <button
                      key={option}
                      type="button"
                      className={chipClass(size === option)}
                      disabled={busy}
                      onClick={() => setSize(option)}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>

              {/* 预览：与打印共用同一份卡面 */}
              {currentPreview?.image ? (
                <Image
                  unoptimized
                  src={'data:image/png;base64,' + currentPreview.image}
                  alt={bean.name + ' · ' + template}
                  width={sizes[size][0]}
                  height={sizes[size][1]}
                  className="mx-auto h-auto max-h-[42vh] w-auto max-w-full rounded-lg border border-neutral-300 object-contain"
                />
              ) : (
                <p role="status" className="text-sm">
                  {currentPreview?.error ?? '正在绘制豆卡…'}
                </p>
              )}
              {template !== '热敏豆签' && (
                <p className="text-xs text-neutral-500">
                  电子卡模板打印时将按比例适配到 {paper} 标签。
                </p>
              )}

              {/* 打印校准（默认值即原豆卡真机校准结果，修改后自动保存） */}
              <div className="space-y-3 border-t border-neutral-200/60 pt-4 dark:border-neutral-800">
                <div className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                  打印校准
                </div>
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
                <div className="flex flex-wrap gap-2">
                  {paperTypes.map(option => (
                    <button
                      key={option.value}
                      type="button"
                      className={chipClass(
                        calibration.paperType === option.value
                      )}
                      disabled={busy}
                      onClick={() =>
                        applyCalibration({ paperType: option.value }, true)
                      }
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={calibration.ignoreNoChip}
                    disabled={busy}
                    onChange={event =>
                      applyCalibration(
                        { ignoreNoChip: event.target.checked },
                        true
                      )
                    }
                  />
                  第三方纸模式（无芯片标签纸保持开启）
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <div data-vaul-no-drag>
                    <ElasticSlider
                      label="左右"
                      min={-8}
                      max={8}
                      step={0.5}
                      value={calibration.offsetXmm}
                      formatValue={signedMm}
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
                      formatValue={signedMm}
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
              </div>

              {/* 打印机连接 */}
              <div className="space-y-3 border-t border-neutral-200/60 pt-4 dark:border-neutral-800">
                {session?.connected ? (
                  <>
                    <div className="flex items-center justify-between text-sm">
                      <span>
                        已连接 {session.name || '硕方打印机'}
                        {typeof session.batteryBars === 'number' &&
                        session.batteryBars >= 0
                          ? ' · 电量 ' + session.batteryBars + '/4'
                          : ''}
                      </span>
                      <button
                        type="button"
                        className="text-xs text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200"
                        disabled={busy}
                        onClick={() =>
                          void run('正在断开…', async () => {
                            await printer.disconnect();
                            setSession(undefined);
                          })
                        }
                      >
                        断开
                      </button>
                    </div>
                    <button
                      type="button"
                      className="w-full rounded-lg bg-neutral-800 py-2.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-neutral-200 dark:text-neutral-900 dark:hover:bg-neutral-300"
                      disabled={busy || !currentPreview?.image}
                      onClick={() =>
                        void run('正在打印…', async () => {
                          await printer.printLabel({
                            ...request,
                            paper,
                            density: calibration.density,
                            paperType: calibration.paperType,
                            ignoreNoChip: calibration.ignoreNoChip,
                            mirror: true,
                            offsetXmm: calibration.offsetXmm,
                            offsetYmm: calibration.offsetYmm,
                          });
                          if (active.current) setMessage('打印完成');
                        })
                      }
                    >
                      打印一张（{paper}）
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className={buttonClass + ' w-full'}
                      disabled={busy}
                      onClick={() => void handleScan()}
                    >
                      搜索附近蓝牙设备
                    </button>
                    {!!devices.length && (
                      <ul className="max-h-52 space-y-2 overflow-y-auto">
                        {devices.map(device => (
                          <li key={device.id}>
                            <button
                              type="button"
                              className={buttonClass + ' w-full text-left'}
                              disabled={busy}
                              onClick={() => void handleConnect(device)}
                            >
                              <span className="block break-words">
                                {device.name || '未命名设备'}
                              </span>
                              <span className="text-xs text-neutral-500">
                                {device.likelyPrinter ? '疑似硕方 · ' : ''}
                                {device.rssi} dBm · {device.id.slice(-6)}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="text-xs text-neutral-500">
                      开机后保持硕方官方 App 退出，扫描列表按疑似硕方优先排序。
                    </p>
                  </>
                )}
                {busy && (
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={() => void printer.disconnect().catch(() => {})}
                  >
                    取消
                  </button>
                )}
              </div>

              {message && (
                <p role="status" className="text-sm whitespace-pre-line">
                  {message}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </ResponsiveModal>
  );
}
