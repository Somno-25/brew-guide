import SwiftUI

// MARK: - 黑白热敏模板共用部件
//
// 以下四套模板（大字 / 规格表 / 日期牌 / 批号牌）与「热敏豆签」一样，是面向 203 DPI
// 热敏纸（8 dots/mm）的黑白版式，按 1-bit 设计：
// - 只用纯黑实线与纯黑文字，线不细于 1pt，正文不小于 9pt；
// - 不用黑底白字（细笔画会糊死），不用灰阶与半透明（打印按阈值二值化，灰会变成脏点）；
// - 每套都有 40×30 横版与竖版（40×60 / 50×70，电子卡比例沿用竖版）两种排布。

/// 纯黑实线。40×30 上 1pt 约 1.1 dots，热敏纸上不再画更细的线。
private func inkRule(_ height: CGFloat) -> some View {
    Rectangle().fill(Color.black).frame(height: height)
}

/// 黑色文字：模板里的文字都经这里，保证只用纯黑。
@available(iOS 16.0, *)
private struct InkText: View {
    let content: String
    var size: CGFloat
    var weight: Font.Weight = .semibold
    var mono = false
    var tracking: CGFloat = 0

    var body: some View {
        Text(content)
            .font(mono ? Font.system(size: size, weight: weight).monospacedDigit()
                       : Font.system(size: size, weight: weight))
            .tracking(tracking)
            .foregroundStyle(Color.black)
    }
}

/// 逐段排布文字与分隔符：一行放不下时整段换行，分隔符不留在行尾。
/// 先用第一档字号，行数超过上限时逐档缩小，最后一档不再限制行数。
@available(iOS 16.0, *)
struct InkFlowList: View {
    let items: [String]
    var separator: String
    var weight: Font.Weight
    var sizes: [CGFloat]
    var maxRows: Int
    var spacing: CGFloat
    var lineSpacing: CGFloat

    /// 每档的内容与分隔符交替：内容、分隔符、内容……
    private var tokens: [String] {
        items.enumerated().flatMap { index, item -> [String] in
            index == 0 ? [item] : [separator, item]
        }
    }

    var body: some View {
        FittedFlowList(tokensPerGroup: tokens.count, spacing: spacing,
                       lineSpacing: lineSpacing, maxRows: maxRows) {
            ForEach(sizes.indices, id: \.self) { group in
                ForEach(tokens.indices, id: \.self) { index in
                    Text(tokens[index])
                        .font(.system(size: sizes[group], weight: weight))
                        .foregroundStyle(Color.black)
                        .lineLimit(2)
                }
            }
        }
        .clipped()
    }
}

/// 底栏：左侧条码，右侧一行小字（批号、评分、净重等）。
@available(iOS 16.0, *)
private struct InkFooter: View {
    let spec: CardSpec
    var height: CGFloat
    /// 条数按可用宽度给，每根连间距约 3pt
    var bars: Int
    var text: [String] = []
    var textSize: CGFloat = 9.5

    /// 条码图案取自 barcodeWidths，不够时循环接上
    private var widths: [CGFloat] {
        let base = spec.barcodeWidths
        return (0..<bars).map { base[$0 % base.count] }
    }

    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            BarcodeStripView(widths: widths, color: .black, height: height)
            Spacer(minLength: 4)
            InkText(content: text.filter { !$0.isEmpty }.joined(separator: " · "),
                    size: textSize, weight: .bold, mono: true)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
    }
}

extension CardSpec {
    /// 评分小字，如「SCA 86.5」；没有杯测分时为空。
    var scoreText: String {
        score > 0 ? String(format: "SCA %.1f", score) : ""
    }
}

// MARK: - 大字（豆名优先）

/// 没有外框和顶栏，豆名放到最大；下面依次是烘焙商、烘焙度 / 日期 / 净重、
/// 产地参数、风味，底部条码。
@available(iOS 16.0, *)
struct BigTypeCardView: View {
    let spec: CardSpec

    private var isThermal: Bool { spec.style.size.isThermal }
    private var notes: [String] { spec.flavors.isEmpty ? ["待杯测记录"] : spec.flavors }
    private var metaItems: [String] {
        [spec.compactOrigin, spec.process, spec.variety, spec.altitude].filter { !$0.isEmpty }
    }
    private var factLine: String {
        [spec.roast, spec.dateText, spec.weightText].filter { !$0.isEmpty }
            .joined(separator: " · ")
    }
    private var footerText: [String] {
        [spec.batchCode, spec.score > 0 ? spec.scoreText : spec.weightText]
    }

