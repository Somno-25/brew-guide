
import Capacitor
import CoreBluetooth
import Foundation
import OSLog
import UIKit

@objc(ThermalPrinterPlugin)
final class ThermalPrinterPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ThermalPrinterPlugin"
    let jsName = "ThermalPrinter"
    let pluginMethods: [CAPPluginMethod] = ["renderCard", "scan", "connect", "printLabel", "disconnect"].map {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }

    @MainActor private lazy var printer = SupvanPrinterSession()
    private let logger = Logger(subsystem: "com.chu3.brewguide", category: "ThermalPrinter")

    @objc func scan(_ call: CAPPluginCall) {
        Task { @MainActor in
            logger.info("ThermalPrinter.scan invoked from Capacitor")
            do { call.resolve(["devices": try await printer.scan()]) }
            catch {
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
                try await printer.connect(id)
                call.resolve()
            } catch { call.reject(error.localizedDescription) }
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
                  let paper = call.getString("paper").flatMap(CardSize.init(rawValue:)), paper.isThermal,
                  let image = ThermalCardRenderer.renderForPrint(spec, paper: paper),
                  let lines = SupvanProtocol.rasterize(image: image, widthMm: Int(paper.millimeters.width),
                                                       lengthMm: Int(paper.millimeters.height)) else {
                call.reject("无法生成所选模板的热敏点阵")
                return
            }
            do {
                try await printer.printLabel(lines, ignoreNoChip: call.getBool("ignoreNoChip") ?? false)
                call.resolve()
            } catch { call.reject(error.localizedDescription) }
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        Task { @MainActor in
            printer.disconnect()
            call.resolve()
        }
    }
}

@MainActor
private final class SupvanPrinterSession: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    private struct PrinterError: LocalizedError {
        let message: String
        init(_ message: String) { self.message = message }
        var errorDescription: String? { message }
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

    private func looksLikeSupvanName(_ name: String) -> Bool {
        let upper = name.uppercased()
        return upper.hasPrefix("T0") || upper.hasPrefix("T5") || upper.hasPrefix("T8")
            || upper.hasPrefix("E1") || upper.contains("SUPVAN") || upper.contains("KATASYMBOL")
    }

    private var central: CBCentralManager?
    private struct DiscoveredDevice {
        let peripheral: CBPeripheral
        let name: String
        let rssi: Int
        let likelyPrinter: Bool
    }

    private var devices: [DiscoveredDevice] = []
    private var pendingScan = false
    private var peripheral: CBPeripheral?
    private var writeCharacteristic: CBCharacteristic?
    private var notifications: [CBCharacteristic] = []
    private var connectionReady = false
    private var operating = false
    private var linkError: Error?
    private var writeResult: Result<Void, Error>?
    private var expectedReply: SupvanProtocol.Opcode?
    private var reply: Data?
    private var incoming: [CBUUID: [UInt8]] = [:]

    private func begin() throws {
        guard !operating else { throw PrinterError("蓝牙操作正在进行") }
        operating = true
    }

    func disconnect() {
        stopScan()
        if let peripheral { central?.cancelPeripheralConnection(peripheral) }
        peripheral?.delegate = nil
        central?.delegate = nil
        central = nil
        devices.removeAll()
        peripheral = nil
        writeCharacteristic = nil
        notifications.removeAll()
        connectionReady = false
        writeResult = nil
        expectedReply = nil
        reply = nil
        incoming.removeAll()
        linkError = PrinterError("蓝牙操作已取消或连接已断开")
    }

