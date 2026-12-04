
import AppKit
import Foundation
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

/// Renders reference bean cards to PNG on a macOS host so template changes can be
/// reviewed without a device. See the iOS release workflow.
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
        let cards: [(name: String, template: CardTemplate, size: CardSize, inkOnPaper: Bool)] = [
            ("thermal-40x30", .thermal, .thermal40x30, false),
            ("thermal-40x60", .thermal, .thermal40x60, false),
            ("thermal-50x70", .thermal, .thermal50x70, false),
            ("archive-50x70-ink-on-paper", .archive, .thermal50x70, true),
            ("paper-50x70", .paper, .thermal50x70, false),
            ("paper-3x4", .paper, .portrait, false),
            ("archive-3x4", .archive, .portrait, false),
        ]

        for card in cards {
            var spec = CardSpec(fields: roasted,
                                style: CardStyle(template: card.template, size: card.size))
            spec.style.inkOnPaper = card.inkOnPaper
            let canvas = card.size.canvasSize

            let hosting = NSHostingView(rootView: CardCanvasView(spec: spec))
            hosting.frame = CGRect(origin: .zero, size: canvas)
            let window = NSWindow(contentRect: hosting.frame, styleMask: [.borderless],
                                  backing: .buffered, defer: false)
            window.contentView = hosting
            hosting.layoutSubtreeIfNeeded()

            guard let bitmap = hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds) else {
                fatalError("no bitmap: \(card.name)")
            }
            bitmap.size = CGSize(width: canvas.width * scale, height: canvas.height * scale)
            hosting.cacheDisplay(in: hosting.bounds, to: bitmap)
            guard let image = bitmap.cgImage else {
                fatalError("render failed: \(card.name)")
            }

            let url = output.appendingPathComponent("\(card.name).png")
            guard let destination = CGImageDestinationCreateWithURL(
                url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
                fatalError("create failed: \(card.name)")
            }
            CGImageDestinationAddImage(destination, image, nil)
            guard CGImageDestinationFinalize(destination) else {
                fatalError("write failed: \(card.name)")
            }
            print("rendered \(card.name).png \(image.width)x\(image.height)")
        }
        print("Rendered \(cards.count) bean cards to \(output.path)")
    }
}
