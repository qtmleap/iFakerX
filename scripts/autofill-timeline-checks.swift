import Foundation

final class Report {
    var failed = 0

    func check(_ ok: Bool, _ name: String) {
        print(ok ? "ok   " : "FAIL ", name)
        if !ok { failed += 1 }
    }
}

let report = Report()

func pump(_ seconds: Double) {
    RunLoop.main.run(until: Date(timeIntervalSinceNow: seconds))
}

func wait(_ timeout: Double, _ condition: () -> Bool) -> Bool {
    let end = Date(timeIntervalSinceNow: timeout)
    while Date() < end {
        if condition() { return true }
        pump(0.02)
    }
    return condition()
}

func counters(_ timeline: AutoFillTimeline) -> AutoFillTimeline.Counters {
    let gate = DispatchSemaphore(value: 0)
    var value = AutoFillTimeline.Counters()
    timeline.observe {
        value = $0
        gate.signal()
    }
    gate.wait()
    return value
}

func load(_ url: URL) -> [String: Any]? {
    guard let data = try? Data(contentsOf: url) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
}

func events(_ object: [String: Any]?) -> [[String: Any]] {
    object?["events"] as? [[String: Any]] ?? []
}

func number(_ object: [String: Any]?, _ key: String) -> Int {
    object?[key] as? Int ?? -1
}

@main
struct TimelineChecks {
    static let topKeys: Set<String> = [
        "schema", "session", "pid", "build", "role", "uptime", "seq", "flushedSeq", "heartbeats", "mainAcks",
        "mainBlockedMs", "maxMainBlockedMs", "writeOK", "writeFailed", "ingressDropped", "ringOverwritten", "events", "lastMainAckUptime"
    ]

    static func main() {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("timeline-checks-" + UUID().uuidString, isDirectory: true)
        ordered(root.appendingPathComponent("ordered"))
        ringLimit(root.appendingPathComponent("ring"))
        recovery(root.appendingPathComponent("recovery"))
        blockedMain(root.appendingPathComponent("blocked"))
        flood(root.appendingPathComponent("flood"))
        try? FileManager.default.removeItem(at: root)
        print(report.failed == 0 ? "all native timeline checks passed" : "\(report.failed) native timeline checks failed")
        exit(report.failed == 0 ? 0 : 1)
    }

