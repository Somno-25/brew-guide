import Foundation
import UIKit

/// 硕方（SUPVAN）T50 / T50 Pro / T50M Pro / T80 蓝牙通信协议层（纯值类型，100% 可单测）。
///
/// 逐字节对齐 `khromov/supvan-katasymbol-printer-web-ui`（`t5080-bt.ts` / `t5080.ts`）与
/// `louisalexander/labelibre`（`supvan/protocol.py`）。
enum SupvanProtocol {

    // MARK: - 常量

    static let magic: [UInt8] = [0x7E, 0x5A]
    static let dotsPerMm = 8                  // 203 DPI
    static let t50HeadDots = 384              // 48mm 有效打印宽
    static let t50BytesPerLine = 48           // 384 / 8
    static let printBufSize = 4096
    static let printBufHeader = 14
    static let maxBufData = 4074              // 4096 - 22
    static let maxCompressedBlock = 4096
    static let dataPayloadSize = 500
    static let dataFrameSize = 512

    enum Opcode: UInt8 {
        case bufFull      = 0x10
        case inquirySta   = 0x11
        case checkDevice  = 0x12
        case startPrint   = 0x13
        case stopPrint    = 0x14
        case rdDevName    = 0x16
        case readRev      = 0x17
        case returnMat    = 0x30
        case nextFrmBulk  = 0x5C
        case readFwVer    = 0xC5
    }

    enum PaperType: UInt8, CaseIterable, Identifiable {
        case gap        = 1   // 间隙标签纸（最常见咖啡豆贴纸）
        case continuous = 0   // 连续纸
        case blackMark  = 2   // 黑标纸

        var id: UInt8 { rawValue }
        var title: String {
            switch self {
            case .gap: return "间隙纸"
            case .continuous: return "连续纸"
            case .blackMark: return "黑标纸"
            }
        }
    }

    // MARK: - 状态与耗材解析

    struct Status: Equatable {
        let raw: Data
        let bufferFull: Bool
        let labelRWError: Bool
        let labelEnd: Bool
        let labelModeError: Bool
        let rollMissing: Bool
        let lowBattery: Bool
        let busy: Bool
        let headHot: Bool
        let coverOpen: Bool
        let printing: Bool
        let pagesPrinted: Int
        let batteryVolts: Double?
        let batteryBars: Int?

        static func parse(_ frame: Data) -> Status? {
            guard frame.count >= 20 else { return nil }
            let b0 = frame[14]
            let b1 = frame[15]
            let b2 = frame[16]
            let pages = Int(frame[18]) | (Int(frame[19]) << 8)

            var volts: Double? = nil
            var bars: Int? = nil
            if frame.count >= 26 {
                let mv = Int(frame[24]) | (Int(frame[25]) << 8)
                if mv > 0 {
                    let v = Double(mv) / 1000.0
                    volts = v
                    let steps = v < 5.0 ? [3.7, 3.8, 3.9, 3.95] : [6.8, 7.4, 7.6, 7.88]
                    bars = steps.filter { v > $0 }.count
                }
            }

            return Status(
                raw: frame,
                bufferFull: (b0 & 0x01) != 0,
                labelRWError: (b0 & 0x02) != 0,
                labelEnd: (b0 & 0x04) != 0,
                labelModeError: (b0 & 0x08) != 0,
                rollMissing: (b0 & 0x10) != 0,
                lowBattery: (b0 & 0x40) != 0,
                busy: (b1 & 0x04) != 0,
                headHot: (b1 & 0x08) != 0,
                coverOpen: (b2 & 0x08) != 0,
                printing: (b2 & 0x40) != 0,
                pagesPrinted: pages,
                batteryVolts: volts,
                batteryBars: bars
            )
        }

