import Foundation

/// 纯 Swift、零外部依赖的规范 LZMA1（`FORMAT_ALONE`）编解码器。
///
/// 严格匹配硕方 T50/T80 固件要求（参见 `supvan-cups/docs/PROTOCOL.md` 与 `labelibre/supvan/protocol.py`）：
/// - 13 字节头：`5D`（lc=3, lp=0, pb=2）+ `00 20 00 00`（8192 字节字典，LE）+ `u64 LE` 精确未压缩长度；
/// - 原始 LZMA1 区间编码流，**不写 End-of-Payload Marker（`endMarker = false`）**。
enum SupvanLZMA {

    static let lc = 3
    static let lp = 0
    static let pb = 2
    static let dictSize = 8192
    static let propsByte: UInt8 = 0x5D  // (pb * 5 + lp) * 9 + lc = 93

    private static let kNumBitModelTotalBits = 11
    private static let kBitModelTotal: UInt32 = 1 << 11
    private static let kNumMoveBits = 5
    private static let kTopValue: UInt32 = 1 << 24
    private static let kNumPosStates = 1 << 2 // 4
    private static let kNumStates = 12
    private static let kMatchMinLen = 2
    private static let kMatchMaxLen = 273

    // MARK: - 压缩（Encoder）

    static func compressAlone(_ input: Data) -> Data {
        let bytes = [UInt8](input)
        let n = bytes.count

        // 13 字节 LZMA-Alone 头
        var header = [UInt8](repeating: 0, count: 13)
        header[0] = propsByte
        var dictLE = UInt32(dictSize).littleEndian
        withUnsafeBytes(of: &dictLE) { ptr in
            for i in 0..<4 { header[1 + i] = ptr[i] }
        }
        var sizeLE = UInt64(n).littleEndian
        withUnsafeBytes(of: &sizeLE) { ptr in
            for i in 0..<8 { header[5 + i] = ptr[i] }
        }

        var rc = RangeEncoder()
        var isMatch = [UInt16](repeating: 1024, count: kNumStates << 4)
        var isRep = [UInt16](repeating: 1024, count: kNumStates)
        var isRepG0 = [UInt16](repeating: 1024, count: kNumStates)
        var isRepG1 = [UInt16](repeating: 1024, count: kNumStates)
        var isRepG2 = [UInt16](repeating: 1024, count: kNumStates)
        var isRep0Long = [UInt16](repeating: 1024, count: kNumStates << 4)
        var literalProbs = [UInt16](repeating: 1024, count: (1 << lc) * 0x300)
        var posSlotEncoder = [UInt16](repeating: 1024, count: 4 * 64)
        var posEncoders = [UInt16](repeating: 1024, count: 115)
        var posAlignEncoder = [UInt16](repeating: 1024, count: 16)
        var lenEnc = LenEncoder()
        var repLenEnc = LenEncoder()

        var state = 0
        var rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0

        // 轻量 2-byte 哈希链（针对热敏图大量 0x00 空白与 48 字节列重复非常高效）
        let hashSize = 4096
        var head = [Int](repeating: -1, count: hashSize)
        var prev = [Int](repeating: -1, count: max(1, n))

        @inline(__always)
        func hash2(_ pos: Int) -> Int {
            ((Int(bytes[pos]) << 4) ^ Int(bytes[pos + 1])) & (hashSize - 1)
        }

        @inline(__always)
        func insertHash(_ pos: Int) {
            guard pos + 1 < n else { return }
            let h = hash2(pos)
            prev[pos] = head[h]
            head[h] = pos
        }

        @inline(__always)
        func matchLen(at pos: Int, dist: Int, limit: Int) -> Int {
            let ref = pos - dist - 1
            if ref < 0 { return 0 }
            var l = 0
            while l < limit && bytes[ref + l] == bytes[pos + l] { l += 1 }
            return l
        }

        var pos = 0
        while pos < n {
            let posState = pos & (kNumPosStates - 1)
            let maxLen = min(kMatchMaxLen, n - pos)

            // 1) 检查 rep0..rep3 匹配
            var bestRepIdx = -1
            var bestRepLen = 0
            if pos > 0 {
                let reps = [rep0, rep1, rep2, rep3]
                for rIdx in 0..<4 {
                    let l = matchLen(at: pos, dist: reps[rIdx], limit: maxLen)
                    if l > bestRepLen {
                        bestRepLen = l
                        bestRepIdx = rIdx
                        if l == maxLen { break }
                    }
                }
            }

            // 2) 检查普通滑动窗口匹配（最多查 16 步哈希链，兼顾速度与压缩比）
            var bestLen = 0
            var bestDist = 0
            if maxLen >= 2 && bestRepLen < maxLen {
                let h = hash2(pos)
                var cur = head[h]
                var steps = 0
                while cur >= 0 && (pos - cur) <= dictSize && steps < 16 {
                    let dist = pos - cur - 1
                    let l = matchLen(at: pos, dist: dist, limit: maxLen)
                    if l > bestLen {
                        bestLen = l
                        bestDist = dist
                        if l == maxLen { break }
                    }
                    cur = prev[cur]
                    steps += 1
                }
            }

            // 决策：优先 rep0 单字节或 >=2 字节 rep，其次 >=3（或近距离 2 字节）普通匹配，否则字面量
            let useRep = (bestRepLen >= 2 && bestRepLen >= bestLen) || (bestRepIdx == 0 && bestRepLen == 1 && bestLen < 3)
            let useMatch = !useRep && (bestLen >= 3 || (bestLen == 2 && bestDist < 128))

            if useRep {
                let idx = (state << 4) + posState
                rc.encodeBit(&isMatch[idx], 1)
                rc.encodeBit(&isRep[state], 1)

                if bestRepIdx == 0 {
                    rc.encodeBit(&isRepG0[state], 0)
                    if bestRepLen == 1 {
                        rc.encodeBit(&isRep0Long[idx], 0)
                        state = state < 7 ? 9 : 11
                        insertHash(pos)
                        pos += 1
                        continue
                    } else {
                        rc.encodeBit(&isRep0Long[idx], 1)
                    }
                } else {
                    rc.encodeBit(&isRepG0[state], 1)
                    let dist: Int
                    if bestRepIdx == 1 {
                        rc.encodeBit(&isRepG1[state], 0)
                        dist = rep1
                    } else {
                        rc.encodeBit(&isRepG1[state], 1)
                        if bestRepIdx == 2 {
                            rc.encodeBit(&isRepG2[state], 0)
                            dist = rep2
                        } else {
                            rc.encodeBit(&isRepG2[state], 1)
                            dist = rep3
                            rep3 = rep2
                        }
                        rep2 = rep1
                    }
                    rep1 = rep0
                    rep0 = dist
                }

                repLenEnc.encode(&rc, len: bestRepLen - kMatchMinLen, posState: posState)
                state = state < 7 ? 8 : 11
                for k in 0..<bestRepLen { insertHash(pos + k) }
                pos += bestRepLen
            } else if useMatch {
                let idx = (state << 4) + posState
                rc.encodeBit(&isMatch[idx], 1)
                rc.encodeBit(&isRep[state], 0)

                lenEnc.encode(&rc, len: bestLen - kMatchMinLen, posState: posState)
                let lenToPosState = min(bestLen - kMatchMinLen, 3)
                let slot = getPosSlot(bestDist)
                encodeBitTree(&rc, probs: &posSlotEncoder, offset: lenToPosState * 64, numBits: 6, symbol: slot)

                if slot >= 4 {
                    let footerBits = (slot >> 1) - 1
                    let baseVal = (2 | (slot & 1)) << footerBits
                    let posReduced = bestDist - baseVal
                    if slot < 14 {
                        encodeReverseBitTree(&rc, probs: &posEncoders, offset: baseVal - slot, numBits: footerBits, symbol: posReduced)
                    } else {
                        rc.encodeDirectBits(UInt32(posReduced >> 4), numBits: footerBits - 4)
                        encodeReverseBitTree(&rc, probs: &posAlignEncoder, offset: 0, numBits: 4, symbol: posReduced & 0xF)
                    }
                }

                rep3 = rep2
                rep2 = rep1
                rep1 = rep0
                rep0 = bestDist
                state = state < 7 ? 7 : 10
                for k in 0..<bestLen { insertHash(pos + k) }
                pos += bestLen
            } else {
                // 字面量编码
                let idx = (state << 4) + posState
                rc.encodeBit(&isMatch[idx], 0)
                let prevByte: UInt8 = pos > 0 ? bytes[pos - 1] : 0
                let litContext = Int(prevByte >> (8 - lc))
                let litOffset = litContext * 0x300
                let curByte = Int(bytes[pos])

                if state < 7 {
                    var symbol = 1
                    for bitIdx in stride(from: 7, through: 0, by: -1) {
                        let bit = (curByte >> bitIdx) & 1
                        rc.encodeBit(&literalProbs[litOffset + symbol], bit)
                        symbol = (symbol << 1) | bit
                    }
                } else {
                    let matchByte = (pos - rep0 - 1 >= 0) ? Int(bytes[pos - rep0 - 1]) : 0
                    var symbol = 1
                    var same = true
                    for bitIdx in stride(from: 7, through: 0, by: -1) {
                        let bit = (curByte >> bitIdx) & 1
                        if same {
                            let matchBit = (matchByte >> bitIdx) & 1
                            rc.encodeBit(&literalProbs[litOffset + ((1 + matchBit) << 8) + symbol], bit)
                            if matchBit != bit { same = false }
                        } else {
                            rc.encodeBit(&literalProbs[litOffset + symbol], bit)
                        }
                        symbol = (symbol << 1) | bit
                    }
                }

                state = updateStateLiteral(state)
                insertHash(pos)
                pos += 1
            }
        }

        rc.flush()
        var out = Data(capacity: 13 + rc.output.count)
        out.append(contentsOf: header)
        out.append(contentsOf: rc.output)
        return out
    }

