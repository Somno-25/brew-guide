import SwiftUI

/// 自适应容器缩放的实时预览视图：内部永远按 `CardSize.canvasSize` 渲染，
/// 再整体按比例缩放，确保屏幕所见与导出 PNG/PDF 100% 像素一致。
@available(iOS 16.0, *)
struct ScaledCardView: View {
    let spec: CardSpec

    var body: some View {
        let base = spec.style.size.canvasSize
        GeometryReader { geo in
            let scale = min(geo.size.width / max(base.width, 1),
                            geo.size.height / max(base.height, 1))
            CardCanvasView(spec: spec)
                .scaleEffect(scale)
                .frame(width: base.width * scale, height: base.height * scale)
                .clipShape(RoundedRectangle(cornerRadius: spec.style.size.isThermal ? 12 : 6, style: .continuous))
                .shadow(color: .black.opacity(0.22), radius: 14, y: 6)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .aspectRatio(base.width / base.height, contentMode: .fit)
    }
}

/// 纯 SwiftUI 豆卡画布入口：预览、PNG 导出、PDF 导出全部复用这一个视图。
@available(iOS 16.0, *)
struct CardCanvasView: View {
    let spec: CardSpec

    var body: some View {
        let size = spec.style.size.canvasSize
        Group {
            switch spec.style.template {
            case .paper:
                PaperCardView(spec: spec)
            case .archive:
                ArchiveCardView(spec: spec)
            case .thermal:
                ThermalLabelView(spec: spec)
            }
        }
        .frame(width: size.width, height: size.height)
        .clipped()
        // 卡片底色由模板决定，不随手机深浅模式意外反色
        .environment(\.colorScheme, spec.style.template == .archive && !spec.style.inkOnPaper ? .dark : .light)
    }
}

// MARK: - 1. 纸感豆卡（精品馆克制纸卡风）

@available(iOS 16.0, *)
private struct PaperCardView: View {
    let spec: CardSpec

    private let bg      = Color(hex: 0xF7F3EB)
    private let ink     = Color(hex: 0x1C1917)
    private let ink2    = Color(hex: 0x5C554C)
    private let ink3    = Color(hex: 0x8A8176)
    private let line    = Color(hex: 0x1C1917).opacity(0.13)
    private let barBg   = Color(hex: 0x1C1917).opacity(0.09)

    private var isThermal: Bool { spec.style.size.isThermal }
    private var isSquare: Bool { spec.style.size == .square }
    private var isStory: Bool { spec.style.size == .story }
    private var pad: CGFloat { isThermal ? 16 : (isSquare ? 24 : 26) }

    var body: some View {
        ZStack {
            bg
            // 极细内框，增加实体豆卡质感
            Rectangle()
                .strokeBorder(line, lineWidth: 0.75)
                .padding(isThermal ? 7 : 11)

            VStack(alignment: .leading, spacing: 0) {
                headerRow
                hairline.padding(.vertical, isThermal ? 8 : 11)

                titleBlock
                hairline.padding(.vertical, isThermal ? 9 : 13)

                flavorBlock

                if !spec.story.isEmpty && !isThermal {
                    Text(spec.story)
                        .font(.system(size: isSquare ? 10 : 10.5, weight: .regular, design: .serif))
                        .foregroundStyle(ink2)
                        .lineSpacing(3.5)
                        .lineLimit(isStory ? 4 : 2)
                        .padding(.top, isSquare ? 10 : 14)
                }

                if spec.hasDims && !isThermal {
                    dimsBlock
                        .padding(.top, isSquare ? 10 : 16)
                }

                Spacer(minLength: isThermal ? 8 : 14)

                specFooter
            }
            .padding(pad)
        }
    }