    static func ordered(_ dir: URL) {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let old = [dir.appendingPathComponent("provider-1-old.json"), dir.appendingPathComponent("receiver-2-old.json")]
        for url in old { try? Data("keep".utf8).write(to: url) }
        let first = AutoFillTimeline(role: .provider, interval: 0.1, directory: dir)
        let sequence: [AutoFillTimeline.Phase] = [.prepareTextEnter, .prepareTextExit, .completeTextEnter, .completeTextReturn]
        for phase in sequence { first.mark(phase, flags: [.expired: false]) }
        let gate = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            first.mark(.completeTextCallback, flags: [.expired: true])
            gate.signal()
        }
        gate.wait()
        report.check(wait(5) { events(load(first.fileURL)).count == 5 }, "events persist asynchronously")
        let object = load(first.fileURL)
        let list = events(object)
        report.check(list.map { $0["seq"] as? Int ?? -1 } == [1, 2, 3, 4, 5], "sequence numbers are ordered")
        report.check(list.map { $0["phase"] as? String ?? "" } == (sequence + [.completeTextCallback]).map(\.rawValue), "phases keep call order")
        let allowedPhases = Set(AutoFillTimeline.Phase.allCases.map(\.rawValue))
        let allowedFlags = Set(AutoFillTimeline.Flag.allCases.map(\.rawValue))
        report.check(list.allSatisfy { allowedPhases.contains($0["phase"] as? String ?? "") }, "phases are allowlisted")
        report.check(list.allSatisfy { Set(($0["flags"] as? [String: Bool] ?? [:]).keys).isSubset(of: allowedFlags) }, "flags are allowlisted")
        report.check(list.allSatisfy { Set($0.keys) == ["seq", "t", "main", "phase", "flags"] }, "event schema is closed")
        let times = list.map { $0["t"] as? Double ?? -1 }
        report.check(times == times.sorted() && times.first ?? -1 >= 0, "occurrence times are monotonic")
        report.check(list.first?["main"] as? Bool == true && list.last?["main"] as? Bool == false, "thread origin is recorded")
        report.check(Set(object?.keys ?? [:].keys) == topKeys, "snapshot schema is closed")
        report.check(number(object, "schema") == 1 && number(object, "pid") == Int(getpid()) && object?["session"] as? String == first.sessionID && number(object, "build") >= 0, "metadata identifies the process session")
        first.stop()
        pump(0.4)
        let frozen = try? Data(contentsOf: first.fileURL)
        let second = AutoFillTimeline(role: .provider, interval: 0.1, directory: dir)
        second.mark(.lifecycle)
        report.check(wait(5) { events(load(second.fileURL)).count == 1 }, "second session writes its own file")
        let files = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
        report.check(second.fileURL != first.fileURL && files.count == 4, "new session adds a unique file")
        report.check(frozen != nil && (try? Data(contentsOf: first.fileURL)) == frozen, "earlier session file is untouched")
        report.check(old.allSatisfy { (try? String(contentsOf: $0, encoding: .utf8)) == "keep" }, "old session files are kept")
        second.stop()
    }

    static func ringLimit(_ dir: URL) {
        let timeline = AutoFillTimeline(role: .receiver, interval: 0.1, directory: dir)
        for _ in 0..<300 { timeline.mark(.lifecycle) }
        let settled = wait(8) {
            let object = load(timeline.fileURL)
            return number(object, "seq") == 300 && events(object).count == 128 && number(object, "flushedSeq") == 300
        }
        let object = load(timeline.fileURL)
        let list = events(object)
        report.check(settled, "ring snapshot reaches the last sequence")
        report.check(list.count == 128 && list.first?["seq"] as? Int == 173 && list.last?["seq"] as? Int == 300, "ring keeps the newest 128 events")
        report.check(number(object, "ringOverwritten") == 172 && number(object, "ingressDropped") == 0, "overwritten count is explicit")
        timeline.stop()
    }

    static func recovery(_ root: URL) {
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let blocker = root.appendingPathComponent("blocker")
        try? Data("file".utf8).write(to: blocker)
        let timeline = AutoFillTimeline(role: .receiver, interval: 0.1, directory: blocker.appendingPathComponent("sub"))
        let started = Date()
        for _ in 0..<100 { timeline.mark(.receiverState, flags: [.windowAttached: true]) }
        report.check(Date().timeIntervalSince(started) < 0.25, "marks do not wait for a failing writer")
        let failed = wait(5) { counters(timeline).writeFailed >= 1 }
        let before = counters(timeline)
        report.check(failed && before.writeOK == 0, "write failures are counted")
        try? FileManager.default.removeItem(at: blocker)
        timeline.mark(.receiverInput, flags: [.nameFilled: true])
        report.check(wait(5) { counters(timeline).writeOK >= 1 }, "writer recovers after the failure clears")
        report.check(counters(timeline).writeFailed >= before.writeFailed, "earlier failures stay accounted")
        report.check(wait(5) { counters(timeline).flushedSeq == 101 }, "recovered write flushes every sequence")
        report.check(wait(5) { number(load(timeline.fileURL), "writeFailed") >= 1 }, "persisted snapshot reports the failures")
        timeline.stop()
    }

    static func blockedMain(_ dir: URL) {
        let timeline = AutoFillTimeline(role: .receiver, interval: 0.1, directory: dir)
        report.check(wait(3) { counters(timeline).mainAcks >= 1 }, "main acknowledges the ping before the stall")
        let start = counters(timeline)
        Thread.sleep(forTimeInterval: 1.2)
        let during = counters(timeline)
        report.check(during.heartbeats >= start.heartbeats + 6, "utility heartbeat continues while main is blocked")
        report.check(during.mainAcks == start.mainAcks && during.mainBlockedMs >= 900, "blocked main shows an unanswered ping")
        report.check(wait(3) {
            let value = counters(timeline)
            return value.mainAcks > start.mainAcks && value.mainBlockedMs < 300
        }, "later main acknowledgement recovers")
        report.check(counters(timeline).maxMainBlockedMs >= 900, "longest main stall is retained")
        report.check(wait(3) { number(load(timeline.fileURL), "maxMainBlockedMs") >= 900 }, "persisted snapshot retains the stall")
        timeline.stop()
    }

    static func flood(_ dir: URL) {
        let timeline = AutoFillTimeline(role: .provider, directory: dir)
        let total = 100_000
        for _ in 0..<total { timeline.mark(.lifecycle) }
        report.check(wait(30) {
            let value = counters(timeline)
            return value.total + value.ingressDropped == total
        }, "every mark is accepted or counted as dropped")
        let settled = wait(5) {
            let object = load(timeline.fileURL)
            return number(object, "seq") - events(object).count == number(object, "ringOverwritten") && events(object).count == 128
        }
        report.check(settled, "ring stays bounded under flood")
        timeline.stop()
    }
}
