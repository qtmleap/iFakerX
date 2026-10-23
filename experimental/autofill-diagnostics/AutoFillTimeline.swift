import Foundation
import os
import Synchronization

final class AutoFillTimeline {
    enum Role: String { case provider, receiver }

    enum Phase: String, CaseIterable {
        case prepareTextEnter, prepareTextExit, prepareListEnter, prepareListExit
        case preparePasswordEnter, preparePasswordExit
        case completeTextEnter, completeTextReturn, completeTextCallback
        case completeCredentialEnter, completeCredentialReturn
        case providerViewLoaded, providerViewAppeared, providerViewDisappeared
        case otherPassword, cancel, lifecycle
        case receiverLoaded, receiverAppeared, receiverState, receiverInput, receiverClear
    }

    enum Flag: String, CaseIterable {
        case expired, windowAttached, sceneForeground, sceneActive, presented
        case nameFirstResponder, addressFirstResponder, emailFirstResponder
        case nameFilled, addressFilled, emailFilled, nameIsLiteral
    }

    struct Counters {
        var total = 0
        var flushedSeq = 0
        var heartbeats = 0
        var mainAcks = 0
        var lastMainAckUptime = 0.0
        var mainBlockedMs = 0
        var maxMainBlockedMs = 0
        var writeOK = 0
        var writeFailed = 0
        var ingressDropped = 0
    }

    private struct Event {
        let seq: Int
        let uptime: Double
        let isMain: Bool
        let phase: Phase
        let flags: [Flag: Bool]
    }

    private static let ringLimit = 128
    private static let ingressLimit = 512
    private static let persistDelay = 0.05

    let sessionID: String
    let fileURL: URL
    private let role: Role
    private let state = DispatchQueue(label: "ifakerx.timeline.state", qos: .utility)
    private let writer = DispatchQueue(label: "ifakerx.timeline.writer", qos: .utility)
    private let log: Logger
    private let pendingIngress = Atomic<Int>(0)
    private let droppedIngress = Atomic<Int>(0)
    private var timer: DispatchSourceTimer?
    private var ring: [Event] = []
    private var counters = Counters()
    private var pingSent: Double?
    private var inflight = false
    private var persistQueued = false
    private var latest: (Data, Int)?

    init(role: Role, interval: TimeInterval = 0.5, directory: URL? = nil) {
        let session = UUID().uuidString
        let base = directory ?? (FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory)
            .appendingPathComponent("ifakerx-autofill-timeline", isDirectory: true)
        self.role = role
        sessionID = session
        fileURL = base.appendingPathComponent("\(role.rawValue)-\(ProcessInfo.processInfo.processIdentifier)-\(session).json")
        log = Logger(subsystem: "jp.qleap.ifakerx.autofill-timeline", category: role.rawValue)
        let source = DispatchSource.makeTimerSource(queue: state)
        source.schedule(deadline: .now(), repeating: interval)
        source.setEventHandler { [weak self] in self?.tick() }
        timer = source
        source.resume()
    }

    deinit {
        timer?.cancel()
    }

    func stop() {
        state.async { [self] in
            timer?.cancel()
            timer = nil
        }
    }

    func mark(_ phase: Phase, flags: [Flag: Bool] = [:]) {
        let uptime = ProcessInfo.processInfo.systemUptime
        let isMain = Thread.isMainThread
        let count = pendingIngress.wrappingAdd(1, ordering: .relaxed).newValue
        guard count <= Self.ingressLimit else {
            pendingIngress.wrappingSubtract(1, ordering: .relaxed)
            droppedIngress.wrappingAdd(1, ordering: .relaxed)
            return
        }
        state.async { [self] in
            pendingIngress.wrappingSubtract(1, ordering: .relaxed)
            counters.total += 1
            ring.append(Event(seq: counters.total, uptime: uptime, isMain: isMain, phase: phase, flags: flags))
            if ring.count > Self.ringLimit { ring.removeFirst(ring.count - Self.ringLimit) }
            log.info("phase \(phase.rawValue, privacy: .public) seq \(self.counters.total, privacy: .public) main \(isMain, privacy: .public)")
            schedulePersist()
        }
    }