    // MARK: - 解码器（供 XCTest 逐字节验证编码正确性）

    static func decompressAlone(_ input: Data) -> Data? {
        guard input.count >= 18 else { return nil }
        let raw = [UInt8](input)
        guard raw[0] == propsByte else { return nil }

        var expectedSize: UInt64 = 0
        for i in 0..<8 {
            expectedSize |= UInt64(raw[5 + i]) << (i * 8)
        }
        guard expectedSize <= 1_048_576 else { return nil }
        let targetLen = Int(expectedSize)

        var rd = RangeDecoder(raw, startIndex: 13)
        var isMatch = [UInt16](repeating: 1024, count: kNumStates << 4)
        var isRep = [UInt16](repeating: 1024, count: kNumStates)
        var isRepG0 = [UInt16](repeating: 1024, count: kNumStates)
        var isRepG1 = [UInt16](repeating: 1024, count: kNumStates)
        var isRepG2 = [UInt16](repeating: 1024, count: kNumStates)
        var isRep0Long = [UInt16](repeating: 1024, count: kNumStates << 4)
        var literalProbs = [UInt16](repeating: 1024, count: (1 << lc) * 0x300)
        var posSlotDecoder = [UInt16](repeating: 1024, count: 4 * 64)
        var posDecoders = [UInt16](repeating: 1024, count: 115)
        var posAlignDecoder = [UInt16](repeating: 1024, count: 16)
        var lenDec = LenDecoder()
        var repLenDec = LenDecoder()

        var out = [UInt8]()
        out.reserveCapacity(targetLen)
        var state = 0
        var rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0

        while out.count < targetLen {
            let pos = out.count
            let posState = pos & (kNumPosStates - 1)
            let idx = (state << 4) + posState

            if rd.decodeBit(&isMatch[idx]) == 0 {
                let prevByte: UInt8 = pos > 0 ? out[pos - 1] : 0
                let litOffset = Int(prevByte >> (8 - lc)) * 0x300
                var symbol = 1
                if state < 7 {
                    while symbol < 0x100 {
                        symbol = (symbol << 1) | rd.decodeBit(&literalProbs[litOffset + symbol])
                    }
                } else {
                    let matchIdx = pos - rep0 - 1
                    guard matchIdx >= 0 else { return nil }
                    var matchByte = Int(out[matchIdx])
                    while symbol < 0x100 {
                        let matchBit = (matchByte >> 7) & 1
                        matchByte <<= 1
                        let bit = rd.decodeBit(&literalProbs[litOffset + ((1 + matchBit) << 8) + symbol])
                        symbol = (symbol << 1) | bit
                        if matchBit != bit {
                            while symbol < 0x100 {
                                symbol = (symbol << 1) | rd.decodeBit(&literalProbs[litOffset + symbol])
                            }
                            break
                        }
                    }
                }
                out.append(UInt8(symbol & 0xFF))
                state = updateStateLiteral(state)
            } else {
                var len: Int
                if rd.decodeBit(&isRep[state]) == 1 {
                    if rd.decodeBit(&isRepG0[state]) == 0 {
                        if rd.decodeBit(&isRep0Long[idx]) == 0 {
                            state = state < 7 ? 9 : 11
                            let src = pos - rep0 - 1
                            guard src >= 0 else { return nil }
                            out.append(out[src])
                            continue
                        }
                    } else {
                        let dist: Int
                        if rd.decodeBit(&isRepG1[state]) == 0 {
                            dist = rep1
                        } else {
                            if rd.decodeBit(&isRepG2[state]) == 0 {
                                dist = rep2
                            } else {
                                dist = rep3
                                rep3 = rep2
                            }
                            rep2 = rep1
                        }
                        rep1 = rep0
                        rep0 = dist
                    }
                    len = repLenDec.decode(&rd, posState: posState) + kMatchMinLen
                    state = state < 7 ? 8 : 11
                } else {
                    rep3 = rep2
                    rep2 = rep1
                    rep1 = rep0
                    len = lenDec.decode(&rd, posState: posState) + kMatchMinLen
                    state = state < 7 ? 7 : 10
                    let lenToPosState = min(len - kMatchMinLen, 3)
                    let slot = decodeBitTree(&rd, probs: &posSlotDecoder, offset: lenToPosState * 64, numBits: 6)
                    if slot < 4 {
                        rep0 = slot
                    } else {
                        let footerBits = (slot >> 1) - 1
                        var dist = (2 | (slot & 1)) << footerBits
                        if slot < 14 {
                            dist += decodeReverseBitTree(&rd, probs: &posDecoders, offset: dist - slot, numBits: footerBits)
                        } else {
                            dist += Int(rd.decodeDirectBits(footerBits - 4)) << 4
                            dist += decodeReverseBitTree(&rd, probs: &posAlignDecoder, offset: 0, numBits: 4)
                        }
                        rep0 = dist
                    }
                }

                for _ in 0..<len {
                    let src = out.count - rep0 - 1
                    guard src >= 0, out.count < targetLen else { return nil }
                    out.append(out[src])
                }
            }
        }
        return Data(out)
    }