    private var headerRow: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(spec.defaultHeaderTitle)
                .font(.system(size: isThermal ? 7.5 : 8.5, weight: .semibold))
                .tracking(1.6)
                .foregroundStyle(ink2)
                .lineLimit(1)
            Spacer(minLength: 6)
            HStack(spacing: 6) {
                Text(spec.roast)
                    .font(.system(size: isThermal ? 7.5 : 8.5, weight: .medium))
                    .foregroundStyle(ink)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1.5)
                    .overlay(RoundedRectangle(cornerRadius: 2).stroke(ink.opacity(0.32), lineWidth: 0.6))
                Text(spec.dateText)
                    .font(.system(size: isThermal ? 7.5 : 8.5, weight: .regular).monospacedDigit())
                    .foregroundStyle(ink3)
            }
        }
    }

    private var titleBlock: some View {
        VStack(alignment: .leading, spacing: isThermal ? 4 : 5) {
            Text(spec.displayTitle)
                .font(.system(size: isThermal ? 17.5 : (isSquare ? 21 : 23), weight: .semibold, design: .serif))
                .foregroundStyle(ink)
                .lineLimit(2)
                .minimumScaleFactor(0.65)
                .lineSpacing(2)

            if !spec.nameEn.isEmpty {
                Text(spec.nameEn.uppercased())
                    .font(.system(size: isThermal ? 7.5 : 9, weight: .medium))
                    .tracking(1.0)
                    .foregroundStyle(ink3)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }

            if spec.hasOrigin {
                Text(isThermal ? spec.compactOrigin : spec.originLine)
                    .font(.system(size: isThermal ? 9 : 10.5, weight: .regular))
                    .foregroundStyle(ink2)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                    .padding(.top, 1)
            }
        }
    }

    private var flavorBlock: some View {
        VStack(alignment: .leading, spacing: isThermal ? 5 : 7) {
            Text("TASTING NOTES")
                .font(.system(size: isThermal ? 7 : 7.5, weight: .semibold))
                .tracking(2.0)
                .foregroundStyle(ink3)

            let notes = spec.flavors.isEmpty ? ["待杯测记录"] : spec.flavors
            Text(notes.joined(separator: "  ·  "))
                .font(.system(size: isThermal ? 12 : (isSquare ? 14 : 15), weight: .medium, design: .serif))
                .foregroundStyle(ink)
                .lineSpacing(4)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var dimsBlock: some View {
        VStack(spacing: isSquare ? 4 : 5.5) {
            ForEach(0..<min(5, spec.dims.count), id: \.self) { i in
                let val = spec.dims[i]
                HStack(spacing: 8) {
                    Text(BeanDims.labels[i])
                        .font(.system(size: 8.5, weight: .regular))
                        .foregroundStyle(ink3)
                        .frame(width: 30, alignment: .leading)

                    GeometryReader { g in
                        ZStack(alignment: .leading) {
                            Capsule().fill(barBg)
                            Capsule()
                                .fill(ink.opacity(0.72))
                                .frame(width: g.size.width * CGFloat(min(1, max(0, val / 10.0))))
                        }
                    }
                    .frame(height: 2.5)

                    Text(String(format: "%.1f", val))
                        .font(.system(size: 8, weight: .medium).monospacedDigit())
                        .foregroundStyle(ink2)
                        .frame(width: 22, alignment: .trailing)
                }
            }
        }
    }

    private var specFooter: some View {
        VStack(spacing: 0) {
            hairline.padding(.bottom, isThermal ? 7 : 9)
            let rightBottomLabel: String = {
                if spec.isGreenBean {
                    if !spec.moisture.isEmpty || !spec.density.isEmpty { return "含水/密度" }
                    if !spec.importer.isEmpty { return "生豆商" }
                    return "余量"
                }
                return spec.score > 0 ? "SCA" : "净重"
            }()
            let rightBottomValue: String = {
                if spec.isGreenBean {
                    let phys = [spec.moisture, spec.density].filter { !$0.isEmpty }.joined(separator: " · ")
                    if !phys.isEmpty { return phys }
                    if !spec.importer.isEmpty { return spec.importer }
                    return spec.weightText.isEmpty ? "—" : spec.weightText
                }
                return spec.score > 0
                    ? String(format: "%.1f", spec.score)
                    : (spec.weightText.isEmpty ? "—" : spec.weightText)
            }()

            VStack(spacing: isThermal ? 6 : 8) {
                HStack(alignment: .top, spacing: 10) {
                    specCell("处理法", spec.process)
                    specCell("品种", spec.variety)
                }
                if !spec.style.size.isLandscapeThermal {
                    HStack(alignment: .top, spacing: 10) {
                        specCell("海拔", spec.altitude, mono: true)
                        specCell(rightBottomLabel, rightBottomValue, mono: !spec.isGreenBean || !spec.moisture.isEmpty)
                    }
                }
            }

            if spec.score > 0 && !spec.weightText.isEmpty && !isThermal {
                HStack {
                    Text("NET \(spec.weightText)")
                    Spacer()
                    Text(spec.batchCode)
                }
                .font(.system(size: 7.5, weight: .regular).monospacedDigit())
                .tracking(0.8)
                .foregroundStyle(ink3)
                .padding(.top, 8)
            }
        }
    }

    private func specCell(_ label: String, _ value: String, mono: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.system(size: isThermal ? 7 : 7.5, weight: .medium))
                .foregroundStyle(ink3)
            Text(value.isEmpty ? "—" : value)
                .font(mono
                      ? .system(size: isThermal ? 9.5 : 10.5, weight: .medium).monospacedDigit()
                      : .system(size: isThermal ? 9.5 : 10.5, weight: .medium))
                .foregroundStyle(ink)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var hairline: some View {
        Rectangle().fill(line).frame(height: 0.6)
    }
}

// MARK: - 2. 深色档案（炭黑金线精品档案风）

@available(iOS 16.0, *)
private struct ArchiveCardView: View {
    let spec: CardSpec

    // 电子卡：炭黑底 + 奶油白字 + 黄铜线
    private let darkBg    = Color(hex: 0x151312)
    private let darkCream = Color(hex: 0xEFE8DC)
    private let darkStone = Color(hex: 0x958C80)
    private let darkBrass = Color(hex: 0xC6A468)
    private let darkLine  = Color(hex: 0xEFE8DC).opacity(0.11)
    // 热敏纸输出：整块深色底会糊成一片，改用黑字白底，线条与强调色统一为黑
    private let paperBg   = Color.white
    private let paperInk  = Color.black
    private let paperMute = Color(hex: 0x5C554C)
    // 0.6pt 细线经抗锯齿后覆盖率约七成，线色需接近纯黑才能越过热敏阈值
    private let paperLine = Color.black.opacity(0.9)

    private var bg: Color { spec.style.inkOnPaper ? paperBg : darkBg }
    private var cream: Color { spec.style.inkOnPaper ? paperInk : darkCream }
    private var stone: Color { spec.style.inkOnPaper ? paperMute : darkStone }
    private var brass: Color { spec.style.inkOnPaper ? paperInk : darkBrass }
    private var line: Color { spec.style.inkOnPaper ? paperLine : darkLine }

    private var isThermal: Bool { spec.style.size.isThermal }
    private var isSquare: Bool { spec.style.size == .square }
    private var isStory: Bool { spec.style.size == .story }
    private var pad: CGFloat { isThermal ? 15 : (isSquare ? 22 : 24) }

    var body: some View {
        ZStack {
            bg
            Rectangle()
                .strokeBorder(brass.opacity(0.40), lineWidth: 0.75)
                .padding(isThermal ? 7 : 10)
            Rectangle()
                .strokeBorder(brass.opacity(0.16), lineWidth: 0.5)
                .padding(isThermal ? 10 : 13)

            VStack(alignment: .leading, spacing: 0) {
                topMeta
                Rectangle().fill(brass.opacity(0.28)).frame(height: 0.6)
                    .padding(.vertical, isThermal ? 7 : 10)

                titleSection
                Rectangle().fill(line).frame(height: 0.6)
                    .padding(.vertical, isThermal ? 8 : 11)

                archiveRows

                Spacer(minLength: isThermal ? 6 : 10)

                tastingCenter

                if spec.hasDims && !isThermal && !isSquare {
                    compactDims
                        .padding(.top, 12)
                }

                Spacer(minLength: isThermal ? 6 : 10)

                footerStamp
            }
            .padding(pad)
        }
    }

    private var topMeta: some View {
        HStack {
            Text(spec.defaultHeaderTitle)
                .font(.system(size: isThermal ? 7 : 8, weight: .semibold))
                .tracking(1.8)
                .foregroundStyle(brass)
                .lineLimit(1)
            Spacer(minLength: 6)
            Text("NO. \(spec.batchCode)")
                .font(.system(size: isThermal ? 7 : 8, weight: .medium).monospacedDigit())
                .tracking(0.8)
                .foregroundStyle(stone)
                .lineLimit(1)
        }
    }

    private var titleSection: some View {
        VStack(alignment: .leading, spacing: 3.5) {
            Text(spec.displayTitle)
                .font(.system(size: isThermal ? 17 : (isSquare ? 20 : 22), weight: .semibold, design: .serif))
                .foregroundStyle(cream)
                .lineLimit(2)
                .minimumScaleFactor(0.65)
            if !spec.nameEn.isEmpty {
                Text(spec.nameEn.uppercased())
                    .font(.system(size: isThermal ? 7 : 8.5, weight: .medium))
                    .tracking(1.1)
                    .foregroundStyle(stone)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
        }
    }

    private var archiveRows: some View {
        let items: [(String, String)] = [
            ("ORIGIN", isThermal ? spec.compactOrigin : spec.originLine),
            ("PROCESS", spec.process),
            ("VARIETY", spec.variety),
            ("ALTITUDE", spec.altitude),
        ].filter { !$0.1.isEmpty }

        let displayItems = items.isEmpty ? [("ROAST", spec.roastFull)] : items

        return VStack(spacing: 0) {
            ForEach(Array(displayItems.enumerated()), id: \.offset) { idx, pair in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(pair.0)
                        .font(.system(size: isThermal ? 6.8 : 7.5, weight: .semibold))
                        .tracking(1.4)
                        .foregroundStyle(brass.opacity(0.85))
                        .frame(width: isThermal ? 48 : 58, alignment: .leading)
                    Text(pair.1)
                        .font(.system(size: isThermal ? 9 : 10, weight: .regular))
                        .foregroundStyle(cream.opacity(0.92))
                        .lineLimit(1)
                        .minimumScaleFactor(0.72)
                    Spacer(minLength: 0)
                }
                .padding(.vertical, isThermal ? 4.5 : 5.5)
                if idx < displayItems.count - 1 {
                    Rectangle().fill(line).frame(height: 0.5)
                }
            }
        }
    }

    private var tastingCenter: some View {
        VStack(spacing: isThermal ? 4 : 6) {
            Rectangle().fill(line).frame(height: 0.6)
            VStack(spacing: isThermal ? 4 : 5) {
                Text("TASTING NOTES")
                    .font(.system(size: isThermal ? 6.8 : 7.5, weight: .semibold))
                    .tracking(2.2)
                    .foregroundStyle(brass)
                let notes = spec.flavors.isEmpty ? ["待杯测"] : spec.flavors
                Text(notes.joined(separator: "  ·  "))
                    .font(.system(size: isThermal ? 11.5 : 13.5, weight: .medium, design: .serif))
                    .foregroundStyle(cream)
                    .multilineTextAlignment(.center)
                    .lineSpacing(3.5)
                    .fixedSize(horizontal: false, vertical: true)
                if !spec.story.isEmpty && !isThermal {
                    Text(spec.story)
                        .font(.system(size: 9.5, weight: .regular, design: .serif))
                        .foregroundStyle(stone)
                        .multilineTextAlignment(.center)
                        .lineLimit(isStory ? 3 : 2)
                        .padding(.top, 2)
                }
            }
            .padding(.vertical, isThermal ? 7 : 10)
            .frame(maxWidth: .infinity)
            Rectangle().fill(line).frame(height: 0.6)
        }
    }

    private var compactDims: some View {
        HStack(spacing: 8) {
            ForEach(0..<min(5, spec.dims.count), id: \.self) { i in
                VStack(spacing: 3) {
                    Text(String(format: "%.1f", spec.dims[i]))
                        .font(.system(size: 8.5, weight: .medium).monospacedDigit())
                        .foregroundStyle(cream)
                    GeometryReader { g in
                        ZStack(alignment: .leading) {
                            Rectangle().fill(line)
                            Rectangle()
                                .fill(brass.opacity(0.85))
                                .frame(width: g.size.width * CGFloat(min(1, max(0, spec.dims[i] / 10.0))))
                        }
                    }
                    .frame(height: 2)
                    Text(BeanDims.labels[i])
                        .font(.system(size: 7.5))
                        .foregroundStyle(stone)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity)
            }
        }
    }

    private var footerStamp: some View {
        HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 5) {
                BarcodeStripView(widths: spec.barcodeWidths,
                                 color: cream.opacity(0.62),
                                 height: isThermal ? 14 : 18)
                let meta = [spec.dateText, spec.weightText, spec.roast]
                    .filter { !$0.isEmpty }
                    .joined(separator: "  ·  ")
                Text(meta)
                    .font(.system(size: isThermal ? 7 : 8, weight: .regular).monospacedDigit())
                    .tracking(0.6)
                    .foregroundStyle(stone)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            sealBadge
        }
    }

    private var sealBadge: some View {
        let d: CGFloat = isThermal ? 34 : 42
        return ZStack {
            Circle().stroke(brass.opacity(0.75), lineWidth: 0.85)
            Circle().stroke(brass.opacity(0.32), lineWidth: 0.4).padding(3)
            if spec.score > 0 {
                VStack(spacing: 0) {
                    Text("SCA")
                        .font(.system(size: isThermal ? 6 : 6.5, weight: .semibold))
                        .tracking(1.0)
                        .foregroundStyle(stone)
                    Text(String(format: "%.1f", spec.score))
                        .font(.system(size: isThermal ? 9.5 : 11.5, weight: .semibold, design: .serif).monospacedDigit())
                        .foregroundStyle(cream)
                }
            } else {
                Text(spec.roast)
                    .font(.system(size: isThermal ? 8.5 : 10, weight: .medium, design: .serif))
                    .foregroundStyle(cream)
            }
        }
        .frame(width: d, height: d)
    }
}