    func observe(_ done: @escaping (Counters) -> Void) {
        state.async { [self] in
            done(current(ProcessInfo.processInfo.systemUptime))
        }
    }

    private func current(_ now: Double) -> Counters {
        var value = counters
        value.mainBlockedMs = pingSent.map { Int((now - $0) * 1000) } ?? 0
        value.ingressDropped = droppedIngress.load(ordering: .relaxed)
        return value
    }

    private func tick() {
        let now = ProcessInfo.processInfo.systemUptime
        counters.heartbeats += 1
        if let sent = pingSent {
            counters.maxMainBlockedMs = max(counters.maxMainBlockedMs, Int((now - sent) * 1000))
        } else {
            pingSent = now
            DispatchQueue.main.async { [weak self] in
                let acknowledgedAt = ProcessInfo.processInfo.systemUptime
                self?.state.async { [weak self] in self?.acknowledge(acknowledgedAt) }
            }
        }
        let value = current(now)
        log.info("live hb \(value.heartbeats, privacy: .public) ack \(value.mainAcks, privacy: .public) blocked \(value.mainBlockedMs, privacy: .public) ok \(value.writeOK, privacy: .public) fail \(value.writeFailed, privacy: .public)")
        persist(now)
    }

    private func acknowledge(_ now: Double) {
        if let sent = pingSent {
            counters.maxMainBlockedMs = max(counters.maxMainBlockedMs, Int((now - sent) * 1000))
        }
        pingSent = nil
        counters.mainAcks += 1
        counters.lastMainAckUptime = now
    }

    private func schedulePersist() {
        guard !persistQueued else { return }
        persistQueued = true
        state.asyncAfter(deadline: .now() + Self.persistDelay) { [weak self] in
            guard let self else { return }
            self.persistQueued = false
            self.persist(ProcessInfo.processInfo.systemUptime)
        }
    }

    private func persist(_ now: Double) {
        let value = current(now)
        let build = Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0
        let events = ring.map { event -> [String: Any] in
            [
                "seq": event.seq,
                "t": event.uptime,
                "main": event.isMain,
                "phase": event.phase.rawValue,
                "flags": Dictionary(uniqueKeysWithValues: event.flags.map { ($0.key.rawValue, $0.value) })
            ]
        }
        let object: [String: Any] = [
            "schema": 1,
            "session": sessionID,
            "pid": Int(ProcessInfo.processInfo.processIdentifier),
            "build": build,
            "role": role.rawValue,
            "uptime": now,
            "seq": value.total,
            "flushedSeq": value.total,
            "heartbeats": value.heartbeats,
            "mainAcks": value.mainAcks,
            "lastMainAckUptime": value.lastMainAckUptime,
            "mainBlockedMs": value.mainBlockedMs,
            "maxMainBlockedMs": value.maxMainBlockedMs,
            "writeOK": value.writeOK,
            "writeFailed": value.writeFailed,
            "ingressDropped": value.ingressDropped,
            "ringOverwritten": value.total - ring.count,
            "events": events
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) else {
            counters.writeFailed += 1
            log.error("serialize failed")
            return
        }
        if inflight {
            latest = (data, value.total)
        } else {
            start(data, value.total)
        }
    }

    private func start(_ data: Data, _ seq: Int) {
        inflight = true
        let url = fileURL
        writer.async { [weak self] in
            var ok = true
            do {
                try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                try data.write(to: url, options: .atomic)
            } catch {
                ok = false
            }
            self?.state.async { [weak self] in self?.finish(ok, seq) }
        }
    }

    private func finish(_ ok: Bool, _ seq: Int) {
        inflight = false
        if ok {
            counters.writeOK += 1
            counters.flushedSeq = max(counters.flushedSeq, seq)
            log.info("write ok seq \(seq, privacy: .public)")
        } else {
            counters.writeFailed += 1
            log.error("write failed")
        }
        if let next = latest {
            latest = nil
            start(next.0, next.1)
        }
    }
}