    // MARK: - 内部原语

    private static func updateStateLiteral(_ s: Int) -> Int {
        if s < 4 { return 0 }
        if s < 10 { return s - 3 }
        return s - 6
    }

    private static func getPosSlot(_ pos: Int) -> Int {
        if pos < 4 { return pos }
        let bitLen = Int.bitWidth - pos.leadingZeroBitCount
        let high = bitLen - 1
        return (high << 1) + ((pos >> (high - 1)) & 1)
    }

    private static func encodeBitTree(_ rc: inout RangeEncoder, probs: inout [UInt16], offset: Int, numBits: Int, symbol: Int) {
        var m = 1
        for i in stride(from: numBits - 1, through: 0, by: -1) {
            let bit = (symbol >> i) & 1
            rc.encodeBit(&probs[offset + m], bit)
            m = (m << 1) | bit
        }
    }

    private static func encodeReverseBitTree(_ rc: inout RangeEncoder, probs: inout [UInt16], offset: Int, numBits: Int, symbol: Int) {
        var m = 1
        var s = symbol
        for _ in 0..<numBits {
            let bit = s & 1
            rc.encodeBit(&probs[offset + m], bit)
            m = (m << 1) | bit
            s >>= 1
        }
    }

    private static func decodeBitTree(_ rd: inout RangeDecoder, probs: inout [UInt16], offset: Int, numBits: Int) -> Int {
        var m = 1
        for _ in 0..<numBits {
            m = (m << 1) | rd.decodeBit(&probs[offset + m])
        }
        return m - (1 << numBits)
    }

