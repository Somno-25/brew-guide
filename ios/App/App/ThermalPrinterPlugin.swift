
import Capacitor
import CoreBluetooth
import Foundation

@objc(ThermalPrinterPlugin)
final class ThermalPrinterPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ThermalPrinterPlugin"
    let jsName = "ThermalPrinter"
    let pluginMethods: [CAPPluginMethod] = ["scan", "connect", "printLabel", "disconnect"].map {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }

    @MainActor private lazy var printer = SupvanPrinterSession()

    @objc func scan(_ call: CAPPluginCall) {
        Task { @MainActor in
            do { call.resolve(["devices": try await printer.scan()]) }
            catch { call.reject(error.localizedDescription) }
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

    @objc func printLabel(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let encoded = call.getString("bitmap"), encoded.utf8.count == 12_800,
                  let label = Data(base64Encoded: encoded),
                  let lines = SupvanProtocol.rasterize(label: label, width: 320, height: 240) else {
                call.reject("无效的 40 × 30 mm 标签点阵")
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

    // Service, write and notification IDs in T50 firmware preference order.
    private static let services: [(CBUUID, CBUUID, CBUUID, CBUUID?)] = [
        (CBUUID(string: "0000E0FF-3C17-D293-8E48-14FE2E4DA212"), CBUUID(string: "FFE9"), CBUUID(string: "FFE1"), CBUUID(string: "FFEA")),
        (CBUUID(string: "A002"), CBUUID(string: "C302"), CBUUID(string: "C305"), nil),
        (CBUUID(string: "FF00"), CBUUID(string: "FF02"), CBUUID(string: "FF01"), nil),
        (CBUUID(string: "18F0"), CBUUID(string: "2AF1"), CBUUID(string: "2AF0"), nil),
        (CBUUID(string: "FEE7"), CBUUID(string: "FEC1"), CBUUID(string: "FEC1"), nil)
    ]

    private static func matches(_ actual: CBUUID, _ expected: CBUUID) -> Bool {
        if actual == expected { return true }
        let short = expected.uuidString.uppercased()
        return short.count == 4 && actual.uuidString.uppercased() == "0000\(short)-0000-1000-8000-00805F9B34FB"
    }

    private var central: CBCentralManager?
    private var devices: [UUID: (CBPeripheral, String)] = [:]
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
        central?.stopScan()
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

    func scan() async throws -> [[String: String]] {
        try begin()
        defer { operating = false }
        disconnect()
        linkError = nil
        let manager = CBCentralManager(delegate: self, queue: .main)
        central = manager
        do {
            let _: Bool = try await wait(15, PrinterError("等待蓝牙授权或初始化超时")) {
                manager.state == .poweredOn ? true : nil
            }
            manager.scanForPeripherals(withServices: nil, options: nil)
            defer { manager.stopScan() }
            let deadline = ProcessInfo.processInfo.systemUptime + 4
            let _: Bool = try await wait(5, PrinterError("扫描超时")) {
                ProcessInfo.processInfo.systemUptime >= deadline ? true : nil
            }
            return devices.values.map { ["id": $0.0.identifier.uuidString, "name": $0.1] }
                .sorted { ($0["name"] ?? "") < ($1["name"] ?? "") }
        } catch {
            disconnect()
            throw error
        }
    }

    func connect(_ id: UUID) async throws {
        guard let central, let (device, _) = devices[id], peripheral == nil else {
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

    func centralManagerDidUpdateState(_ manager: CBCentralManager) {
        guard manager === central else { return }
        switch manager.state {
        case .poweredOn, .unknown: break
        case .poweredOff: linkError = PrinterError("手机蓝牙未开启")
        case .unauthorized: linkError = PrinterError("请在 iPhone 设置中允许 Brew Guide 使用蓝牙")
        default: linkError = PrinterError("蓝牙暂不可用")
        }
    }

    func centralManager(_ manager: CBCentralManager, didDiscover device: CBPeripheral,
                        advertisementData: [String: Any], rssi: NSNumber) {
        guard manager === central else { return }
        let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? device.name ?? ""
        guard name.uppercased().contains("T50") else { return }
        devices[device.identifier] = (device, name)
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
        guard error == nil, let service = Self.services.lazy.compactMap({ spec in
            device.services?.first { Self.matches($0.uuid, spec.0) }
        }).first else {
            linkError = error ?? PrinterError("未找到硕方打印服务")
            return
        }
        device.discoverCharacteristics(nil, for: service)
    }

    func peripheral(_ device: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard device === peripheral else { return }
        guard error == nil, let spec = Self.services.first(where: { Self.matches(service.uuid, $0.0) }),
              let write = service.characteristics?.first(where: {
                  Self.matches($0.uuid, spec.1) && ($0.properties.contains(.write) || $0.properties.contains(.writeWithoutResponse))
              }) else {
            linkError = error ?? PrinterError("未找到可写的硕方打印特征")
            return
        }
        notifications = (service.characteristics ?? []).filter { characteristic in
            let supported = characteristic.properties.contains(.notify) || characteristic.properties.contains(.indicate)
            let alternate = spec.3.map { Self.matches(characteristic.uuid, $0) } ?? false
            return supported && (Self.matches(characteristic.uuid, spec.2) || alternate)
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
