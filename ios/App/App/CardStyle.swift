import Foundation
import CoreGraphics

/// 豆卡模板，全部用纯 SwiftUI 原生绘制。
///
/// 前两套是为电子卡设计的彩色模板：热敏打印面板不再列出（打印时只能按阈值硬转黑白），
/// 实现保留。后五套是面向 203 DPI 热敏纸的黑白模板。
enum CardTemplate: String, Codable, CaseIterable, Identifiable {
    case paper   = "纸感豆卡"
    case archive = "深色档案"
    case thermal = "热敏豆签"
    case bigType = "大字标"
    case specSheet = "规格表"
    case dateCard = "日期牌"
    case batchTag = "批号牌"

    var id: String { rawValue }

    /// 简短显示名（分段控件用）。
    var shortTitle: String {
        switch self {
        case .paper: return "纸感"
        case .archive: return "档案"
        case .thermal: return "热敏"
        case .bigType: return "大字"
        case .specSheet: return "规格"
        case .dateCard: return "日期"
        case .batchTag: return "批号"
        }
    }

    /// 是否为热敏纸设计的黑白模板。
    var isInk: Bool {
        switch self {
        case .paper, .archive: return false
        case .thermal, .bigType, .specSheet, .dateCard, .batchTag: return true
        }
    }

    /// 向后兼容旧版 JSON 里保存的旧模板名。
    init(from decoder: Decoder) throws {
        let raw = (try? decoder.singleValueContainer().decode(String.self)) ?? ""
        switch raw {
        case Self.paper.rawValue, "纸感极简", "paper":
            self = .paper
        case Self.archive.rawValue, "档案标签", "archive":
            self = .archive
        case Self.thermal.rawValue, "thermal":
            self = .thermal
        case Self.bigType.rawValue, "bigType":
            self = .bigType
        case Self.specSheet.rawValue, "specSheet":
            self = .specSheet
        case Self.dateCard.rawValue, "dateCard":
            self = .dateCard
        case Self.batchTag.rawValue, "batchTag":
            self = .batchTag
        default:
            self = .paper
        }
    }
}

/// 输出尺寸：3 种电子分享比例 + 3 种常见热敏贴纸物理尺寸。
enum CardSize: String, Codable, CaseIterable, Identifiable {
    case portrait     = "3:4"
    case square       = "1:1"
    case story        = "9:16"
    case thermal50x70 = "50×70mm"
    case thermal40x60 = "40×60mm"
    case thermal40x30 = "40×30mm"

    var id: String { rawValue }

    var isThermal: Bool {
        switch self {
        case .thermal50x70, .thermal40x60, .thermal40x30: return true
        default: return false
        }
    }

    var isLandscapeThermal: Bool {
        self == .thermal40x30
    }

    var shortLabel: String {
        switch self {
        case .portrait: return "3:4"
        case .square: return "1:1"
        case .story: return "9:16"
        case .thermal50x70: return "50×70"
        case .thermal40x60: return "40×60"
        case .thermal40x30: return "40×30"
        }
    }

    /// SwiftUI 绘制时的逻辑画布尺寸（pt），预览与导出严格同源。
    var canvasSize: CGSize {
        switch self {
        case .portrait:     return CGSize(width: 360, height: 480)
        case .square:       return CGSize(width: 380, height: 380)
        case .story:        return CGSize(width: 360, height: 640)
        case .thermal50x70: return CGSize(width: 260, height: 364)
        case .thermal40x60: return CGSize(width: 240, height: 360)
        case .thermal40x30: return CGSize(width: 280, height: 210)
        }
    }

    /// 导出 PDF / AirPrint 时的真实物理毫米尺寸。
    var millimeters: CGSize {
        switch self {
        case .portrait:     return CGSize(width: 90, height: 120)
        case .square:       return CGSize(width: 100, height: 100)
        case .story:        return CGSize(width: 90, height: 160)
        case .thermal50x70: return CGSize(width: 50, height: 70)
        case .thermal40x60: return CGSize(width: 40, height: 60)
        case .thermal40x30: return CGSize(width: 40, height: 30)
        }
    }

    /// PDF 坐标点尺寸（1 inch = 25.4 mm = 72 pt）。
    var pdfPoints: CGSize {
        let mm = millimeters
        return CGSize(width: mm.width * 72.0 / 25.4,
                      height: mm.height * 72.0 / 25.4)
    }

    /// 导出 PNG 时的渲染倍率：电子卡 3x（1080px+ 清晰），热敏贴纸约 300dpi。
    var exportScale: CGFloat {
        switch self {
        case .portrait, .square, .story:
            return 3.0
        case .thermal50x70, .thermal40x60, .thermal40x30:
            return 3.0
        }
    }

    /// 兼容旧名 `pixels`，返回逻辑尺寸。
    var pixels: CGSize { canvasSize }

    init(from decoder: Decoder) throws {
        let raw = (try? decoder.singleValueContainer().decode(String.self)) ?? ""
        self = CardSize(rawValue: raw) ?? .portrait
    }
}

/// 一张卡要用的全部样式信息。
struct CardStyle: Codable, Hashable {
    var template: CardTemplate = .paper
    var size: CardSize = .portrait
    /// 深色模板输出到热敏纸时改为黑字白底（整块黑底会糊成一片）。
    var inkOnPaper: Bool = false
}