    private static func decodeReverseBitTree(_ rd: inout RangeDecoder, probs: inout [UInt16], offset: Int, numBits: Int) -> Int {
        var m = 1
        var symbol = 0
        for i in 0..<numBits {
            let bit = rd.decodeBit(&probs[offset + m])
            m = (m << 1) | bit
            symbol |= bit << i
        }
        return symbol
    }

    private struct LenEncoder {
        var choice: UInt16 = 1024
        var choice2: UInt16 = 1024
        var low = [UInt16](repeating: 1024, count: kNumPosStates * 8)
        var mid = [UInt16](repeating: 1024, count: kNumPosStates * 8)
        var high = [UInt16](repeating: 1024, count: 256)

        mutating func encode(_ rc: inout RangeEncoder, len: Int, posState: Int) {
            if len < 8 {
                rc.encodeBit(&choice, 0)
                SupvanLZMA.encodeBitTree(&rc, probs: &low, offset: posState * 8, numBits: 3, symbol: len)
            } else if len < 16 {
                rc.encodeBit(&choice, 1)
                rc.encodeBit(&choice2, 0)
                SupvanLZMA.encodeBitTree(&rc, probs: &mid, offset: posState * 8, numBits: 3, symbol: len - 8)
            } else {
                rc.encodeBit(&choice, 1)
                rc.encodeBit(&choice2, 1)
                SupvanLZMA.encodeBitTree(&rc, probs: &high, offset: 0, numBits: 8, symbol: len - 16)
            }
        }
    }