        /// 第三方无芯片纸时可开启 `ignoreNoChip`，跳过 RFID 读卡/未识别标签警告，仅拦截开盖/缺纸/过热等真实硬件错误。
        func blockingError(ignoreNoChip: Bool) -> String? {
            if headHot { return "打印头过热，请稍等冷却后再打" }
            if coverOpen { return "纸仓盖未合紧" }
            if rollMissing { return "未检测到纸卷安装到位" }
            if labelEnd { return "标签纸已用完" }
            if !ignoreNoChip {
                if labelRWError { return "未识别到原装标签芯片（如使用第三方纸，请打开「第三方纸模式」）" }
                if labelModeError { return "标签类型未识别（如使用第三方纸，请打开「第三方纸模式」）" }
            }
            return nil
        }
    }

    struct MediaInfo: Equatable {
        let paperType: UInt8
        let widthMm: Int
        let lengthMm: Int
        let gapMm: Int
        let remaining: Int
        let isThirdPartyOrBlank: Bool

        static func parse(_ frame: Data) -> MediaInfo? {
            guard frame.count >= 47 else { return nil }
            let uuidSlice = frame[22..<29]
            let allZero = uuidSlice.allSatisfy { $0 == 0 }
            let remaining = Int(frame[43]) | (Int(frame[44]) << 8) | (Int(frame[45]) << 16) | (Int(frame[46]) << 24)
            return MediaInfo(
                paperType: frame[39],
                widthMm: Int(frame[40]),
                lengthMm: Int(frame[41]),
                gapMm: Int(frame[42]),
                remaining: remaining,
                isThirdPartyOrBlank: allZero
            )
        }
    }

    // MARK: - 帧构造

    /// 16 字节指令帧：`7E 5A 0C 00 10 01 AA <cmd> <sum LE16> 00 01 <a LE16> <b LE16>`
    static func commandFrame(_ cmd: Opcode, a: UInt16 = 0, b: UInt16 = 0) -> Data {
        var f = [UInt8](repeating: 0, count: 16)
        f[0] = 0x7E
        f[1] = 0x5A
        f[2] = 0x0C
        f[3] = 0x00
        f[4] = 0x10
        f[5] = 0x01
        f[6] = 0xAA
        f[7] = cmd.rawValue
        f[10] = 0x00
        f[11] = 0x01
        f[12] = UInt8(a & 0xFF)
        f[13] = UInt8((a >> 8) & 0xFF)
        f[14] = UInt8(b & 0xFF)
        f[15] = UInt8((b >> 8) & 0xFF)
        let sum = checksum16(f, from: 10, to: 16)
        f[8] = UInt8(sum & 0xFF)
        f[9] = UInt8((sum >> 8) & 0xFF)
        return Data(f)
    }

    /// 512 字节数据帧序列（每帧 500 字节有效负载，尾部补零）：
    /// `7E 5A FC 01 10 02 AA BB <sum LE16> <index> <count> <500 bytes>`
    static func dataFrames(for stream: Data) -> [Data] {
        let bytes = [UInt8](stream)
        let count = max(1, (bytes.count + dataPayloadSize - 1) / dataPayloadSize)
        var frames: [Data] = []
        frames.reserveCapacity(count)

        for i in 0..<count {
            var f = [UInt8](repeating: 0, count: dataFrameSize)
            f[0] = 0x7E
            f[1] = 0x5A
            f[2] = 0xFC
            f[3] = 0x01
            f[4] = 0x10
            f[5] = 0x02
            f[6] = 0xAA
            f[7] = 0xBB
            f[10] = UInt8(i & 0xFF)
            f[11] = UInt8(count & 0xFF)

            let start = i * dataPayloadSize
            let end = min(bytes.count, start + dataPayloadSize)
            if start < end {
                for j in 0..<(end - start) {
                    f[12 + j] = bytes[start + j]
                }
            }
            let sum = checksum16(f, from: 10, to: dataFrameSize)
            f[8] = UInt8(sum & 0xFF)
            f[9] = UInt8((sum >> 8) & 0xFF)
            frames.append(Data(f))
        }
        return frames
    }