// MARK: - 3. 黑白热敏豆签（纯黑白 1-bit 高对比，专为豆袋/豆罐贴纸与家用打印优化）

@available(iOS 16.0, *)
private struct ThermalLabelView: View {
    let spec: CardSpec

    private var isThermal: Bool { spec.style.size.isThermal }
    private var isLandscape: Bool { spec.style.size.isLandscapeThermal }
    private var isSquare: Bool { spec.style.size == .square }
    private var outerInset: CGFloat { isLandscape ? 4 : (isThermal ? 6 : 12) }
    private var innerPad: CGFloat { isLandscape ? 8 : (isThermal ? 9 : 14) }
    private var cornerRadius: CGFloat { isThermal ? 12 : 0 }

    var body: some View {
        if isLandscape {
            landscape40x30Body
        } else {
            standardVerticalBody
        }
    }

    /// 40×30mm 横版圆角小贴纸（320×240 dots @ 203 DPI）：
    /// 完整保留「黑顶栏 → 粗豆名 → 参数区 → 醒目风味 → 极简条码底条」原版结构，
    /// 结合实拍优化：顶栏加高留白防吃字、参数允许 2 行避免压缩截断、风味区放大并采用更清透的字重。
    private var landscape40x30Body: some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        return ZStack {
            Color.white

            VStack(spacing: 0) {
                // 顶栏文字用黑字白底，下方压一条不承载文字的实心黑条：203 DPI 热敏纸上
                // 黑底白字的细笔画会糊死（.firstTextBaseline 让纯英文签名与中文日期严格水平齐平）
                VStack(spacing: 0) {
                    adaptiveHeader(titleSize: 11.5, tracking: 0.6, metaSize: 11.5)
                        .padding(.horizontal, 9)
                        .padding(.top, 6)
                        .padding(.bottom, 4.5)
                    headerBar
                }

                // 粗豆名 + 右侧净重/评分小章
                HStack(alignment: .center, spacing: 6) {
                    Text(spec.displayTitle)
                        .font(.system(size: 20, weight: .bold))
                        .foregroundStyle(Color.black)
                        .lineLimit(1)
                        .minimumScaleFactor(0.75)
                    Spacer(minLength: 4)
                    if spec.score > 0 {
                        // 描边徽章：黑底白字的小字在热敏纸上会糊成一团
                        Text("SCA \(String(format: "%.1f", spec.score))")
                            .font(.system(size: 11, weight: .bold).monospacedDigit())
                            .foregroundStyle(Color.black)
                            .padding(.horizontal, 5.5)
                            .padding(.vertical, 1.5)
                            .overlay(
                                RoundedRectangle(cornerRadius: 3, style: .continuous)
                                    .stroke(Color.black, lineWidth: 1.1)
                            )
                    } else if !spec.weightText.isEmpty {
                        Text(spec.weightText)
                            .font(.system(size: 12, weight: .semibold).monospacedDigit())
                            .foregroundStyle(Color.black)
                            .padding(.horizontal, 5.5)
                            .padding(.vertical, 1.5)
                            .overlay(
                                RoundedRectangle(cornerRadius: 3, style: .continuous)
                                    .stroke(Color.black, lineWidth: 1.1)
                            )
                    }
                }
                .padding(.horizontal, 9)
                .padding(.top, 5)
                .padding(.bottom, 4.5)

                solidRule

                // 产地/处理/品种/海拔：逐段排布，一行放不下时整段换行，分隔符不会留在行尾
                let metaItems = [spec.compactOrigin, spec.process, spec.variety, spec.altitude]
                    .filter { !$0.isEmpty }
                Group {
                    if metaItems.isEmpty {
                        Text(spec.roastFull)
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(Color.black)
                    } else {
                        fittedFlowList(metaItems, separator: "·", weight: .medium,
                                       sizes: [11.5, 10.5, 9.5], maxRows: 2,
                                       spacing: 3.5, lineSpacing: 2)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 9)
                .padding(.vertical, 4.5)

                solidRule

                // 风味主区（放大字号 + .semibold 防笔画堵死，充分利用主区空间）
                let notes = spec.flavors.isEmpty ? ["待杯测记录"] : spec.flavors
                fittedFlowList(notes, separator: "/", weight: .semibold,
                               sizes: [16.5, 15, 13.5], maxRows: 2,
                               spacing: 4, lineSpacing: 3)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 5)

                solidRule

                // 底部极简条码 + 批号
                HStack(alignment: .center, spacing: 8) {
                    BarcodeStripView(widths: Array(spec.barcodeWidths.prefix(16)),
                                     color: .black,
                                     height: 11)
                    Spacer(minLength: 4)
                    let tail = [spec.batchCode, spec.lossRateText]
                        .filter { !$0.isEmpty }
                        .joined(separator: " · ")
                    Text(tail)
                        .font(.system(size: 10, weight: .semibold).monospacedDigit())
                        .foregroundStyle(Color.black)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                }
                .padding(.horizontal, 9)
                .padding(.vertical, 4)
            }
            .clipShape(shape)
            .overlay(shape.strokeBorder(Color.black, lineWidth: 1.4))
            .padding(outerInset)
        }
    }

    private var standardVerticalBody: some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        return ZStack {
            Color.white

            VStack(spacing: 0) {
                // 顶栏同上：黑字白底，实心黑条不承载文字
                VStack(spacing: 0) {
                    adaptiveHeader(titleSize: isThermal ? 11 : 10,
                                   tracking: 0.8,
                                   metaSize: isThermal ? 10.5 : 9.5)
                        .padding(.horizontal, innerPad)
                        .padding(.top, isThermal ? 7.5 : 8)
                        .padding(.bottom, isThermal ? 5 : 5.5)
                    headerBar
                }

                // 豆名主区
                VStack(alignment: .leading, spacing: 3) {
                    Text(spec.displayTitle)
                        .font(.system(size: isThermal ? 21 : 22, weight: .bold))
                        .foregroundStyle(Color.black)
                        .lineLimit(2)
                        .minimumScaleFactor(0.75)
                        .lineSpacing(2)

                    if !spec.nameEn.isEmpty {
                        Text(spec.nameEn.uppercased())
                            .font(.system(size: isThermal ? 9.5 : 9, weight: .semibold))
                            .tracking(0.5)
                            .foregroundStyle(Color.black)
                            .lineLimit(1)
                            .minimumScaleFactor(0.78)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, innerPad)
                .padding(.vertical, isThermal ? 8 : 11)

                solidRule

                // 紧凑 2x2 实线参数格（大号清晰字号，203 DPI 不糊）
                VStack(spacing: 0) {
                    HStack(spacing: 0) {
                        gridCell("产地", spec.compactOrigin)
                        Rectangle().fill(Color.black).frame(width: 1)
                        gridCell("处理法", spec.process)
                    }
                    solidRule
                    HStack(spacing: 0) {
                        gridCell("品种", spec.variety)
                        Rectangle().fill(Color.black).frame(width: 1)
                        gridCell(spec.isGreenBean ? "含水/海拔" : "海拔",
                                 spec.isGreenBean && !spec.moisture.isEmpty ? spec.moisture : spec.altitude,
                                 mono: true)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)

                solidRule

                // 风味描述区
                VStack(alignment: .leading, spacing: isThermal ? 5 : 7) {
                    Text("风味 NOTES")
                        .font(.system(size: isThermal ? 9.5 : 8.5, weight: .bold))
                        .tracking(0.8)
                        .foregroundStyle(Color.black)

                    let notes = spec.flavors.isEmpty ? ["待记录"] : spec.flavors
                    fittedFlowList(notes, separator: "/", weight: .bold,
                                   sizes: [14.5, 13.5, 12.5], maxRows: 3,
                                   spacing: 6, lineSpacing: 3.5)

                    if !spec.story.isEmpty && !isThermal && !isSquare {
                        Text(spec.story)
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(Color.black)
                            .lineLimit(3)
                            .padding(.top, 3)
                    }

                    if spec.hasDims && !isThermal && !isSquare {
                        thermalDims
                            .padding(.top, 6)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, innerPad)
                .padding(.vertical, isThermal ? 8 : 11)

                Spacer(minLength: 4)

                solidRule

                // 底部条码 + 批号 + 净重/评分章
                HStack(alignment: .center, spacing: 8) {
                    VStack(alignment: .leading, spacing: 3.5) {
                        BarcodeStripView(widths: spec.barcodeWidths,
                                         color: .black,
                                         height: isThermal ? 15 : 22)
                        let bottomLine = [spec.batchCode, spec.lossRateText]
                            .filter { !$0.isEmpty }
                            .joined(separator: " · ")
                        Text(bottomLine)
                            .font(.system(size: isThermal ? 9.5 : 8.5, weight: .bold).monospacedDigit())
                            .foregroundStyle(Color.black)
                            .lineLimit(1)
                            .minimumScaleFactor(0.82)
                    }

                    Spacer(minLength: 4)

                    if spec.score > 0 {
                        VStack(spacing: 1) {
                            Text("SCA")
                                .font(.system(size: isThermal ? 8 : 7.5, weight: .bold))
                                .foregroundStyle(Color.black)
                            Text(String(format: "%.1f", spec.score))
                                .font(.system(size: isThermal ? 12.5 : 13, weight: .bold).monospacedDigit())
                                .foregroundStyle(Color.black)
                        }
                        .padding(.horizontal, isThermal ? 8 : 9)
                        .padding(.vertical, isThermal ? 4 : 5)
                        .overlay(
                            RoundedRectangle(cornerRadius: isThermal ? 4 : 0, style: .continuous)
                                .stroke(Color.black, lineWidth: 1.25)
                        )
                    } else if !spec.weightText.isEmpty {
                        Text(spec.weightText)
                            .font(.system(size: isThermal ? 12.5 : 12.5, weight: .bold).monospacedDigit())
                            .foregroundStyle(Color.black)
                            .padding(.horizontal, isThermal ? 8 : 9)
                            .padding(.vertical, isThermal ? 4 : 5)
                            .overlay(
                                RoundedRectangle(cornerRadius: isThermal ? 4 : 0, style: .continuous)
                                    .stroke(Color.black, lineWidth: 1.25)
                            )
                    }
                }
                .padding(.horizontal, innerPad)
                .padding(.vertical, isThermal ? 8 : 10)
            }
            .clipShape(shape)
            .overlay(shape.strokeBorder(Color.black, lineWidth: 1.5))
            .padding(outerInset)
        }
    }

    private func gridCell(_ label: String, _ value: String, mono: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 2.5) {
            Text(label)
                .font(.system(size: isThermal ? 9.5 : 8, weight: .semibold))
                .foregroundStyle(Color.black)
            Text(value.isEmpty ? "—" : value)
                .font(mono
                      ? .system(size: isThermal ? 12.5 : 11.5, weight: .semibold).monospacedDigit()
                      : .system(size: isThermal ? 12.5 : 11.5, weight: .semibold))
                .foregroundStyle(Color.black)
                .lineLimit(1)
                .minimumScaleFactor(0.78)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, isThermal ? 8 : 10)
        .padding(.vertical, isThermal ? 6 : 7.5)
    }

    private var thermalDims: some View {
        VStack(spacing: 4) {
            ForEach(0..<min(5, spec.dims.count), id: \.self) { i in
                HStack(spacing: 6) {
                    Text(BeanDims.labels[i])
                        .font(.system(size: 8.5, weight: .bold))
                        .foregroundStyle(Color.black)
                        .frame(width: 30, alignment: .leading)
                    GeometryReader { g in
                        ZStack(alignment: .leading) {
                            Rectangle().stroke(Color.black, lineWidth: 0.8)
                            Rectangle()
                                .fill(Color.black)
                                .frame(width: g.size.width * CGFloat(min(1, max(0, spec.dims[i] / 10.0))))
                        }
                    }
                    .frame(height: 5)
                    Text(String(format: "%.1f", spec.dims[i]))
                        .font(.system(size: 8, weight: .bold).monospacedDigit())
                        .foregroundStyle(Color.black)
                        .frame(width: 22, alignment: .trailing)
                }
            }
        }
    }

    private var solidRule: some View {
        Rectangle().fill(Color.black).frame(height: 1)
    }

    /// 顶栏下方的实心黑条，只作识别，不放文字。
    private var headerBar: some View {
        Rectangle().fill(Color.black).frame(height: 3)
    }

    /// 顶栏：烘焙商名与「烘焙度 · 日期」同排。放不下时先整体改用紧凑字号，
    /// 再放不下才等比缩小（最小到六成），尽量不把名字截成省略号；右边的日期始终完整。
    /// 缩小档不加字间距：字间距是定值，不随字号缩放，会让系统低估所需宽度而截掉末尾。
    private func adaptiveHeader(titleSize: CGFloat, tracking: CGFloat, metaSize: CGFloat) -> some View {
        ViewThatFits(in: .horizontal) {
            headerLine(titleSize: titleSize, tracking: tracking, metaSize: metaSize)
            headerLine(titleSize: titleSize - 1, tracking: tracking / 2, metaSize: metaSize - 1)
            headerLine(titleSize: titleSize - 1, tracking: 0,
                       metaSize: metaSize - 1, scaleFloor: 0.6)
        }
    }

    private func headerLine(titleSize: CGFloat, tracking: CGFloat, metaSize: CGFloat,
                            scaleFloor: CGFloat = 1) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(spec.defaultHeaderTitle)
                .font(.system(size: titleSize, weight: .bold))
                .tracking(tracking)
                .foregroundStyle(Color.black)
                .lineLimit(1)
                .minimumScaleFactor(scaleFloor)
            Spacer(minLength: 4)
            Text([spec.roast, spec.dateText].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.system(size: metaSize, weight: .bold).monospacedDigit())
                .foregroundStyle(Color.black)
                .lineLimit(1)
                .minimumScaleFactor(scaleFloor)
                .layoutPriority(1)
        }
    }

    /// 逐段排布文字与分隔符：一行放不下时整段换行，分隔符不留在行尾。
    /// 先用第一档字号，行数超过上限时逐档缩小，最后一档不再限制行数。
    private func fittedFlowList(_ items: [String], separator: String, weight: Font.Weight,
                                sizes: [CGFloat], maxRows: Int,
                                spacing: CGFloat, lineSpacing: CGFloat) -> some View {
        // 每档的内容与分隔符交替：内容、分隔符、内容……
        let tokens = items.enumerated().flatMap { index, item -> [String] in
            index == 0 ? [item] : [separator, item]
        }
        return FittedFlowList(tokensPerGroup: tokens.count, spacing: spacing,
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

/// 逐段流式排布的字号梯子。子视图按「字号档位」分组平铺，每组包含同样的
/// 逐段内容（内容与分隔符交替）。优先排第一档，行数超过上限时换下一档更小的
/// 字号，最后一档始终采用。换行时留在行尾的分隔符移到可见范围之外（使用处
/// 需配合 clipped），不会出现「… ·」悬在行尾。
@available(iOS 16.0, *)
private struct FittedFlowList: Layout {
    var tokensPerGroup: Int
    var spacing: CGFloat
    var lineSpacing: CGFloat
    var maxRows: Int

    private struct Placement {
        var point: CGPoint
        var proposal: ProposedViewSize
    }

    private struct Arrangement {
        var placements: [Placement]
        var size: CGSize
        var rows: Int
    }

    private func groupCount(_ subviews: Subviews) -> Int {
        tokensPerGroup > 0 ? subviews.count / tokensPerGroup : 0
    }

    /// 只有有限正宽度才参与折行计算；未指定宽度时按单行排布。
    private func usableWidth(_ proposal: ProposedViewSize) -> CGFloat {
        if let width = proposal.width, width > 0, width.isFinite { return width }
        return .infinity
    }

    private func arrange(group: Int, width: CGFloat, subviews: Subviews) -> Arrangement {
        var placements: [Placement] = []
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        var contentWidth: CGFloat = 0
        var rows = 1

        for token in 0..<tokensPerGroup {
            let subview = subviews[group * tokensPerGroup + token]
            let isSeparator = token % 2 == 1
            var proposal = ProposedViewSize.unspecified
            var size = subview.sizeThatFits(proposal)
            // 单段内容比整行还宽：独占一行，并在行内折行
            if !isSeparator && size.width > width {
                proposal = ProposedViewSize(width: width, height: nil)
                size = subview.sizeThatFits(proposal)
            }
            if x > 0 && x + size.width > width {
                if isSeparator {
                    // 分隔符放不进当前行：移出可见范围，后面的内容从新行开始
                    placements.append(Placement(point: CGPoint(x: width + 1, y: y), proposal: proposal))
                    x = width
                    continue
                }
                // 内容放不进当前行：把刚排在行尾的分隔符也移出可见范围，再换行
                placements[placements.count - 1].point.x = width + 1
                x = 0
                y += rowHeight + lineSpacing
                rowHeight = 0
                rows += 1
            }
            placements.append(Placement(point: CGPoint(x: x, y: y), proposal: proposal))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
            contentWidth = max(contentWidth, x - spacing)
        }
        return Arrangement(placements: placements,
                           size: CGSize(width: contentWidth, height: y + rowHeight),
                           rows: rows)
    }

    private func selectGroup(width: CGFloat, subviews: Subviews) -> Int {
        let groups = groupCount(subviews)
        // 最后一档始终采用，不参与筛选
        for group in 0..<max(0, groups - 1) {
            if arrange(group: group, width: width, subviews: subviews).rows <= maxRows {
                return group
            }
        }
        return max(0, groups - 1)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard groupCount(subviews) > 0 else { return .zero }
        let width = usableWidth(proposal)
        let arrangement = arrange(group: selectGroup(width: width, subviews: subviews),
                                  width: width, subviews: subviews)
        return CGSize(width: proposal.width ?? arrangement.size.width,
                      height: arrangement.size.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard groupCount(subviews) > 0 else { return }
        let width = usableWidth(ProposedViewSize(width: bounds.width, height: bounds.height))
        let group = selectGroup(width: width, subviews: subviews)
        let placements = arrange(group: group, width: width, subviews: subviews).placements
        for index in subviews.indices {
            let token = index - group * tokensPerGroup
            if (0..<tokensPerGroup).contains(token) {
                subviews[index].place(
                    at: CGPoint(x: bounds.minX + placements[token].point.x,
                                y: bounds.minY + placements[token].point.y),
                    anchor: .topLeading,
                    proposal: placements[token].proposal)
            } else {
                // 未选中的字号档位：移到可见范围之外
                subviews[index].place(at: CGPoint(x: bounds.minX - 10_000, y: bounds.minY),
                                      anchor: .topLeading,
                                      proposal: .zero)
            }
        }
    }
}

// MARK: - 条码条（纯 SwiftUI 几何图形，无外部字体依赖）

@available(iOS 16.0, *)
private struct BarcodeStripView: View {
    let widths: [CGFloat]
    let color: Color
    let height: CGFloat

    var body: some View {
        HStack(alignment: .bottom, spacing: 1.6) {
            ForEach(Array(widths.enumerated()), id: \.offset) { idx, w in
                Rectangle()
                    .fill(color)
                    .frame(width: w, height: idx % 5 == 0 ? height : height * 0.82)
            }
        }
        .frame(height: height)
    }
}

extension Color {
    /// 0xRRGGBB
    init(hex: UInt32, alpha: Double = 1.0) {
        self.init(.sRGB,
                  red: Double((hex >> 16) & 0xFF) / 255,
                  green: Double((hex >> 8) & 0xFF) / 255,
                  blue: Double(hex & 0xFF) / 255,
                  opacity: alpha)
    }
}
