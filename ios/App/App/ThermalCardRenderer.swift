import SwiftUI
import UIKit

@available(iOS 16.0, *)
@MainActor
enum ThermalCardRenderer {
    static func render(_ spec: CardSpec, scale: CGFloat = 1) -> UIImage? {
        let renderer = ImageRenderer(content: CardCanvasView(spec: spec))
        renderer.scale = scale
        renderer.isOpaque = true
        return renderer.uiImage
    }

    static func renderForPrint(_ spec: CardSpec, paper: CardSize) -> UIImage? {
        var spec = spec
        // 热敏纸上整块深色底会糊成一片，深色档案按黑字白底输出
        spec.style.inkOnPaper = spec.style.template == .archive
        let dotsPerMm = CGFloat(SupvanProtocol.dotsPerMm)
        let width = min(CGFloat(SupvanProtocol.t50HeadDots), paper.millimeters.width * dotsPerMm)
        let height = paper.millimeters.height * dotsPerMm
        let size = spec.style.size.canvasSize
        let scale = min(width / size.width, height / size.height)
        guard let image = render(spec, scale: scale) else { return nil }
        if spec.style.size == paper { return image }
        let format = UIGraphicsImageRendererFormat()
        format.opaque = true
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            let content = CGSize(width: size.width * scale, height: size.height * scale)
            image.draw(in: CGRect(x: (width - content.width) / 2, y: (height - content.height) / 2,
                                  width: content.width, height: content.height))
        }
    }
}