    static func checksum16(_ bytes: [UInt8], from: Int, to: Int) -> UInt16 {
        var s: UInt32 = 0
        for i in from..<to { s &+= UInt32(bytes[i]) }
        return UInt16(s & 0xFFFF)
    }

    // MARK: - 1-bit 点阵转换与 4096 字节缓冲

    /// 把 `UIImage` 渲染到精确物理点阵（T50 有效打印宽 384 dots / 48 bytes per line，203 DPI），
    /// 按硕方打印头方向水平居中 + 镜像（dot 0 位于右侧）并支持毫米级左右/上下微调，最后按列 LSB-first 打包。
    static func rasterize(image: UIImage,
                          widthMm: Int,
                          lengthMm: Int,
                          headDots: Int = t50HeadDots,
                          mirror: Bool = true,
                          threshold: UInt8 = 125,
                          offsetXmm: Double = 0,
                          offsetYmm: Double = 0) -> Data? {
        let targetW = min(headDots, max(8, widthMm * dotsPerMm))
        let targetH = max(8, lengthMm * dotsPerMm)
        let bytesPerLine = (headDots + 7) / 8

        var grayPixels = [UInt8](repeating: 255, count: targetW * targetH)
        let colorSpace = CGColorSpaceCreateDeviceGray()
        let ok: Bool = grayPixels.withUnsafeMutableBytes { buf in
            guard let base = buf.baseAddress,
                  let ctx = CGContext(data: base,
                                      width: targetW,
                                      height: targetH,
                                      bitsPerComponent: 8,
                                      bytesPerRow: targetW,
                                      space: colorSpace,
                                      bitmapInfo: CGImageAlphaInfo.none.rawValue) else {
                return false
            }
            ctx.setFillColor(gray: 1.0, alpha: 1.0)
            ctx.fill(CGRect(x: 0, y: 0, width: targetW, height: targetH))
            let srcW = image.cgImage?.width ?? 0
            let isExact1to1 = abs(srcW - targetW) <= 2
            ctx.interpolationQuality = isExact1to1 ? .none : .high

            // UIImage 用 UIKit 坐标翻转画进灰度上下文，保证文字正向且等比完整落入贴纸范围
            UIGraphicsPushContext(ctx)
            ctx.translateBy(x: 0, y: CGFloat(targetH))
            ctx.scaleBy(x: 1, y: -1)
            image.draw(in: CGRect(x: 0, y: 0, width: targetW, height: targetH))
            UIGraphicsPopContext()
            return true
        }
        guard ok else { return nil }

        let headOffset = (headDots - targetW) / 2
        let dxDots = Int((offsetXmm * Double(dotsPerMm)).rounded())
        let dyDots = Int((offsetYmm * Double(dotsPerMm)).rounded())
        let maxOutH = targetH + max(0, dyDots)
        var packed = [UInt8](repeating: 0, count: maxOutH * bytesPerLine)
        var lastInkRow = targetH - 1

        for y in 0..<targetH {
            let dstY = y + dyDots
            guard dstY >= 0 && dstY < maxOutH else { continue }
            let rowBase = dstY * bytesPerLine
            let srcBase = y * targetW
            var rowHasInk = false
            for x in 0..<targetW {
                if grayPixels[srcBase + x] < threshold {
                    let dot = (mirror ? (targetW - 1 - x - dxDots) : (x + dxDots)) + headOffset
                    if dot >= 0 && dot < headDots {
                        packed[rowBase + (dot >> 3)] |= UInt8(1 << (dot & 7))
                        rowHasInk = true
                    }
                }
            }
            if rowHasInk && dstY > lastInkRow {
                lastInkRow = dstY
            }
        }
        let finalH = min(maxOutH, max(targetH, lastInkRow + 2))
        return Data(packed.prefix(finalH * bytesPerLine))
    }

