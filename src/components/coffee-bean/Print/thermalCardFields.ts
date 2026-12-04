import {
  getComponentFieldValue,
  getComponentOriginDisplay,
} from '@/lib/coffee-beans/beanFields';
import type { CoffeeBean } from '@/types/app';

/** 卡面字段投影，供 ThermalPrinter.renderCard / printLabel 使用。
 *  映射规则对照原豆卡 BrewGuideImport.swift：风味上限 5、评分 1–5 星走文案、
 *  批次缺省用日期前缀、生豆烘焙商转生豆商。 */
export interface BeanCardFields {
  isGreenBean: boolean;
  isBlend: boolean;
  blendSummary: string;
  name: string;
  country: string;
  region: string;
  farm: string;
  altitude: string;
  variety: string;
  process: string;
  roast: string;
  dateText: string;
  batchCode: string;
  weightText: string;
  story: string;
  roasterSignature: string;
  overallRating?: number;
  flavors: string[];
}

/** 原版卡面最多 5 个风味词（Flavor.maxOnCard）。 */
const MAX_FLAVORS_ON_CARD = 5;

export function beanCardFields(bean: CoffeeBean): BeanCardFields {
  const isGreenBean = bean.beanState === 'green';
  const parts = bean.blendComponents ?? [];
  const component = parts[0];
  const region = getComponentFieldValue(component, 'region');
  const country = getComponentFieldValue(component, 'country');
  const date = (isGreenBean ? bean.purchaseDate : bean.roastDate) ?? '';
  const batch = getComponentFieldValue(component, 'batch');
  const capacity = bean.capacity?.trim() ?? '';
  // capacity 可能已经带单位，避免拼出 "250gg"
  const weightText =
    capacity && !capacity.toLowerCase().endsWith('g')
      ? capacity + 'g'
      : capacity;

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
    dateText: date ? date.replaceAll('-', '.') : '',
    batchCode:
      batch ||
      (date
        ? (isGreenBean ? 'G' : 'R') + date.replaceAll('-', '').slice(2)
        : ''),
    weightText,
    story: bean.notes?.trim() ?? '',
    roasterSignature: (bean.roaster ?? bean.brand ?? '').trim(),
    overallRating: bean.overallRating,
    flavors: (bean.flavor ?? [])
      .map(flavor => flavor.trim())
      .filter(Boolean)
      .slice(0, MAX_FLAVORS_ON_CARD),
  };
}
