'use client';

import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import ResponsiveModal from '@/components/common/ui/ResponsiveModal';
import { modalHistory } from '@/lib/hooks/useModalHistory';
import {
  getComponentFieldValue,
  getComponentOriginDisplay,
} from '@/lib/coffee-beans/beanFields';
import type { CoffeeBean } from '@/types/app';

interface PrinterDevice {
  id: string;
  name: string;
}

const printer = registerPlugin<{
  scan(): Promise<{ devices: PrinterDevice[] }>;
  connect(options: { id: string }): Promise<void>;
  printLabel(options: { bitmap: string; ignoreNoChip: boolean }): Promise<void>;
  disconnect(): Promise<void>;
}>('ThermalPrinter');

const width = 320;
const height = 240;
const inset = 16;
const textWidth = width - inset * 2;

function cardFields(bean: CoffeeBean) {
  const green = bean.beanState === 'green';
  const components = bean.blendComponents ?? [];
  const blend =
    components.length > 1 || (bean.sourceGreenBeanIds?.length ?? 0) > 1;
  const batch =
    !green &&
    Boolean(bean.sourceGreenBeanId || bean.sourceGreenBeanIds?.length);
  const origin = blend
    ? components
        .map(component =>
          [
            getComponentFieldValue(component, 'country') ||
              getComponentOriginDisplay(component),
            component.percentage ? component.percentage + '%' : '',
          ]
            .filter(Boolean)
            .join(' ')
        )
        .filter(Boolean)
        .join(' / ')
    : [
        getComponentOriginDisplay(components[0]),
        getComponentFieldValue(components[0], 'process'),
      ]
        .filter(Boolean)
        .join(' · ');
  return {
    kind: [green ? '生豆' : '熟豆', blend && '拼配', batch && '炉次']
      .filter(Boolean)
      .join(' / '),
    name: bean.name.trim() || '未命名咖啡豆',
    details: [
      bean.roaster?.trim(),
      !green &&
        [bean.roastDate?.trim(), bean.roastLevel?.trim()]
          .filter(Boolean)
          .join(' · '),
      origin,
      (bean.flavor ?? [])
        .map(value => value.trim())
        .filter(Boolean)
        .slice(0, 4)
        .join(' · '),
    ].filter((value): value is string => Boolean(value)),
  };
}

function fitText(
  context: CanvasRenderingContext2D,
  text: string,
  maxLines: number
) {
  const lines: string[] = [];
  let line = '';
  for (const character of text.trim().replace(/\s+/g, ' ')) {
    if (context.measureText(line + character).width <= textWidth) {
      line += character;
    } else if (lines.length + 1 === maxLines) {
      while (line && context.measureText(line + '…').width > textWidth) {
        line = Array.from(line).slice(0, -1).join('');
      }
      return [...lines, line.trimEnd() + '…'];
    } else {
      lines.push(line.trimEnd());
      line = character.trimStart();
    }
  }
  return [...lines, line];
}

function drawCard(canvas: HTMLCanvasElement, bean: CoffeeBean) {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('无法生成热敏豆卡');

  const fields = cardFields(bean);
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  context.fillStyle = 'black';
  context.textBaseline = 'top';
  context.font = '700 18px system-ui, sans-serif';
  context.fillText(fields.kind, inset, 14);

  context.font = '700 30px system-ui, sans-serif';
  const titleLines = fitText(context, fields.name, 2);
  titleLines.forEach((line, index) =>
    context.fillText(line, inset, 44 + index * 35)
  );

  const ruleY = 48 + titleLines.length * 35;
  context.fillRect(inset, ruleY, textWidth, 2);
  context.font = '600 19px system-ui, sans-serif';
  fields.details.forEach((text, index) => {
    context.fillText(
      fitText(context, text, 1)[0],
      inset,
      ruleY + 10 + index * 25
    );
  });

  const image = context.getImageData(0, 0, width, height);
  const bytes = new Uint8Array((width * height) / 8);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const offset = pixel * 4;
    const ink = image.data[offset] < 125;
    if (ink) bytes[pixel >> 3] |= 0x80 >> (pixel % 8);
    image.data.fill(ink ? 0 : 255, offset, offset + 3);
  }
  context.putImageData(image, 0, 0);
  return btoa(String.fromCharCode(...bytes));
}

const buttonClass =
  'rounded-lg border border-neutral-300 px-4 py-2 text-sm disabled:opacity-50 dark:border-neutral-700';

export default function ThermalBeanCard({
  bean,
  onClose,
}: {
  bean: CoffeeBean;
  onClose: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const active = useRef(false);
  const pending = useRef(false);
  const [bitmap, setBitmap] = useState('');
  const native =
    Capacitor.getPlatform() === 'ios' &&
    Capacitor.isPluginAvailable('ThermalPrinter');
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
    if (!canvas.current) return;
    try {
      setBitmap(drawCard(canvas.current, bean));
    } catch {
      setBitmap('');
      setMessage('无法生成热敏豆卡');
    }
  }, [bean]);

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
    <ResponsiveModal isOpen onClose={onClose} drawerHeight="auto">
      <section className="mx-auto flex max-w-md flex-col gap-4 p-5">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-medium">热敏豆卡</h2>
            <p className="text-xs text-neutral-500">
              40 × 30 mm · 203 DPI · 硕方 T50 Pro
            </p>
          </div>
          <button
            type="button"
            className={buttonClass}
            onClick={() => modalHistory.back()}
          >
            关闭
          </button>
        </header>

        <canvas
          ref={canvas}
          width={width}
          height={height}
          aria-label={bean.name + '的黑白热敏豆卡预览'}
          className="mx-auto h-auto w-full max-w-80 rounded border border-neutral-300 bg-white [image-rendering:pixelated]"
        />

        {native ? (
          <>
            {connected ? (
              <>
                <p className="text-sm">已连接 {connected.name}</p>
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
                  disabled={busy || !bitmap}
                  onClick={() =>
                    void run('正在打印…', async () => {
                      await printer.printLabel({ bitmap, ignoreNoChip });
                      if (active.current) setMessage('打印完成');
                    })
                  }
                >
                  打印一张
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={busy}
                  onClick={() =>
                    void run('正在搜索打印机…', async () => {
                      setDevices([]);
                      const result = await printer.scan();
                      if (!active.current) return;
                      setDevices(result.devices);
                      setMessage(
                        result.devices.length
                          ? '选择你的 T50 Pro'
                          : '未找到 T50 Pro，请确认打印机已开机'
                      );
                    })
                  }
                >
                  搜索打印机
                </button>
                {devices.map(device => (
                  <button
                    type="button"
                    key={device.id}
                    className={buttonClass}
                    disabled={busy}
                    onClick={() =>
                      void run('正在连接打印机…', async () => {
                        await printer.connect({ id: device.id });
                        if (!active.current) return;
                        setConnected(device);
                        setMessage('');
                      })
                    }
                  >
                    连接 {device.name}
                  </button>
                ))}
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
          <p className="text-sm text-neutral-500">
            蓝牙直打可在打包的 Brew Guide iOS 应用中使用。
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
