
import Capacitor
import CoreBluetooth
import Foundation
import OSLog
import UIKit

@objc(ThermalPrinterPlugin)
final class ThermalPrinterPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ThermalPrinterPlugin"
    let jsName = "ThermalPrinter"
    let pluginMethods: [CAPPluginMethod] = [
        "renderCard", "scan", "connect", "getConnection", "printLabel", "disconnect",
    ].map {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }

    @MainActor private lazy var printer = SupvanPrinterSession()
    private let logger = Logger(subsystem: "com.chu3.brewguide", category: "ThermalPrinter")

    @objc func scan(_ call: CAPPluginCall) {
        Task { @MainActor in
            logger.info("ThermalPrinter.scan invoked from Capacitor")
            do {
                call.resolve(["devices": try await printer.scan()])
            } catch {
                logger.error("Scan failed: \(error.localizedDescription, privacy: .public)")
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let id = call.getString("id").flatMap({ UUID(uuidString: $0) }) else {
                call.reject("请选择打印机")
                return
            }
            do {
                call.resolve(try await printer.connect(id))
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func getConnection(_ call: CAPPluginCall) {
        Task { @MainActor in
            if printer.isConnected {
                call.resolve(printer.connectionPayload())
            } else {
                call.resolve(["connected": false])
            }
        }
    }

    private func cardSpec(_ call: CAPPluginCall) -> CardSpec? {
        guard let fields = call.getObject("fields"),
              let template = call.getString("template").flatMap(CardTemplate.init(rawValue:)),
              let size = call.getString("size").flatMap(CardSize.init(rawValue:)) else { return nil }
        return CardSpec(fields: fields as [String: Any], style: CardStyle(template: template, size: size))
    }

    @objc func renderCard(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard #available(iOS 16.0, *) else { call.reject("豆卡模板需要 iOS 16 或更新版本"); return }
            guard let spec = cardSpec(call), let data = ThermalCardRenderer.render(spec)?.pngData() else {
                call.reject("豆卡预览渲染失败")
                return
            }
            call.resolve(["image": data.base64EncodedString()])
        }
    }

    @objc func printLabel(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard #available(iOS 16.0, *) else { call.reject("豆卡打印需要 iOS 16 或更新版本"); return }
            guard let spec = cardSpec(call),
                  let paper = call.getString("paper").flatMap(CardSize.init(rawValue:)), paper.isThermal else {
                call.reject("无法生成所选模板的热敏点阵")
                return
            }
            let density = min(15, max(1, Int(call.getDouble("density") ?? 8)))
            let paperType = SupvanProtocol.PaperType(rawValue: UInt8(call.getInt("paperType") ?? 1)) ?? .gap
            let ignoreNoChip = call.getBool("ignoreNoChip") ?? true
            let mirror = call.getBool("mirror") ?? true
            // 默认偏移沿用真机校准值（T50/T56 Pro 常见偏右偏上），前端始终显式传入持久化值
            let offsetXmm = call.getDouble("offsetXmm") ?? -2.0
            let offsetYmm = call.getDouble("offsetYmm") ?? 1.0

            guard let image = ThermalCardRenderer.renderForPrint(spec, paper: paper),
                  let lines = SupvanProtocol.rasterize(image: image,
                                                       widthMm: Int(paper.millimeters.width),
                                                       lengthMm: Int(paper.millimeters.height),
                                                       mirror: mirror,
                                                       offsetXmm: offsetXmm,
                                                       offsetYmm: offsetYmm) else {
                call.reject("无法生成所选模板的热敏点阵")
                return
            }
            do {
                try await printer.printSticker(lines: lines,
                                               density: density,
                                               paperType: paperType,
                                               ignoreNoChip: ignoreNoChip)
                call.resolve()
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        Task { @MainActor in
            printer.disconnect()
            call.resolve()
        }
    }
}

/// 硕方（SUPVAN）T50/T56/T80 系列 CoreBluetooth 会话，逐项对照原豆卡
/// `BeanCard/Print/SupvanBLEPrinter.swift` 移植：单 Central、CheckedContinuation
/// 等回包、握手查询状态与耗材、打印失败补发 stopPrint 且保持连接、完成轮询
/// 超时按正常结束（避免纸已出却报错）。
@MainActor
private final class SupvanPrinterSession: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {

    enum PrinterError: LocalizedError {
        case bluetoothUnavailable(String)
        case notConnected
        case serviceNotFound
        case timeout(String)
        case deviceError(String)
        case busy

        var errorDescription: String? {
            switch self {
            case .bluetoothUnavailable(let m): return m
            case .notConnected: return "请先连接硕方打印机"
            case .serviceNotFound: return "未找到硕方打印服务（请确认未选错蓝牙设备，且官方 App 未在后台占用）"
            case .timeout(let m): return m
            case .deviceError(let m): return m
            case .busy: return "蓝牙操作正在进行"
            }
        }
    }

    private struct DiscoveredDevice {
        let peripheral: CBPeripheral
        let name: String
        let rssi: Int
        let likelyPrinter: Bool
    }

    // 5 组硕方已知 GATT 服务（按 T50/T80 优先级排序）
    private struct ServiceSpec {
        let service: CBUUID
        let write: CBUUID
        let notify: CBUUID
        let notifyAlt: CBUUID?
    }

    private static let knownServices: [ServiceSpec] = [
        ServiceSpec(service: CBUUID(string: "0000e0ff-3c17-d293-8e48-14fe2e4da212"),
                    write: CBUUID(string: "0000ffe9-0000-1000-8000-00805f9b34fb"),
                    notify: CBUUID(string: "0000ffe1-0000-1000-8000-00805f9b34fb"),
                    notifyAlt: CBUUID(string: "0000ffea-0000-1000-8000-00805f9b34fb")),
        ServiceSpec(service: CBUUID(string: "0000a002-0000-1000-8000-00805f9b34fb"),
                    write: CBUUID(string: "0000c302-0000-1000-8000-00805f9b34fb"),
                    notify: CBUUID(string: "0000c305-0000-1000-8000-00805f9b34fb"),
                    notifyAlt: nil),
        ServiceSpec(service: CBUUID(string: "0000ff00-0000-1000-8000-00805f9b34fb"),
                    write: CBUUID(string: "0000ff02-0000-1000-8000-00805f9b34fb"),
                    notify: CBUUID(string: "0000ff01-0000-1000-8000-00805f9b34fb"),
                    notifyAlt: nil),
        ServiceSpec(service: CBUUID(string: "000018f0-0000-1000-8000-00805f9b34fb"),
                    write: CBUUID(string: "00002af1-0000-1000-8000-00805f9b34fb"),
                    notify: CBUUID(string: "00002af0-0000-1000-8000-00805f9b34fb"),
                    notifyAlt: nil),
        ServiceSpec(service: CBUUID(string: "0000fee7-0000-1000-8000-00805f9b34fb"),
                    write: CBUUID(string: "0000fec1-0000-1000-8000-00805f9b34fb"),
                    notify: CBUUID(string: "0000fec1-0000-1000-8000-00805f9b34fb"),
                    notifyAlt: nil),
    ]

    private static let maxWriteChunk = 128

    private var central: CBCentralManager?
    private var peripherals: [UUID: CBPeripheral] = [:]
    private var discovered: [DiscoveredDevice] = []
    private var activePeripheral: CBPeripheral?
    private var writeChar: CBCharacteristic?
    private var primaryNotify: CBCharacteristic?
    private var altNotify: CBCharacteristic?
    private var useWriteWithoutResponse = false

    // 接收缓冲与异步等待器（通知始终入缓冲，回包帧随时重组）
    private var rxBuffer = [UInt8]()
    private var connectContinuation: CheckedContinuation<Void, Error>?
    private var writeContinuation: CheckedContinuation<Void, Error>?
    private var cmdWaiter: (cmd: UInt8, cont: CheckedContinuation<Data, Error>)?

    private var lastStatus: SupvanProtocol.Status?
    private var lastMedia: SupvanProtocol.MediaInfo?
    private var operationInFlight = false

    var isConnected: Bool { activePeripheral != nil && writeChar != nil }

    var activeName: String { activePeripheral?.name ?? "硕方打印机" }

    func connectionPayload() -> [String: Any] {
        var payload: [String: Any] = ["connected": true, "name": activeName]
        if let bars = lastStatus?.batteryBars { payload["batteryBars"] = bars }
        if let media = lastMedia {
            payload["media"] = [
                "widthMm": media.widthMm,
                "lengthMm": media.lengthMm,
                "thirdParty": media.isThirdPartyOrBlank,
            ]
        }
        return payload
    }

    // MARK: - 扫描与连接

    private func looksLikeSupvanName(_ name: String) -> Bool {
        let upper = name.uppercased()
        return upper.hasPrefix("T0") || upper.hasPrefix("T5") || upper.hasPrefix("T8")
            || upper.hasPrefix("E1") || upper.contains("SUPVAN") || upper.contains("KATASYMBOL")
    }

    private func bluetoothStateHint(_ state: CBManagerState) -> String {
        switch state {
        case .poweredOff: return "手机蓝牙未开启"
        case .unauthorized: return "请在 iPhone 设置中允许 Brew Guide 使用蓝牙"
        case .unsupported: return "当前设备不支持低功耗蓝牙"
        default: return "蓝牙暂不可用"
        }
    }

    private func ensurePoweredOnCentral() async throws -> CBCentralManager {
        if central == nil {
            central = CBCentralManager(delegate: self, queue: .main)
        }
        guard let manager = central else {
            throw PrinterError.bluetoothUnavailable("蓝牙初始化失败")
        }
        let deadline = ProcessInfo.processInfo.systemUptime + 5
        while manager.state != .poweredOn {
            switch manager.state {
            case .poweredOff, .unauthorized, .unsupported:
                throw PrinterError.bluetoothUnavailable(bluetoothStateHint(manager.state))
            default:
                guard ProcessInfo.processInfo.systemUptime < deadline else {
                    throw PrinterError.timeout("等待蓝牙初始化超时")
                }
                try await Task.sleep(nanoseconds: 100_000_000)
            }
        }
        return manager
    }

    /// 扫描附近 BLE 设备：不按名称过滤（硕方广播名不固定），
    /// 找到疑似硕方设备后提前结束，最迟 8 秒返回完整列表。
    func scan() async throws -> [[String: Any]] {
        let manager = try await ensurePoweredOnCentral()
        discovered.removeAll()
        peripherals.removeAll()
        manager.scanForPeripherals(withServices: nil,
                                   options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        // 扫描不打断已有连接；结束后只停扫描
        defer { if manager.isScanning { manager.stopScan() } }

        let start = ProcessInfo.processInfo.systemUptime
        let minimumLikelyWait: TimeInterval = 3
        let totalWindow: TimeInterval = 8
        while true {
            let elapsed = ProcessInfo.processInfo.systemUptime - start
            if elapsed >= totalWindow { break }
            if elapsed >= minimumLikelyWait && discovered.contains(where: \.likelyPrinter) { break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        return discovered
            .sorted {
                if $0.likelyPrinter != $1.likelyPrinter { return $0.likelyPrinter }
                return $0.rssi > $1.rssi
            }
            .map {
                ["id": $0.peripheral.identifier.uuidString, "name": $0.name,
                 "rssi": $0.rssi, "likelyPrinter": $0.likelyPrinter]
            }
    }

    func connect(_ id: UUID) async throws -> [String: Any] {
        let manager = try await ensurePoweredOnCentral()
        guard let device = peripherals[id] else {
            throw PrinterError.deviceError("请重新搜索并选择打印机")
        }
        guard !operationInFlight else { throw PrinterError.busy }
        operationInFlight = true
        defer { operationInFlight = false }

        stopScanIfNeeded(manager)
        rxBuffer.removeAll()
        writeChar = nil
        primaryNotify = nil
        altNotify = nil
        activePeripheral = device
        device.delegate = self

        try await raceTimeout(20, PrinterError.timeout("连接打印机超时")) {
            try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
                self.connectContinuation = cont
                manager.connect(device, options: nil)
            }
        }

        // 握手：查询状态最多重试 4 次等待链路稳定，失败说明选错了设备
        var status: SupvanProtocol.Status?
        for attempt in 1...4 {
            do {
                let reply = try await sendCommand(.inquirySta, timeout: 2)
                if let parsed = SupvanProtocol.Status.parse(reply) {
                    status = parsed
                    break
                }
            } catch {
                if attempt == 4 {
                    throw PrinterError.deviceError("连接后未收到打印机回包，请确认选择的是硕方打印机")
                }
                try? await Task.sleep(nanoseconds: 250_000_000)
            }
        }
        lastStatus = status
        if let mediaReply = try? await sendCommand(.returnMat, timeout: 3) {
            lastMedia = SupvanProtocol.MediaInfo.parse(mediaReply)
        }
        return connectionPayload()
    }

    func disconnect() {
        if let peripheral = activePeripheral, let central {
            central.cancelPeripheralConnection(peripheral)
        }
        cleanupConnection()
    }

    // MARK: - 打印作业（对照原版 printSticker 的时序与重试）

    func printSticker(lines: Data,
                      density: Int,
                      paperType: SupvanProtocol.PaperType,
                      ignoreNoChip: Bool) async throws {
        guard activePeripheral != nil, writeChar != nil else { throw PrinterError.notConnected }
        guard !operationInFlight else { throw PrinterError.busy }
        operationInFlight = true
        defer { operationInFlight = false }

        let buffers = SupvanProtocol.buildPrintBuffers(lines: lines,
                                                       bytesPerLine: SupvanProtocol.t50BytesPerLine,
                                                       density: density,
                                                       paperType: paperType,
                                                       printEnd: true)
        let job = SupvanProtocol.packJob(buffers: buffers, maxGroup: 4)

        do {
            // 1. CHECK_DEVICE + 等待就绪
            _ = try await sendCommand(.checkDevice, timeout: 4)
            var status = try await pollStatus(attempts: 40, intervalMs: 100, ignoreNoChip: ignoreNoChip) {
                !$0.busy && !$0.printing
            }
            lastStatus = status

            // 2. START_PRINT + 等待进入打印态
            _ = try await sendCommand(.startPrint, timeout: 4)
            status = try await pollStatus(attempts: 50, intervalMs: 100, ignoreNoChip: ignoreNoChip) { $0.printing }
            lastStatus = status

            // 3. 逐块发送 LZMA 数据
            for chunk in job.chunks {
                _ = try await pollStatus(attempts: 250, intervalMs: 20, ignoreNoChip: ignoreNoChip) { !$0.bufferFull }
                let frames = SupvanProtocol.dataFrames(for: chunk)
                _ = try await sendCommand(.nextFrmBulk,
                                          a: UInt16(SupvanProtocol.dataFrameSize),
                                          b: UInt16(frames.count),
                                          timeout: 4)
                for frame in frames { try await writeBytes(frame) }
                try await Task.sleep(nanoseconds: 20_000_000)

                // BUF_FULL 偶尔无回包（尤其尾块），记录后继续等待出纸
                do {
                    _ = try await sendCommand(.bufFull, a: UInt16(chunk.count), b: job.speed, timeout: 3)
                } catch {
                    // 部分固件省略最后一块的应答，靠完成轮询收尾
                }
            }

            // 4. 等待出纸完成；轮询超时按原版处理为正常结束，避免纸已出却报错
            for _ in 0..<240 {
                try await Task.sleep(nanoseconds: 100_000_000)
                let reply = try await sendCommand(.inquirySta, timeout: 3)
                if let s = SupvanProtocol.Status.parse(reply) {
                    lastStatus = s
                    if let err = s.blockingError(ignoreNoChip: ignoreNoChip) {
                        throw PrinterError.deviceError(err)
                    }
                    if !s.printing && !s.busy { return }
                }
            }
        } catch {
            // 中断当前作业但不主动断连：用户可排查后直接重打
            _ = try? await sendCommand(.stopPrint, timeout: 1.5)
            throw error
        }
    }

    // MARK: - 底层指令与分片传输

    private func pollStatus(attempts: Int,
                            intervalMs: UInt64,
                            ignoreNoChip: Bool,
                            condition: (SupvanProtocol.Status) -> Bool) async throws -> SupvanProtocol.Status {
        for _ in 0..<attempts {
            let reply = try await sendCommand(.inquirySta, timeout: 3)
            if let status = SupvanProtocol.Status.parse(reply) {
                lastStatus = status
                if let err = status.blockingError(ignoreNoChip: ignoreNoChip) {
                    throw PrinterError.deviceError(err)
                }
                if condition(status) { return status }
            }
            try await Task.sleep(nanoseconds: intervalMs * 1_000_000)
        }
        throw PrinterError.timeout("等待打印机就绪超时")
    }

    /// 超时竞速：body 先完成则返回其结果，否则抛出 timeoutError。
    private func raceTimeout<T>(_ seconds: TimeInterval,
                                _ timeoutError: Error,
                                _ body: @escaping @MainActor () async throws -> T) async throws -> T {
        try await withThrowingTaskGroup(of: T.self) { group in
            group.addTask { @MainActor in try await body() }
            group.addTask { @MainActor in
                try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
                throw timeoutError
            }
            guard let first = try await group.next() else {
                throw PrinterError.timeout("蓝牙操作超时")
            }
            group.cancelAll()
            return first
        }
    }

    private func sendCommand(_ cmd: SupvanProtocol.Opcode,
                             a: UInt16 = 0,
                             b: UInt16 = 0,
                             timeout: TimeInterval = 4) async throws -> Data {
        guard activePeripheral != nil, writeChar != nil else { throw PrinterError.notConnected }
        let frame = SupvanProtocol.commandFrame(cmd, a: a, b: b)
        rxBuffer.removeAll()
        do {
            return try await raceTimeout(
                timeout,
                PrinterError.timeout("指令 0x\(String(format: "%02X", cmd.rawValue)) 超时无响应")
            ) {
                try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Data, Error>) in
                    self.cmdWaiter = (cmd.rawValue, cont)
                    Task { @MainActor in
                        do {
                            try await self.writeBytes(frame)
                        } catch {
                            if let waiter = self.cmdWaiter, waiter.cmd == cmd.rawValue {
                                self.cmdWaiter = nil
                                waiter.cont.resume(throwing: error)
                            }
                        }
                    }
                }
            }
        } catch {
            // 超时竞速输掉时释放仍挂起的等待器，避免悬挂
            if let waiter = cmdWaiter, waiter.cmd == cmd.rawValue {
                cmdWaiter = nil
                waiter.cont.resume(throwing: error)
            }
            throw error
        }
    }

    private func writeBytes(_ data: Data) async throws {
        guard let peripheral = activePeripheral, let char = writeChar else {
            throw PrinterError.notConnected
        }
        var offset = 0
        while offset < data.count {
            let end = min(data.count, offset + Self.maxWriteChunk)
            let slice = data.subdata(in: offset..<end)
            if useWriteWithoutResponse {
                peripheral.writeValue(slice, for: char, type: .withoutResponse)
                try await Task.sleep(nanoseconds: 10_000_000)
            } else {
                try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
                    self.writeContinuation = cont
                    peripheral.writeValue(slice, for: char, type: .withResponse)
                }
                try await Task.sleep(nanoseconds: 8_000_000)
            }
            offset = end
        }
    }

    private func stopScanIfNeeded(_ manager: CBCentralManager) {
        if manager.isScanning { manager.stopScan() }
    }

    private func cleanupConnection() {
        activePeripheral = nil
        writeChar = nil
        primaryNotify = nil
        altNotify = nil
        rxBuffer.removeAll()
        if let cont = connectContinuation {
            connectContinuation = nil
            cont.resume(throwing: PrinterError.notConnected)
        }
        if let cont = writeContinuation {
            writeContinuation = nil
            cont.resume(throwing: PrinterError.notConnected)
        }
        if let waiter = cmdWaiter {
            cmdWaiter = nil
            waiter.cont.resume(throwing: PrinterError.notConnected)
        }
    }

    private func finishConnect(error: Error?) {
        guard let cont = connectContinuation else { return }
        connectContinuation = nil
        if let error { cont.resume(throwing: error) } else { cont.resume() }
    }

    // MARK: - 接收帧重组

    private func ingestNotification(_ chunk: Data) {
        rxBuffer.append(contentsOf: [UInt8](chunk))
        while rxBuffer.count >= 4 {
            guard let magicIdx = findMagic(in: rxBuffer) else {
                rxBuffer.removeAll()
                return
            }
            if magicIdx > 0 { rxBuffer.removeFirst(magicIdx) }
            guard rxBuffer.count >= 4 else { return }

            let payloadLen = Int(rxBuffer[2]) | (Int(rxBuffer[3]) << 8)
            let total = payloadLen + 4
            if total < 8 || total > 2048 {
                rxBuffer.removeFirst(2)
                continue
            }
            guard rxBuffer.count >= total else { return }

            let frame = Data(rxBuffer.prefix(total))
            rxBuffer.removeFirst(total)

            if let waiter = cmdWaiter, frame.count > 7, frame[7] == waiter.cmd {
                cmdWaiter = nil
                waiter.cont.resume(returning: frame)
            }
        }
    }

    private func findMagic(in data: [UInt8]) -> Int? {
        guard data.count >= 2 else { return nil }
        for i in 0..<(data.count - 1) where data[i] == 0x7E && data[i + 1] == 0x5A {
            return i
        }
        return nil
    }

    // MARK: - CoreBluetooth 回调

    nonisolated func centralManagerDidUpdateState(_ central: CBCentralManager) {
        // 电源状态由 ensurePoweredOnCentral 主动轮询处理
    }

    nonisolated func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                                    advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let localName = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name ?? ""
        guard !localName.isEmpty else { return }
        guard advertisementData[CBAdvertisementDataIsConnectable] as? Bool != false else { return }
        Task { @MainActor in
            peripherals[peripheral.identifier] = peripheral
            let item = DiscoveredDevice(peripheral: peripheral, name: localName,
                                        rssi: RSSI.intValue, likelyPrinter: looksLikeSupvanName(localName))
            if let index = discovered.firstIndex(where: { $0.peripheral.identifier == peripheral.identifier }) {
                discovered[index] = item
            } else {
                discovered.append(item)
            }
        }
    }

    nonisolated func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        Task { @MainActor in
            guard peripheral === activePeripheral else { return }
            peripheral.discoverServices(nil)
        }
    }

    nonisolated func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        Task { @MainActor in
            guard peripheral === activePeripheral else { return }
            finishConnect(error: error ?? PrinterError.deviceError("蓝牙连接失败"))
            cleanupConnection()
        }
    }

    nonisolated func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        Task { @MainActor in
            guard peripheral === activePeripheral else { return }
            cleanupConnection()
        }
    }

    nonisolated func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        Task { @MainActor in
            guard peripheral === activePeripheral else { return }
            if let error {
                finishConnect(error: error)
                return
            }
            for spec in Self.knownServices {
                if let matched = peripheral.services?.first(where: { $0.uuid == spec.service }) {
                    peripheral.discoverCharacteristics(nil, for: matched)
                    return
                }
            }
            finishConnect(error: PrinterError.serviceNotFound)
        }
    }

    nonisolated func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        Task { @MainActor in
            guard peripheral === activePeripheral else { return }
            if let error {
                finishConnect(error: error)
                return
            }
            guard let spec = Self.knownServices.first(where: { $0.service == service.uuid }) else { return }
            let chars = service.characteristics ?? []
            guard let write = chars.first(where: {
                $0.uuid == spec.write && ($0.properties.contains(.write) || $0.properties.contains(.writeWithoutResponse))
            }), let notify = chars.first(where: {
                $0.uuid == spec.notify && ($0.properties.contains(.notify) || $0.properties.contains(.indicate))
            }) else {
                finishConnect(error: PrinterError.serviceNotFound)
                return
            }
            writeChar = write
            primaryNotify = notify
            useWriteWithoutResponse = !write.properties.contains(.write) && write.properties.contains(.writeWithoutResponse)
            altNotify = spec.notifyAlt.flatMap { altUUID in chars.first(where: { $0.uuid == altUUID }) }
            peripheral.setNotifyValue(true, for: notify)
            if let alt = altNotify { peripheral.setNotifyValue(true, for: alt) }
            // 连接在主回包特征订阅确认后完成（见 didUpdateNotificationStateFor）
        }
    }

    nonisolated func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        Task { @MainActor in
            guard peripheral === activePeripheral, characteristic === primaryNotify else { return }
            if error != nil || !characteristic.isNotifying {
                finishConnect(error: error ?? PrinterError.deviceError("无法订阅硕方回包"))
            } else {
                finishConnect(error: nil)
            }
        }
    }

    nonisolated func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil || characteristic === writeChar else { return }
        Task { @MainActor in
            guard peripheral === activePeripheral, characteristic === writeChar else { return }
            if let cont = writeContinuation {
                writeContinuation = nil
                if let error { cont.resume(throwing: error) } else { cont.resume() }
            }
        }
    }

    nonisolated func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil, let value = characteristic.value, !value.isEmpty else { return }
        Task { @MainActor in
            guard peripheral === activePeripheral else { return }
            ingestNotification(value)
        }
    }
}
