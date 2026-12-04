import Foundation
import CoreGraphics

/// 卡面数据：**渲染层唯一认的东西**（同时支持单品熟豆、拼配熟豆与生豆标签卡）。
struct CardSpec: Hashable {
    var isGreenBean: Bool = false
    var isBlend: Bool = false
    var blendSummary: String = ""

    var name: String
    var nameEn: String
    var country: String
    var region: String
    var farm: String
    var altitude: String
    var variety: String
    var process: String
    var roast: String
    var roastFull: String
    var dateText: String
    var weightText: String
    var priceText: String
    var score: Double
    var flavors: [String]
    var dims: [Double]
    var story: String
    var roasterSignature: String
    var batchCode: String
    var lossRateText: String

    // 生豆卡专用理化/进货字段
    var moisture: String = ""
    var density: String = ""
    var importer: String = ""
    var cropYear: String = ""

    var style: CardStyle

    // Brew Guide adapter for the original rendering model.
    // 数据映射规则对照原豆卡 `BrewGuideImport.swift`：评分 50–100 视为杯测分进徽章、
    // 1–5 星写入文案；生豆头部固定 GREEN BEAN，烘焙商转作生豆商展示。
    init(fields: [String: Any], style: CardStyle) {
        func text(_ key: String) -> String { fields[key] as? String ?? "" }
        isGreenBean = fields["isGreenBean"] as? Bool ?? false
        isBlend = fields["isBlend"] as? Bool ?? false
        name = text("name")
        blendSummary = text("blendSummary")
        country = text("country")
        region = text("region")
        farm = text("farm")
        altitude = text("altitude")
        variety = text("variety")
        process = text("process")
        dateText = text("dateText")
        weightText = text("weightText")
        priceText = text("priceText")
        story = text("story")
        let roaster = text("roasterSignature")
        roasterSignature = isGreenBean ? "" : roaster
        importer = isGreenBean ? roaster : ""
        batchCode = text("batchCode")
        nameEn = ""
        roastFull = text("roast")
        roast = ["浅烘": "浅烘", "中浅烘": "中浅", "中烘": "中烘",
                 "中深烘": "中深", "深烘": "深烘", "意式": "意式"][roastFull] ?? roastFull
        score = 0
        if let rating = fields["overallRating"] as? Double {
            if rating >= 50 && rating <= 100 {
                score = rating
            } else if rating > 0 && rating <= 5 {
                let formatted = rating.truncatingRemainder(dividingBy: 1) == 0
                    ? String(Int(rating))
                    : String(format: "%.1f", rating)
                story = story.isEmpty ? "评分 \(formatted)/5" : "\(story)\n评分 \(formatted)/5"
            }
        }
        dims = []
        flavors = Array((fields["flavors"] as? [String] ?? []).prefix(5))
        lossRateText = ""
        self.style = style
    }

    var defaultHeaderTitle: String {
        if !roasterSignature.isEmpty { return roasterSignature.uppercased() }
        if isGreenBean { return "GREEN BEAN" }
        if isBlend { return "HOUSE BLEND" }
        return "SINGLE ORIGIN"
    }

    var displayTitle: String {
        if !name.isEmpty { return name }
        if !nameEn.isEmpty { return nameEn }
        return isGreenBean ? "未命名生豆" : (isBlend ? "未命名拼配" : "未命名熟豆")
    }

    /// 卡面「产地 / 配方」一行：拼配显示各豆配比，单品与生豆显示国家·大区·庄园。
    var originLine: String {
        if isBlend && !blendSummary.isEmpty { return blendSummary }
        return [country, region, farm].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// 短产地（热敏小贴纸用）：拼配优先显示配比，否则「国家 · 大区」。
    var compactOrigin: String {
        if isBlend && !blendSummary.isEmpty { return blendSummary }
        let base = [country, region].filter { !$0.isEmpty }.joined(separator: " · ")
        if !base.isEmpty { return base }
        return farm
    }

    var hasOrigin: Bool { !originLine.isEmpty }
    var hasDims: Bool { !isGreenBean && dims.count == 5 }

    var barcodeWidths: [CGFloat] {
        var hash: UInt64 = 5381
        for scalar in (displayTitle + dateText + batchCode).unicodeScalars {
            hash = ((hash << 5) &+ hash) &+ UInt64(scalar.value)
        }
        var bars: [CGFloat] = []
        for i in 0..<24 {
            hash = (hash &* 1103515245 &+ 12345) & 0x7fffffff
            let thick = (hash % 3 == 0) || (i == 0) || (i == 23)
            bars.append(thick ? 2.1 : 1.0)
        }
        return bars
    }

    static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "zh_Hans_CN")
        f.dateFormat = "yyyy.MM.dd"
        return f
    }()

    static let compactDayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyMMdd"
        return f
    }()

    var caption: String {
        var lines: [String] = []
        let title = nameEn.isEmpty ? displayTitle : "\(displayTitle) \(nameEn)"
        lines.append(isGreenBean ? "[生豆] \(title)" : title)
        if !originLine.isEmpty { lines.append(originLine) }
        let meta = [variety, process, altitude, isGreenBean ? importer : roastFull].filter { !$0.isEmpty }
        if !meta.isEmpty { lines.append(meta.joined(separator: " / ")) }
        if !flavors.isEmpty { lines.append("风味：\(flavors.joined(separator: " · "))") }
        if score > 0 { lines.append("SCA \(String(format: "%.1f", score))") }
        if !story.isEmpty { lines.append(story) }
        if !roasterSignature.isEmpty { lines.append("— \(roasterSignature) · \(dateText)") }
        return lines.joined(separator: "\n")
    }
}
