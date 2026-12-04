
import Foundation

// Run with swiftc ios/App/App/Supvan{Protocol,LZMA}.swift scripts/test-supvan.swift -o /tmp/test-supvan
// Then run /tmp/test-supvan.
@main
struct SupvanFixtures {
    static func main() {
        // Command and data frame fixtures from BeanCardTests/SupvanProtocolTests.swift.
        precondition(Array(SupvanProtocol.commandFrame(.inquirySta)) == [
            0x7E, 0x5A, 0x0C, 0x00, 0x10, 0x01, 0xAA, 0x11,
            0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00
        ])
        precondition(Array(SupvanProtocol.commandFrame(.nextFrmBulk, a: 512, b: 3)) == [
            0x7E, 0x5A, 0x0C, 0x00, 0x10, 0x01, 0xAA, 0x5C,
            0x06, 0x00, 0x00, 0x01, 0x00, 0x02, 0x03, 0x00
        ])
        let payload = Data((0..<620).map { UInt8($0 & 0xFF) })
        let frames = SupvanProtocol.dataFrames(for: payload)
        precondition(frames.count == 2)
        for (index, frame) in frames.enumerated() {
            precondition(frame.count == 512)
            precondition(Array(frame.prefix(8)) == [0x7E, 0x5A, 0xFC, 0x01, 0x10, 0x02, 0xAA, 0xBB])
            precondition(frame[10] == UInt8(index) && frame[11] == 2)
            let sum = frame.dropFirst(10).reduce(0) { $0 + Int($1) }
            precondition(Int(frame[8]) + 256 * Int(frame[9]) == sum)
        }
        precondition(frames[0][12..<512] == payload.prefix(500))
        precondition(frames[1][12..<132] == payload.dropFirst(500))
        precondition(frames[1][132..<512].allSatisfy { $0 == 0 })

        var status = Data(repeating: 0, count: 26)
        status[14] = 0x02
        status[16] = 0x40
        status[24] = UInt8(7800 & 0xFF)
        status[25] = UInt8(7800 >> 8)
        let parsed = SupvanProtocol.Status.parse(status)!
        precondition(parsed.printing && parsed.labelRWError && parsed.batteryBars == 3)
        precondition(parsed.blockingError(ignoreNoChip: false) != nil)
        precondition(parsed.blockingError(ignoreNoChip: true) == nil)
        status[16] = 0x08
        precondition(SupvanProtocol.Status.parse(status)?.blockingError(ignoreNoChip: true) != nil)

        let blank = Data(repeating: 0, count: 4096)
        let pattern = Data((0..<4096).map { index -> UInt8 in
            guard (6...38).contains(index % 48) else { return 0 }
            return UInt8((index / 48) % 3 == 0 ? (index * 37) & 0xFF : 0xAA)
        })
        for sample in [blank, pattern] {
            let compressed = SupvanLZMA.compressAlone(sample)
            precondition(Array(compressed.prefix(13)) == [0x5D, 0x00, 0x20, 0x00, 0x00, 0x00, 0x10, 0, 0, 0, 0, 0, 0])
            precondition(compressed.count < (sample == blank ? 100 : 4096))
            precondition(SupvanLZMA.decompressAlone(compressed) == sample)
        }

        var label = Data(repeating: 0, count: 40 * 240)
        label[0] = 0x80          // Leftmost dot in first row.
        label[2 * 40 + 39] = 1  // Rightmost dot in third row.
        let lines = SupvanProtocol.rasterize(label: label, width: 320, height: 240)!
        precondition(lines.count == 48 * 240)
        precondition(lines[43] == 0x80 && lines[2 * 48 + 4] == 1)
        precondition(lines.filter { $0 != 0 }.count == 2)
        precondition(SupvanProtocol.rasterize(label: label.dropLast(), width: 320, height: 240) == nil)
        let buffers = SupvanProtocol.buildPrintBuffers(lines: lines)
        precondition(buffers.count == 3 && buffers.allSatisfy { $0.count == 4096 })
        precondition(buffers.map { $0[2] } == [2, 0, 12])
        precondition(buffers.map { $0[4] } == [84, 84, 72])
        precondition(buffers.allSatisfy { $0[6] == 48 })
        let job = SupvanProtocol.packJob(buffers: buffers)
        precondition(job.chunks.allSatisfy { $0.count <= 4096 })
        let restored = job.chunks.reduce(into: Data()) { $0.append(SupvanLZMA.decompressAlone($1)!) }
        precondition(restored == buffers.reduce(into: Data()) { $0.append($1) })
        print("Supvan commands, frames, status, bitmap and compression fixtures passed")
    }
}