    private struct LenDecoder {
        var choice: UInt16 = 1024
        var choice2: UInt16 = 1024
        var low = [UInt16](repeating: 1024, count: kNumPosStates * 8)
        var mid = [UInt16](repeating: 1024, count: kNumPosStates * 8)
        var high = [UInt16](repeating: 1024, count: 256)

        mutating func decode(_ rd: inout RangeDecoder, posState: Int) -> Int {
            if rd.decodeBit(&choice) == 0 {
                return SupvanLZMA.decodeBitTree(&rd, probs: &low, offset: posState * 8, numBits: 3)
            }
            if rd.decodeBit(&choice2) == 0 {
                return 8 + SupvanLZMA.decodeBitTree(&rd, probs: &mid, offset: posState * 8, numBits: 3)
            }
            return 16 + SupvanLZMA.decodeBitTree(&rd, probs: &high, offset: 0, numBits: 8)
        }
    }

    private struct RangeEncoder {
        var output: [UInt8] = []
        var low: UInt64 = 0
        var range: UInt32 = 0xFFFF_FFFF
        var cache: UInt8 = 0
        var cacheSize: Int = 1

        mutating func encodeBit(_ prob: inout UInt16, _ bit: Int) {
            let p = UInt32(prob)
            let newBound = (range >> kNumBitModelTotalBits) &* p
            if bit == 0 {
                range = newBound
                prob = UInt16(p + ((kBitModelTotal - p) >> kNumMoveBits))
            } else {
                low &+= UInt64(newBound)
                range &-= newBound
                prob = UInt16(p - (p >> kNumMoveBits))
            }
            if range < kTopValue {
                range <<= 8
                shiftLow()
            }
        }

        mutating func encodeDirectBits(_ value: UInt32, numBits: Int) {
            for i in stride(from: numBits - 1, through: 0, by: -1) {
                range >>= 1
                if ((value >> i) & 1) == 1 {
                    low &+= UInt64(range)
                }
                if range < kTopValue {
                    range <<= 8
                    shiftLow()
                }
            }
        }

        mutating func shiftLow() {
            if UInt32(low & 0xFFFF_FFFF) < 0xFF00_0000 || (low >> 32) != 0 {
                var temp = cache
                let carry = UInt8((low >> 32) & 0xFF)
                repeat {
                    output.append(temp &+ carry)
                    temp = 0xFF
                    cacheSize -= 1
                } while cacheSize > 0
                cache = UInt8((low >> 24) & 0xFF)
            }
            cacheSize += 1
            low = (low & 0x00FF_FFFF) << 8
        }

        mutating func flush() {
            for _ in 0..<5 { shiftLow() }
        }
    }

    private struct RangeDecoder {
        let data: [UInt8]
        var pos: Int
        var range: UInt32 = 0xFFFF_FFFF
        var code: UInt32 = 0

        init(_ data: [UInt8], startIndex: Int) {
            self.data = data
            self.pos = startIndex
            for _ in 0..<5 {
                code = (code << 8) | UInt32(readByte())
            }
        }

        mutating func readByte() -> UInt8 {
            guard pos < data.count else { return 0 }
            let b = data[pos]
            pos += 1
            return b
        }

        mutating func decodeBit(_ prob: inout UInt16) -> Int {
            let p = UInt32(prob)
            let bound = (range >> kNumBitModelTotalBits) &* p
            if code < bound {
                range = bound
                prob = UInt16(p + ((kBitModelTotal - p) >> kNumMoveBits))
                if range < kTopValue {
                    range <<= 8
                    code = (code << 8) | UInt32(readByte())
                }
                return 0
            } else {
                range &-= bound
                code &-= bound
                prob = UInt16(p - (p >> kNumMoveBits))
                if range < kTopValue {
                    range <<= 8
                    code = (code << 8) | UInt32(readByte())
                }
                return 1
            }
        }

        mutating func decodeDirectBits(_ numBits: Int) -> UInt32 {
            var res: UInt32 = 0
            for _ in 0..<numBits {
                range >>= 1
                code &-= range
                let t = 0 &- (code >> 31)
                code &+= range & t
                if range < kTopValue {
                    range <<= 8
                    code = (code << 8) | UInt32(readByte())
                }
                res = (res << 1) | (t &+ 1)
            }
            return res
        }
    }
}