    /// 构造 4096 字节带校验和的打印缓冲列表（对齐 `t5080.ts:buildT5080Buffers`）。
    static func buildPrintBuffers(lines: Data,
                                  bytesPerLine: Int = t50BytesPerLine,
                                  density: Int = 8,
                                  paperType: PaperType = .gap,
                                  printEnd: Bool = true) -> [Data] {
        let totalCols = lines.count / bytesPerLine
        let maxCols = max(1, maxBufData / bytesPerLine)
        let bufferCount = max(1, (totalCols + maxCols - 1) / maxCols)
        let clampedDensity = min(15, max(0, density))
        let lineBytes = [UInt8](lines)

        var buffers: [Data] = []
        buffers.reserveCapacity(bufferCount)

        for i in 0..<bufferCount {
            let isFirst = (i == 0)
            let isLast = (i == bufferCount - 1)
            let startCol = i * maxCols
            let cols = isLast ? max(0, totalCols - startCol) : maxCols

            var buf = [UInt8](repeating: 0, count: printBufSize)
            var b0: UInt8 = 0
            if isFirst { b0 |= 0x02 }
            if isLast { b0 |= 0x04 }
            if isLast && printEnd { b0 |= 0x08 }
            let b1 = UInt8(((Int(paperType.rawValue) << 6) | (clampedDensity << 2)) & 0xFF)

            buf[2] = b0
            buf[3] = b1
            buf[4] = UInt8(cols & 0xFF)
            buf[5] = UInt8((cols >> 8) & 0xFF)
            buf[6] = UInt8(bytesPerLine & 0xFF)
            buf[8] = 1   // leading margin
            buf[10] = 1

            let copyLen = cols * bytesPerLine
            let srcStart = startCol * bytesPerLine
            if copyLen > 0 && srcStart + copyLen <= lineBytes.count {
                for j in 0..<copyLen {
                    buf[printBufHeader + j] = lineBytes[srcStart + j]
                }
            }

            // 校验和：头字节 [2..<14] + 每满 256 字节块的最后一个字节
            let dataLen = copyLen + printBufHeader
            var sum: UInt32 = 0
            for j in 2..<14 { sum &+= UInt32(buf[j]) }
            let blocks256 = dataLen / 256
            if blocks256 > 0 {
                for k in 1...blocks256 {
                    sum &+= UInt32(buf[k * 256 - 1])
                }
            }
            buf[0] = UInt8(sum & 0xFF)
            buf[1] = UInt8((sum >> 8) & 0xFF)
            buffers.append(Data(buf))
        }
        return buffers
    }

    struct PrintJob {
        let chunks: [Data]
        let speed: UInt16
        let bufferCount: Int
    }

    /// 把打印缓冲分组用 LZMA1（8KB 字典、无结束标记）压缩成 ≤4096 字节块并计算蓝牙走纸速度。
    static func packJob(buffers: [Data], maxGroup: Int = 4) -> PrintJob {
        var chunks: [Data] = []
        var firstN = 0
        var i = 0
        while i < buffers.count {
            var n = min(maxGroup, buffers.count - i)
            var compressed = Data()
            while true {
                var joined = Data(capacity: n * printBufSize)
                for k in 0..<n { joined.append(buffers[i + k]) }
                compressed = SupvanLZMA.compressAlone(joined)
                if compressed.count <= maxCompressedBlock || n == 1 { break }
                n -= 1
            }
            if chunks.isEmpty { firstN = n }
            chunks.append(compressed)
            i += n
        }
        // BLE 吞吐量较稳的速度值：整页单块用 30，多块按块数保守给 15–25 避免打印头停顿出横纹
        let speed: UInt16 = firstN >= buffers.count ? 30 : UInt16(min(25, max(12, firstN * 6 + 3)))
        return PrintJob(chunks: chunks, speed: speed, bufferCount: buffers.count)
    }
}