    var body: some View {
        ZStack {
            Color.white
            if spec.style.size.isLandscapeThermal {
                landscape
            } else {
                vertical
            }
        }
    }

    /// 竖版：豆名占两行以内，上下两块各留一段弹性空白，内容在标签上分布均匀。
    private var vertical: some View {
        VStack(alignment: .leading, spacing: 0) {
            InkText(content: spec.displayTitle, size: isThermal ? 44 : 50, weight: .bold)
                .lineLimit(2)
                .minimumScaleFactor(0.5)
                .lineSpacing(4)
                .padding(.bottom, 3)
            InkText(content: spec.defaultHeaderTitle,
                    size: isThermal ? 11.5 : 12.5, weight: .bold, tracking: 1.6)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.bottom, 4)
            InkText(content: factLine, size: isThermal ? 13.5 : 15, weight: .bold, mono: true)
                .lineLimit(1)
                .minimumScaleFactor(0.65)
                .padding(.bottom, isThermal ? 8 : 11)
            inkRule(4)
            Spacer(minLength: 6)
            if !metaItems.isEmpty {
                InkFlowList(items: metaItems, separator: "·", weight: .medium,
                            sizes: isThermal ? [13, 12.5, 12] : [14.5, 14, 13.5], maxRows: 2,
                            spacing: 4, lineSpacing: 3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, isThermal ? 7 : 10)
            }
            InkFlowList(items: notes, separator: "/", weight: .semibold,
                        sizes: isThermal ? [22, 20.5, 19, 17.5] : [24, 22.5, 21, 19.5], maxRows: 1,
                        spacing: 5, lineSpacing: 4)
                .frame(maxWidth: .infinity, alignment: .leading)
            Spacer(minLength: 6)
            inkRule(4)
                .padding(.bottom, isThermal ? 8 : 11)
            InkFooter(spec: spec, height: isThermal ? 18 : 22, bars: 26, text: footerText,
                      textSize: isThermal ? 11 : 12)
        }
        .padding(isThermal ? 14 : 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var landscape: some View {
        VStack(alignment: .leading, spacing: 0) {
            InkText(content: spec.displayTitle, size: 34, weight: .bold)
                .lineLimit(1)
                .minimumScaleFactor(0.55)
                .padding(.bottom, 2)
            InkText(content: spec.defaultHeaderTitle, size: 9, weight: .bold, tracking: 1.1)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.bottom, 4)
            InkText(content: factLine, size: 10.5, weight: .bold, mono: true)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .padding(.bottom, 5)
            inkRule(2.5)
            Spacer(minLength: 4)
            if !metaItems.isEmpty {
                InkFlowList(items: metaItems, separator: "·", weight: .medium,
                            sizes: [10.5, 10, 9.5], maxRows: 1,
                            spacing: 3.5, lineSpacing: 2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, 4)
            }
            InkFlowList(items: notes, separator: "/", weight: .semibold,
                        sizes: [15.5, 14.5, 13.5], maxRows: 1,
                        spacing: 4, lineSpacing: 3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, 5)
            Spacer(minLength: 4)
            InkFooter(spec: spec, height: 10, bars: 44, text: footerText)
        }
        .padding(10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - 规格表（参数优先）

/// 左侧标签、右侧数值的分栏表格，产地 / 处理法 / 品种 / 海拔 / 烘焙逐行列出。
@available(iOS 16.0, *)
struct SpecSheetCardView: View {
    let spec: CardSpec

    private var isLandscape: Bool { spec.style.size.isLandscapeThermal }
    private var isThermal: Bool { spec.style.size.isThermal }
    private var notes: [String] { spec.flavors.isEmpty ? ["待记录"] : spec.flavors }
    private var factLine: String {
        [spec.roast, spec.dateText, spec.weightText].filter { !$0.isEmpty }
            .joined(separator: " · ")
    }

    /// 表格行，空值跳过；横版高度有限，只保留最关键的四项。
    private var rows: [(label: String, value: String)] {
        var list: [(label: String, value: String)] = []
        func append(_ label: String, _ value: String) {
            if !value.isEmpty { list.append((label: label, value: value)) }
        }
        append("产地", spec.compactOrigin)
        if !isLandscape { append("庄园", spec.farm) }
        append("处理法", spec.process)
        append("品种", spec.variety)
        append("海拔", spec.altitude)
        if spec.isGreenBean {
            append("含水率", spec.moisture)
            if !isLandscape { append("密度", spec.density) }
        } else if !isLandscape {
            append("烘焙", spec.roastFull)
        }
        return isLandscape ? Array(list.prefix(4)) : list
    }

    var body: some View {
        ZStack {
            Color.white
            if isLandscape {
                landscape
            } else {
                vertical
            }
        }
    }

    /// 分栏表格：竖线分开标签与数值，行间细线，外圈描边。
    private func table(rowHeight: CGFloat, labelWidth: CGFloat,
                       labelSize: CGFloat, valueSize: CGFloat) -> some View {
        let list = rows
        return VStack(spacing: 0) {
            ForEach(Array(list.enumerated()), id: \.offset) { index, row in
                HStack(spacing: 0) {
                    InkText(content: row.label, size: labelSize, weight: .semibold)
                        .lineLimit(1)
                        .frame(width: labelWidth, alignment: .leading)
                        .padding(.leading, 6)
                    Rectangle().fill(Color.black).frame(width: 1)
                    InkText(content: row.value, size: valueSize, weight: .semibold)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .padding(.horizontal, 7)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(height: rowHeight)
                if index < list.count - 1 {
                    Rectangle().fill(Color.black).frame(height: 1)
                }
            }
        }
        .overlay(Rectangle().strokeBorder(Color.black, lineWidth: 1.25))
    }

    private var vertical: some View {
        VStack(alignment: .leading, spacing: 0) {
            InkText(content: spec.defaultHeaderTitle,
                    size: isThermal ? 9.5 : 10.5, weight: .bold, tracking: 1.2)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.bottom, 3)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                InkText(content: spec.displayTitle, size: isThermal ? 22 : 25, weight: .bold)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                Spacer(minLength: 4)
                InkText(content: factLine, size: isThermal ? 10.5 : 11.5, weight: .bold, mono: true)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .layoutPriority(1)
            }
            .padding(.bottom, isThermal ? 8 : 11)
            if !rows.isEmpty {
                table(rowHeight: isThermal ? 30 : 34, labelWidth: isThermal ? 52 : 56,
                      labelSize: isThermal ? 10.5 : 11.5, valueSize: isThermal ? 13 : 14)
            }
            Spacer(minLength: 6)
            InkFlowList(items: notes, separator: "/", weight: .bold,
                        sizes: isThermal ? [17, 16, 15] : [19, 18, 17], maxRows: 2,
                        spacing: 5, lineSpacing: 3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, isThermal ? 8 : 11)
            InkFooter(spec: spec, height: isThermal ? 16 : 20, bars: 26,
                      text: [spec.batchCode, spec.score > 0 ? spec.scoreText : spec.weightText],
                      textSize: isThermal ? 11 : 12)
        }
        .padding(isThermal ? 12 : 22)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var landscape: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                InkText(content: spec.displayTitle, size: 17, weight: .bold)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                Spacer(minLength: 4)
                InkText(content: spec.defaultHeaderTitle, size: 8, weight: .bold, tracking: 0.8)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .layoutPriority(1)
            }
            .padding(.bottom, 2)
            InkText(content: factLine, size: 9, weight: .bold, mono: true)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .padding(.bottom, 5)
            if !rows.isEmpty {
                table(rowHeight: 24, labelWidth: 38, labelSize: 8.5, valueSize: 10.5)
                    .padding(.bottom, 5)
            }
            InkFlowList(items: notes, separator: "/", weight: .bold,
                        sizes: [13.5, 12.5, 11.5], maxRows: 1,
                        spacing: 4, lineSpacing: 3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, 5)
            Spacer(minLength: 0)
            InkFooter(spec: spec, height: 9, bars: 40,
                      text: [spec.batchCode, spec.score > 0 ? spec.scoreText : spec.weightText])
        }
        .padding(9)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - 日期牌（新鲜度优先）

/// 烘焙日期放大做主视觉，豆名、产地、风味在下面；横版把日期放进左侧的方框。
@available(iOS 16.0, *)
struct DateCardView: View {
    let spec: CardSpec

    private var isThermal: Bool { spec.style.size.isThermal }
    private var notes: [String] { spec.flavors.isEmpty ? ["待杯测记录"] : spec.flavors }
    private var metaItems: [String] {
        [spec.compactOrigin, spec.process, spec.variety, spec.altitude].filter { !$0.isEmpty }
    }

    /// dateText 形如 2026.12.01；拆不出年月日时按原样放大。
    private var dateParts: (month: String, day: String, year: String)? {
        let parts = spec.dateText.split(whereSeparator: { $0 == "." || $0 == "-" })
        guard parts.count == 3 else { return nil }
        return (month: String(parts[1]), day: String(parts[2]), year: String(parts[0]))
    }

    private var hasDate: Bool { !spec.dateText.isEmpty }

    /// 主视觉：有日期时是「月.日」，没有日期时退回批号。
    private var hero: String {
        if let parts = dateParts { return "\(parts.month).\(parts.day)" }
        return hasDate ? spec.dateText : spec.batchCode
    }

    private var kicker: String {
        if !hasDate { return "BATCH" }
        return spec.isGreenBean ? "GREEN BEAN" : "ROASTED"
    }

    private var yearLine: String {
        [dateParts?.year ?? "", spec.roast].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private var signatureLine: String {
        [spec.isGreenBean ? spec.importer : spec.roasterSignature, spec.weightText]
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
    }

    var body: some View {
        ZStack {
            Color.white
            if spec.style.size.isLandscapeThermal {
                landscape
            } else {
                vertical
            }
        }
    }

    private var vertical: some View {
        VStack(alignment: .leading, spacing: 0) {
            InkText(content: kicker, size: isThermal ? 10 : 11, weight: .bold, tracking: 2.2)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.bottom, 1)
            InkText(content: hero, size: isThermal ? 56 : 62, weight: .bold, mono: true)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .padding(.bottom, 2)
            if hasDate {
                InkText(content: yearLine, size: isThermal ? 13 : 14.5, weight: .bold, mono: true)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .padding(.bottom, isThermal ? 8 : 11)
            }
            inkRule(4)
                .padding(.bottom, isThermal ? 11 : 15)
            InkText(content: spec.displayTitle, size: isThermal ? 26 : 30, weight: .bold)
                .lineLimit(2)
                .minimumScaleFactor(0.6)
                .lineSpacing(2)
                .padding(.bottom, isThermal ? 6 : 9)
            if !metaItems.isEmpty {
                InkFlowList(items: metaItems, separator: "·", weight: .medium,
                            sizes: isThermal ? [13, 12.5, 12] : [14.5, 14, 13.5], maxRows: 2,
                            spacing: 4, lineSpacing: 3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, isThermal ? 7 : 10)
            }
            InkFlowList(items: notes, separator: "/", weight: .semibold,
                        sizes: isThermal ? [20, 18.5, 17, 15.5] : [22, 20.5, 19, 17.5], maxRows: 1,
                        spacing: 5, lineSpacing: 4)
                .frame(maxWidth: .infinity, alignment: .leading)
            Spacer(minLength: 6)
            inkRule(1)
                .padding(.bottom, isThermal ? 6 : 9)
            if !signatureLine.isEmpty {
                InkText(content: signatureLine,
                        size: isThermal ? 11 : 12, weight: .bold, tracking: 0.6)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .padding(.bottom, isThermal ? 6 : 9)
            }
            InkFooter(spec: spec, height: isThermal ? 16 : 20, bars: 26,
                      text: hasDate ? [spec.batchCode] : [], textSize: isThermal ? 11 : 12)
        }
        .padding(isThermal ? 14 : 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var landscape: some View {
        HStack(alignment: .center, spacing: 10) {
            // 左侧日期块：描边方框，上下撑满
            VStack(spacing: 2) {
                InkText(content: kicker, size: 7.5, weight: .bold, tracking: 1.2)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                InkText(content: hero, size: 27, weight: .bold, mono: true)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                if hasDate {
                    InkText(content: dateParts?.year ?? "",
                            size: 10, weight: .bold, mono: true, tracking: 1.5)
                        .lineLimit(1)
                }
            }
            .frame(width: 92)
            .frame(maxHeight: .infinity)
            .overlay(Rectangle().strokeBorder(Color.black, lineWidth: 1.5))

            VStack(alignment: .leading, spacing: 0) {
                InkText(content: spec.displayTitle, size: 22, weight: .bold)
                    .lineLimit(1)
                    .minimumScaleFactor(0.55)
                    .padding(.bottom, 4)
                InkFlowList(items: metaItems, separator: "·", weight: .medium,
                            sizes: [10, 9.5, 9], maxRows: 2,
                            spacing: 3, lineSpacing: 2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, 4)
                InkFlowList(items: notes, separator: "/", weight: .semibold,
                            sizes: [14, 13, 12], maxRows: 2,
                            spacing: 3.5, lineSpacing: 3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Spacer(minLength: 4)
                InkFooter(spec: spec, height: 8, bars: 14,
                          text: hasDate ? [spec.batchCode] : [])
            }
            .frame(maxHeight: .infinity)
        }
        .padding(9)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - 批号牌（杯测样品）

/// 批号和评分（或净重）放大做第一行，豆名、烘焙商、产地、风味依次往下。
@available(iOS 16.0, *)
struct BatchTagCardView: View {
    let spec: CardSpec

    private var isThermal: Bool { spec.style.size.isThermal }
    private var notes: [String] { spec.flavors.isEmpty ? ["待杯测记录"] : spec.flavors }
    private var metaItems: [String] {
        [spec.compactOrigin, spec.process, spec.variety, spec.altitude].filter { !$0.isEmpty }
    }

    private var code: String {
        [spec.batchCode, spec.dateText, spec.displayTitle].first { !$0.isEmpty } ?? ""
    }

    /// 右侧描边小章：有杯测分显示 SCA，否则显示净重。
    private var badge: (top: String, value: String)? {
        if spec.score > 0 { return (top: "SCA", value: String(format: "%.1f", spec.score)) }
        if !spec.weightText.isEmpty { return (top: "净重", value: spec.weightText) }
        return nil
    }

    private var titleLine: String {
        [spec.displayTitle, spec.roast].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// 副标题只放烘焙商：日期与净重放在底栏，避免同一张标签上重复出现。
    private var subLine: String {
        spec.defaultHeaderTitle
    }

    /// 底栏小字：日期，以及没有被小章占用的净重。
    private var footerText: [String] {
        [spec.dateText, spec.score > 0 ? spec.weightText : ""]
    }

    var body: some View {
        ZStack {
            Color.white
            if spec.style.size.isLandscapeThermal {
                landscape
            } else {
                vertical
            }
        }
    }

    private func badgeView(valueSize: CGFloat) -> some View {
        VStack(spacing: 1) {
            InkText(content: badge?.top ?? "", size: valueSize * 0.62, weight: .bold)
            InkText(content: badge?.value ?? "", size: valueSize, weight: .bold, mono: true)
        }
        .padding(.horizontal, 7)
        .padding(.vertical, 4)
        .overlay(
            RoundedRectangle(cornerRadius: 4, style: .continuous)
                .stroke(Color.black, lineWidth: 1.25)
        )
    }

    /// 竖版：批号与评分在上，产地与风味贴着底部，多出来的高度分给两段弹性空白。
    private var vertical: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 8) {
                InkText(content: code, size: isThermal ? 34 : 38, weight: .bold, mono: true)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                Spacer(minLength: 4)
                if badge != nil {
                    badgeView(valueSize: isThermal ? 15 : 16)
                }
            }
            .padding(.bottom, isThermal ? 8 : 11)
            inkRule(3.5)
                .padding(.bottom, isThermal ? 10 : 14)
            InkText(content: titleLine, size: isThermal ? 24 : 27, weight: .bold)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.bottom, 4)
            InkText(content: subLine, size: isThermal ? 11 : 12, weight: .bold, tracking: 0.5)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            Spacer(minLength: 6)
            if !metaItems.isEmpty {
                InkFlowList(items: metaItems, separator: "·", weight: .medium,
                            sizes: isThermal ? [13, 12.5, 12] : [14.5, 14, 13.5], maxRows: 2,
                            spacing: 4, lineSpacing: 3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, isThermal ? 7 : 10)
            }
            InkFlowList(items: notes, separator: "/", weight: .bold,
                        sizes: isThermal ? [20, 18.5, 17, 15.5] : [22, 20.5, 19, 17.5], maxRows: 1,
                        spacing: 5, lineSpacing: 4)
                .frame(maxWidth: .infinity, alignment: .leading)
            Spacer(minLength: 6)
            InkFooter(spec: spec, height: isThermal ? 18 : 22, bars: 28, text: footerText,
                      textSize: isThermal ? 11 : 12)
        }
        .padding(isThermal ? 14 : 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var landscape: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 8) {
                InkText(content: code, size: 24, weight: .bold, mono: true)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                Spacer(minLength: 4)
                if badge != nil {
                    badgeView(valueSize: 11)
                }
            }
            .padding(.bottom, 4)
            inkRule(2)
                .padding(.bottom, 5)
            InkText(content: titleLine, size: 16, weight: .bold)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.bottom, 3)
            InkText(content: subLine, size: 8.5, weight: .bold, tracking: 0.4)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .padding(.bottom, 4)
            if !metaItems.isEmpty {
                InkFlowList(items: metaItems, separator: "·", weight: .medium,
                            sizes: [10, 9.5, 9], maxRows: 1,
                            spacing: 3.5, lineSpacing: 2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, 3)
            }
            InkFlowList(items: notes, separator: "/", weight: .bold,
                        sizes: [14, 13, 12], maxRows: 1,
                        spacing: 4, lineSpacing: 3)
                .frame(maxWidth: .infinity, alignment: .leading)
            Spacer(minLength: 4)
            InkFooter(spec: spec, height: 9, bars: 44, text: footerText)
        }
        .padding(10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}
