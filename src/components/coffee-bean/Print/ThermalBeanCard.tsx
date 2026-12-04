'use client';

import { Capacitor, registerPlugin } from '@capacitor/core';
import Image from 'next/image';
import { useEffect, useMemo, useRef, useState } from 'react';
import ResponsiveModal from '@/components/common/ui/ResponsiveModal';
import {
  getComponentFieldValue,
  getComponentOriginDisplay,
} from '@/lib/coffee-beans/beanFields';
import { modalHistory } from '@/lib/hooks/useModalHistory';
import type { CoffeeBean } from '@/types/app';

const templates = ['纸感豆卡', '深色档案', '热敏豆签'] as const;
const papers = ['40×30mm', '50×70mm', '40×60mm'] as const;
const sizes = {
  '3:4': [360, 480],
  '1:1': [380, 380],
  '9:16': [360, 640],
  '40×30mm': [280, 210],
  '50×70mm': [260, 364],
  '40×60mm': [240, 360],
} as const;
type Template = (typeof templates)[number];
type Paper = (typeof papers)[number];
type Size = keyof typeof sizes;

function cardFields(bean: CoffeeBean) {
  const isGreenBean = bean.beanState === 'green';
  const parts = bean.blendComponents ?? [];
  const component = parts[0];
  const region = getComponentFieldValue(component, 'region');
  const country = getComponentFieldValue(component, 'country');
  const date = (isGreenBean ? bean.purchaseDate : bean.roastDate) ?? '';
  const batch = getComponentFieldValue(component, 'batch');
  return {
    isGreenBean,
    isBlend: parts.length > 1 || (bean.sourceGreenBeanIds?.length ?? 0) > 1,
    blendSummary: parts
      .map(part =>
        [
          getComponentOriginDisplay(part),
          part.percentage ? part.percentage + '%' : '',
        ]
          .filter(Boolean)
          .join(' ')
      )
      .filter(Boolean)
      .join(' · '),
    name: bean.name.trim(),
    country:
      country || (!region ? getComponentFieldValue(component, 'origin') : ''),
    region,
    farm: getComponentFieldValue(component, 'estate'),
    altitude: getComponentFieldValue(component, 'altitude'),
    variety: getComponentFieldValue(component, 'variety'),
    process: getComponentFieldValue(component, 'process'),
    roast: isGreenBean ? '生豆' : (bean.roastLevel?.trim() ?? ''),
    dateText: date.replaceAll('-', '.'),
    batchCode:
      batch ||
      (date
        ? (isGreenBean ? 'G' : 'R') + date.replaceAll('-', '').slice(2)
        : ''),
    weightText: bean.capacity?.trim() ? bean.capacity.trim() + 'g' : '',
    story: bean.notes?.trim() ?? '',
    roasterSignature: bean.roaster?.trim() ?? '',
    flavors: (bean.flavor ?? [])
      .map(flavor => flavor.trim())
      .filter(Boolean)
      .slice(0, 8),
  };
}

interface PrinterDevice {
  id: string;
  name: string;
  rssi: number;
  likelyPrinter: boolean;
}

interface CardRequest {
  fields: ReturnType<typeof cardFields>;
  template: Template;
  size: Size;
}

const printer = registerPlugin<{
  renderCard(request: CardRequest): Promise<{ image: string }>;
  scan(): Promise<{ devices: PrinterDevice[] }>;
  connect(options: { id: string }): Promise<void>;
  printLabel(
    request: CardRequest & { paper: Paper; ignoreNoChip: boolean }
  ): Promise<void>;
  disconnect(): Promise<void>;
}>('ThermalPrinter');

const buttonClass =
  'rounded-lg border border-neutral-300 px-4 py-2 text-sm disabled:opacity-50 dark:border-neutral-700';

