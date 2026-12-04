import { describe, expect, it } from 'vitest';
import { beanCardFields } from './thermalCardFields';
import type { CoffeeBean } from '@/types/app';

const baseBean: CoffeeBean = {
  id: 'b1',
  timestamp: 0,
  name: '野草莓',
};

describe('beanCardFields', () => {
  it('去除已有 g 单位避免重复', () => {
    expect(beanCardFields({ ...baseBean, capacity: '250g' }).weightText).toBe(
      '250g'
    );
    expect(beanCardFields({ ...baseBean, capacity: '250' }).weightText).toBe(
      '250g'
    );
    expect(beanCardFields({ ...baseBean, capacity: ' 120G ' }).weightText).toBe(
      '120G'
    );
  });

  it('风味截断到原版卡面上限 5 个', () => {
    const bean = {
      ...baseBean,
      flavor: ['茉莉', '桃', '柑橘', '蜂蜜', '红茶', '可可'],
    };
    expect(beanCardFields(bean).flavors).toEqual([
      '茉莉',
      '桃',
      '柑橘',
      '蜂蜜',
      '红茶',
    ]);
  });

  it('熟豆缺省批次用烘焙日期生成 R 前缀批号', () => {
    const fields = beanCardFields({ ...baseBean, roastDate: '2026-03-05' });
    expect(fields.batchCode).toBe('R260305');
    expect(fields.dateText).toBe('2026.03.05');
  });

  it('生豆使用购买日期与 G 前缀批号', () => {
    const fields = beanCardFields({
      ...baseBean,
      beanState: 'green',
      purchaseDate: '2026-01-12',
    });
    expect(fields.isGreenBean).toBe(true);
    expect(fields.roast).toBe('生豆');
    expect(fields.batchCode).toBe('G260112');
  });

  it('拼配成分摘要带配比', () => {
    const fields = beanCardFields({
      ...baseBean,
      blendComponents: [
        { country: '埃塞俄比亚', region: '耶加雪菲', percentage: 60 },
        { country: '哥伦比亚', percentage: 40 },
      ],
    });
    expect(fields.isBlend).toBe(true);
    expect(fields.blendSummary).toContain('60%');
    expect(fields.blendSummary).toContain('40%');
  });

  it('烘焙商缺省时回退品牌', () => {
    expect(
      beanCardFields({ ...baseBean, brand: '某品牌' }).roasterSignature
    ).toBe('某品牌');
    expect(
      beanCardFields({ ...baseBean, roaster: '烘焙工坊', brand: '某品牌' })
        .roasterSignature
    ).toBe('烘焙工坊');
  });
});
