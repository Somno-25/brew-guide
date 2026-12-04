
import AppKit
import Foundation
import SwiftUI

/// Renders reference bean cards to PNG on a macOS host so template changes can be
/// reviewed without a device. Run through the "Render bean card references" workflow.
///
/// Draws through an offscreen hosting view rather than `ImageRenderer`: build VMs
/// have no Metal device, and `ImageRenderer` aborts when it cannot create one.
@main
struct RenderCards {
    @MainActor
    static func main() {
        // SwiftUI drawing needs an application context even in a command-line tool.
        _ = NSApplication.shared
        let scale: CGFloat = 4
        let output = URL(fileURLWithPath: CommandLine.arguments.count > 1
            ? CommandLine.arguments[1] : "cards", isDirectory: true)
        try? FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)

        let roasted: [String: Any] = [
            "name": "野草莓", "roasterSignature": "Somno Roastery", "roast": "中浅烘",
            "dateText": "2026.12.01", "batchCode": "A24-118", "weightText": "200g",
            "country": "埃塞俄比亚", "region": "耶加雪菲", "farm": "孔加水洗站",
            "altitude": "2000-2100m", "variety": "74110", "process": "水洗",
            "flavors": ["草莓", "茉莉", "桃子", "蜂蜜"], "overallRating": 86.5,
        ]
        // 边界样例：超长烘焙商名、超长参数行、多风味词，用于核对顶栏退让与逐段换行。
        let longName = roasted.merging(["roasterSignature": "SOMNO ROASTERY WORKSHOP"]) { _, new in new }
        let veryLongName = roasted.merging(["roasterSignature": "SOMNO SPECIALTY COFFEE ROASTERY"]) { _, new in new }
        let longMeta = roasted.merging([
            "process": "厌氧慢速日晒", "variety": "74158 / 瑰夏", "farm": "孔加处理站",
        ]) { _, new in new }
        let manyFlavors = roasted.merging([
            "flavors": ["白桃乌龙", "茉莉花茶", "柑橘", "蜂蜜", "黑巧克力"],
        ]) { _, new in new }
        // 超长参数 + 五个风味词同时出现：横版最容易放不下
        let stress = longMeta.merging([
            "flavors": ["白桃乌龙", "茉莉花茶", "柑橘", "蜂蜜", "黑巧克力"],
        ]) { _, new in new }
        typealias Sample = (name: String, fields: [String: Any], template: CardTemplate,
                            size: CardSize, inkOnPaper: Bool)
        let baseCards: [Sample] = [
            ("thermal-40x30", roasted, .thermal, .thermal40x30, false),
            ("thermal-40x30-long-meta", longMeta, .thermal, .thermal40x30, false),
            ("thermal-40x30-many-flavors", manyFlavors, .thermal, .thermal40x30, false),
            ("thermal-40x60", roasted, .thermal, .thermal40x60, false),
            ("thermal-40x60-long-name", longName, .thermal, .thermal40x60, false),
            ("thermal-40x60-very-long-name", veryLongName, .thermal, .thermal40x60, false),
            ("thermal-50x70", roasted, .thermal, .thermal50x70, false),
            ("thermal-50x70-long-meta", longMeta, .thermal, .thermal50x70, false),
            ("archive-50x70-ink-on-paper", roasted, .archive, .thermal50x70, true),
            ("paper-50x70", roasted, .paper, .thermal50x70, false),
            ("paper-3x4", roasted, .paper, .portrait, false),
            ("archive-3x4", roasted, .archive, .portrait, false),
        ]
        // 黑白模板：每款三个纸张尺寸，外加两张边界样例（超长参数 + 五个风味词、超长豆名）
        let inkTemplates: [(name: String, template: CardTemplate)] = [
            ("bigtype", .bigType), ("specsheet", .specSheet),
            ("datecard", .dateCard), ("batchtag", .batchTag),
        ]
        var inkCards: [Sample] = []
        for ink in inkTemplates {
            inkCards.append(("\(ink.name)-40x30", roasted, ink.template, .thermal40x30, false))
            inkCards.append(("\(ink.name)-40x60", roasted, ink.template, .thermal40x60, false))
            inkCards.append(("\(ink.name)-50x70", roasted, ink.template, .thermal50x70, false))
            inkCards.append(("\(ink.name)-40x30-stress", stress, ink.template, .thermal40x30, false))
            inkCards.append(("\(ink.name)-40x60-long-name", veryLongName, ink.template, .thermal40x60, false))
        }
        let cards = baseCards + inkCards

        for card in cards {
            var spec = CardSpec(fields: card.fields,
                                style: CardStyle(template: card.template, size: card.size))
            spec.style.inkOnPaper = card.inkOnPaper
            let canvas = card.size.canvasSize
            let bounds = CGRect(x: 0, y: 0, width: canvas.width * scale, height: canvas.height * scale)

            // The view is captured at 1x, so enlarge the card itself to get a detailed image.
            let cardView = CardCanvasView(spec: spec)
                .scaleEffect(scale)
                .frame(width: bounds.width, height: bounds.height)
            let hosting = NSHostingView(rootView: cardView)
            hosting.frame = bounds
            let window = NSWindow(contentRect: bounds, styleMask: [.borderless],
                                  backing: .buffered, defer: false)
            window.contentView = hosting
            hosting.layoutSubtreeIfNeeded()

            guard let bitmap = hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds) else {
                fatalError("no bitmap: \(card.name)")
            }
            hosting.cacheDisplay(in: hosting.bounds, to: bitmap)
            guard let png = bitmap.representation(using: .png, properties: [:]) else {
                fatalError("render failed: \(card.name)")
            }
            let url = output.appendingPathComponent("\(card.name).png")
            do {
                try png.write(to: url)
            } catch {
                fatalError("write failed: \(card.name): \(error)")
            }
            print("rendered \(card.name).png \(bitmap.pixelsWide)x\(bitmap.pixelsHigh)")
        }
        print("Rendered \(cards.count) bean cards to \(output.path)")
    }
}