    private func wait<T>(_ seconds: TimeInterval, _ timeout: Error, until value: () -> T?) async throws -> T {
        let deadline = ProcessInfo.processInfo.systemUptime + seconds
        while true {
            if let linkError { throw linkError }
            if let result = value() { return result }
            guard ProcessInfo.processInfo.systemUptime < deadline else { throw timeout }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
    }

    func scan() async throws -> [[String: Any]] {
        try begin()
        defer { operating = false }
        disconnect()
        linkError = nil
        let manager = CBCentralManager(delegate: self, queue: .main)
        central = manager
        do {
            startScan(manager)
            defer { stopScan() }
            let _: Bool = try await wait(15, PrinterError("等待蓝牙授权或初始化超时")) {
                manager.isScanning ? true : nil
            }
            let deadline = ProcessInfo.processInfo.systemUptime + 8
            let _: Bool = try await wait(9, PrinterError("扫描超时")) {
                ProcessInfo.processInfo.systemUptime >= deadline ? true : nil
            }
            return devices.sorted {
                if $0.likelyPrinter != $1.likelyPrinter { return $0.likelyPrinter }
                return $0.rssi > $1.rssi
            }.map {
                ["id": $0.peripheral.identifier.uuidString, "name": $0.name,
                 "rssi": $0.rssi, "likelyPrinter": $0.likelyPrinter]
            }
        } catch {
            disconnect()
            throw error
        }
    }

    func connect(_ id: UUID) async throws {
        guard let central, let device = devices.first(where: { $0.peripheral.identifier == id })?.peripheral, peripheral == nil else {
            throw PrinterError("请重新搜索并选择打印机")
        }
        try begin()
        defer { operating = false }
        peripheral = device
        device.delegate = self
        central.connect(device, options: nil)
        do {
            let _: Bool = try await wait(12, PrinterError("连接或订阅打印机超时")) { connectionReady ? true : nil }
            _ = try await status()
        } catch {
            disconnect()
            throw error
        }
    }

    func printLabel(_ lines: Data, ignoreNoChip: Bool) async throws {
        guard connectionReady else { throw PrinterError("请先连接打印机") }
        try begin()
        defer { operating = false }
        var started = false
        do {
            let job = SupvanProtocol.packJob(buffers: SupvanProtocol.buildPrintBuffers(lines: lines))
            guard job.chunks.allSatisfy({ $0.count <= SupvanProtocol.maxCompressedBlock }) else {
                throw PrinterError("标签点阵压缩块超出打印机容量")
            }
            _ = try await command(.checkDevice)
            _ = try await pollStatus(5, ignoreNoChip: ignoreNoChip) { !$0.busy && !$0.printing }
            started = true
            _ = try await command(.startPrint)
            let initial = try await pollStatus(6, ignoreNoChip: ignoreNoChip) { $0.printing }
            for (index, chunk) in job.chunks.enumerated() {
                _ = try await pollStatus(6, ignoreNoChip: ignoreNoChip) { !$0.bufferFull }
                let frames = SupvanProtocol.dataFrames(for: chunk)
                _ = try await command(.nextFrmBulk, a: UInt16(SupvanProtocol.dataFrameSize), b: UInt16(frames.count))
                for frame in frames { try await write(frame) }
                try await Task.sleep(nanoseconds: 20_000_000)
                do {
                    _ = try await command(.bufFull, a: UInt16(chunk.count), b: job.speed)
                } catch is ReplyTimeout where index == job.chunks.count - 1 {
                    // Some firmware omits the final acknowledgement. Require page confirmation below.
                }
            }
            _ = try await pollStatus(25, ignoreNoChip: ignoreNoChip) {
                !$0.printing && !$0.busy && $0.pagesPrinted == (initial.pagesPrinted + 1) % 65_536
            }
        } catch {
            disconnect()
            if started {
                throw PrinterError("打印结果未知，请先检查是否已出纸。\n\(error.localizedDescription)")
            }
            throw error
        }
    }

    private func status() async throws -> SupvanProtocol.Status {
        guard let status = SupvanProtocol.Status.parse(try await command(.inquirySta)) else {
            throw PrinterError("打印机状态回包无效")
        }
        return status
    }

    private func pollStatus(_ seconds: TimeInterval, ignoreNoChip: Bool,
                            until ready: (SupvanProtocol.Status) -> Bool) async throws -> SupvanProtocol.Status {
        let deadline = ProcessInfo.processInfo.systemUptime + seconds
        repeat {
            let current = try await status()
            if let message = current.blockingError(ignoreNoChip: ignoreNoChip) { throw PrinterError(message) }
            if ready(current) { return current }
            try await Task.sleep(nanoseconds: 100_000_000)
        } while ProcessInfo.processInfo.systemUptime < deadline
        throw PrinterError("等待打印机状态超时")
    }

    private struct ReplyTimeout: LocalizedError {
        var errorDescription: String? { "等待打印机回包超时" }
    }

    private func command(_ opcode: SupvanProtocol.Opcode, a: UInt16 = 0, b: UInt16 = 0) async throws -> Data {
        incoming.removeAll()
        expectedReply = opcode
        reply = nil
        defer { expectedReply = nil; reply = nil }
        try await write(SupvanProtocol.commandFrame(opcode, a: a, b: b))
        return try await wait(4, ReplyTimeout()) { reply }
    }

    private func write(_ data: Data) async throws {
        guard let peripheral, let characteristic = writeCharacteristic else { throw PrinterError("打印机已断开") }
        let type: CBCharacteristicWriteType = characteristic.properties.contains(.write) ? .withResponse : .withoutResponse
        let size = min(128, peripheral.maximumWriteValueLength(for: type))
        guard size > 0 else { throw PrinterError("打印机写入长度无效") }
        for offset in stride(from: 0, to: data.count, by: size) {
            if let linkError { throw linkError }
            let chunk = data.subdata(in: offset..<min(offset + size, data.count))
            if type == .withoutResponse {
                let _: Bool = try await wait(3, PrinterError("蓝牙流控超时")) { peripheral.canSendWriteWithoutResponse ? true : nil }
                if let linkError { throw linkError }
                peripheral.writeValue(chunk, for: characteristic, type: type)
            } else {
                writeResult = nil
                peripheral.writeValue(chunk, for: characteristic, type: type)
                let result = try await wait(3, PrinterError("蓝牙写入超时")) { writeResult }
                try result.get()
            }
            try await Task.sleep(nanoseconds: 10_000_000)
        }
    }

    private func startScan(_ manager: CBCentralManager) {
        if manager.state == .poweredOn {
            beginScanNow(manager)
        } else if manager.state == .unknown || manager.state == .resetting {
            pendingScan = true
        } else {
            centralManagerDidUpdateState(manager)
        }
    }

    private func beginScanNow(_ manager: CBCentralManager) {
        pendingScan = false
        manager.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
    }

    private func stopScan() {
        pendingScan = false
        central?.stopScan()
    }

    func centralManagerDidUpdateState(_ manager: CBCentralManager) {
        guard manager === central else { return }
        switch manager.state {
        case .poweredOn:
            if pendingScan { beginScanNow(manager) }
        case .unknown, .resetting: break
        case .poweredOff: linkError = PrinterError("手机蓝牙未开启")
        case .unauthorized: linkError = PrinterError("请在 iPhone 设置中允许 Brew Guide 使用蓝牙")
        case .unsupported: linkError = PrinterError("当前设备不支持低功耗蓝牙")
        default: linkError = PrinterError("蓝牙暂不可用")
        }
    }

    func centralManager(_ manager: CBCentralManager, didDiscover device: CBPeripheral,
                        advertisementData: [String: Any], rssi: NSNumber) {
        guard manager === central, manager.isScanning,
              advertisementData[CBAdvertisementDataIsConnectable] as? Bool != false else { return }
        let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? device.name ?? ""
        let item = DiscoveredDevice(peripheral: device, name: name,
                                    rssi: rssi.intValue, likelyPrinter: looksLikeSupvanName(name))
        if let index = devices.firstIndex(where: { $0.peripheral.identifier == device.identifier }) {
            devices[index] = item
        } else {
            devices.append(item)
        }
    }

    func centralManager(_ manager: CBCentralManager, didConnect device: CBPeripheral) {
        guard manager === central, device === peripheral else { return }
        device.discoverServices(nil)
    }

    func centralManager(_ manager: CBCentralManager, didFailToConnect device: CBPeripheral, error: Error?) {
        guard manager === central, device === peripheral else { return }
        linkError = error ?? PrinterError("蓝牙连接失败")
    }

    func centralManager(_ manager: CBCentralManager, didDisconnectPeripheral device: CBPeripheral, error: Error?) {
        guard manager === central, device === peripheral else { return }
        disconnect()
        linkError = error ?? PrinterError("打印机已断开")
    }

    func peripheral(_ device: CBPeripheral, didDiscoverServices error: Error?) {
        guard device === peripheral else { return }
        guard error == nil, let service = Self.knownServices.lazy.compactMap({ spec in
            device.services?.first { $0.uuid == spec.service }
        }).first else {
            linkError = error ?? PrinterError("未找到硕方打印服务")
            return
        }
        device.discoverCharacteristics(nil, for: service)
    }

    func peripheral(_ device: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard device === peripheral else { return }
        guard error == nil, let spec = Self.knownServices.first(where: { service.uuid == $0.service }),
              let write = service.characteristics?.first(where: {
                  $0.uuid == spec.write && ($0.properties.contains(.write) || $0.properties.contains(.writeWithoutResponse))
              }) else {
            linkError = error ?? PrinterError("未找到可写的硕方打印特征")
            return
        }
        notifications = (service.characteristics ?? []).filter { characteristic in
            let supported = characteristic.properties.contains(.notify) || characteristic.properties.contains(.indicate)
            let alternate = characteristic.uuid == spec.notifyAlt
            return supported && (characteristic.uuid == spec.notify || alternate)
        }
        guard !notifications.isEmpty else {
            linkError = PrinterError("未找到硕方回包特征")
            return
        }
        writeCharacteristic = write
        for characteristic in notifications { device.setNotifyValue(true, for: characteristic) }
    }

    func peripheral(_ device: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        guard device === peripheral else { return }
        if characteristic.isNotifying && error == nil { connectionReady = true }
        else if notifications.count == 1 { linkError = error ?? PrinterError("无法订阅硕方回包") }
    }

    func peripheral(_ device: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        guard device === peripheral, characteristic === writeCharacteristic else { return }
        writeResult = error.map { .failure($0) } ?? .success(())
    }

    func peripheral(_ device: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard device === peripheral, error == nil, let data = characteristic.value,
              expectedReply != nil else { return }
        let uuid = characteristic.uuid
        var bytes = incoming.removeValue(forKey: uuid) ?? []
        bytes.append(contentsOf: data)
        defer { incoming[uuid] = bytes }
        while bytes.count >= 4 {
            if bytes[0] != 0x7E || bytes[1] != 0x5A {
                bytes.removeFirst()
                continue
            }
            let size = 4 + Int(bytes[2]) + (Int(bytes[3]) << 8)
            if size < 8 || size > 2048 {
                bytes.removeFirst(2)
                continue
            }
            guard bytes.count >= size else { return }
            if bytes[7] == expectedReply?.rawValue && reply == nil {
                reply = Data(bytes.prefix(size))
            }
            bytes.removeFirst(size)
        }
    }
}