export default function ThermalBeanCard({
  bean,
  onClose,
}: {
  bean: CoffeeBean;
  onClose: () => void;
}) {
  const active = useRef(false);
  const pending = useRef(false);
  const ios = Capacitor.getPlatform() === 'ios';
  const native = ios && Capacitor.isPluginAvailable('ThermalPrinter');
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
  const paper = papers.find(option => option === size) ?? '40×30mm';
  const [devices, setDevices] = useState<PrinterDevice[]>([]);
  const [connected, setConnected] = useState<PrinterDevice>();
  const [ignoreNoChip, setIgnoreNoChip] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (native) void printer.disconnect().catch(() => {});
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

  async function run(status: string, action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage(status);
    try {
      await action();
    } catch (error) {
      if (active.current) {
        setConnected(undefined);
        setDevices([]);
        setMessage(error instanceof Error ? error.message : String(error));
      }
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }

  return (
    <ResponsiveModal isOpen onClose={onClose} drawerHeight="85vh">
      <section className="mx-auto flex max-w-md flex-col gap-4 p-5">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-medium">豆卡预览与热敏打印</h2>
            <p className="text-xs text-neutral-500">203 DPI · 硕方 T50 Pro</p>
          </div>
          <button
            type="button"
            className={buttonClass}
            onClick={() => modalHistory.back()}
          >
            关闭
          </button>
        </header>

        {native ? (
          <>
            <div className="flex flex-wrap gap-3">
              <label className="flex flex-col gap-1 text-sm">
                模板
                <select
                  className={buttonClass}
                  value={template}
                  disabled={busy}
                  onChange={event =>
                    setTemplate(event.target.value as Template)
                  }
                >
                  {templates.map(option => (
                    <option key={option}>{option}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                尺寸
                <select
                  className={buttonClass}
                  value={size}
                  disabled={busy}
                  onChange={event => setSize(event.target.value as Size)}
                >
                  {Object.keys(sizes).map(option => (
                    <option key={option}>{option}</option>
                  ))}
                </select>
              </label>
            </div>

            {currentPreview?.image ? (
              <Image
                unoptimized
                src={'data:image/png;base64,' + currentPreview.image}
                alt={bean.name + ' · ' + template}
                width={sizes[size][0]}
                height={sizes[size][1]}
                className="mx-auto h-auto max-h-[48vh] w-auto max-w-full rounded-lg border border-neutral-300 object-contain"
              />
            ) : (
              <p role="status" className="text-sm">
                {currentPreview?.error ?? '正在绘制豆卡…'}
              </p>
            )}
            {paper !== size && (
              <p className="text-xs text-neutral-500">
                当前是电子卡比例，打印时将按比例适配到 40×30 mm 标签。
              </p>
            )}
            {paper === '50×70mm' && (
              <p className="text-xs text-neutral-500">
                50 mm 标签采用打印头居中的 48 mm 有效宽度。
              </p>
            )}

            {connected ? (
              <>
                <p className="text-sm">
                  已连接 {connected.name || '未命名 BLE 设备'}
                </p>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={ignoreNoChip}
                    disabled={busy}
                    onChange={event => setIgnoreNoChip(event.target.checked)}
                  />
                  使用无芯片间隙标签纸
                </label>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={busy || !currentPreview?.image}
                  onClick={() =>
                    void run('正在打印…', async () => {
                      await printer.printLabel({
                        ...request,
                        paper,
                        ignoreNoChip,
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
                  className={buttonClass}
                  disabled={busy}
                  onClick={() =>
                    void run(
                      '正在等待 iOS 蓝牙授权并搜索附近 BLE 设备…',
                      async () => {
                        setDevices([]);
                        const { devices } = await printer.scan();
                        if (!active.current) return;
                        setDevices(devices);
                        const likely = devices.filter(
                          device => device.likelyPrinter
                        ).length;
                        setMessage(
                          devices.length
                            ? '扫到 ' +
                                devices.length +
                                ' 台 BLE 设备，其中 ' +
                                likely +
                                ' 台名称疑似硕方。请按实际广播名选择。'
                            : '蓝牙已开启，但 8 秒内没有收到附近 BLE 广播。请让打印机保持开机并靠近 iPhone 后重试。'
                        );
                      }
                    )
                  }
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
                          onClick={() =>
                            void run(
                              '正在连接并核验硕方打印服务…',
                              async () => {
                                await printer.connect({ id: device.id });
                                if (!active.current) return;
                                setConnected(device);
                                setMessage('');
                              }
                            )
                          }
                        >
                          <span className="block break-words">
                            {device.name || '未命名 BLE 设备'}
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
          </>
        ) : (
          <p role="status" className="text-sm text-neutral-500">
            {ios
              ? '豆卡蓝牙插件未注册，请重新安装当前构建。'
              : '原版豆卡模板与蓝牙打印可在打包的 Brew Guide iOS 应用中使用。'}
          </p>
        )}
        {message && (
          <p role="status" className="text-sm whitespace-pre-line">
            {message}
          </p>
        )}
      </section>
    </ResponsiveModal>
  );
}
