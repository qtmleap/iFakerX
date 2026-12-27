import Foundation
#if canImport(Darwin)
import Darwin
#elseif canImport(Glibc)
import Glibc
#endif

protocol NativePolicyFileIO {
    func read(_ url: URL) throws -> Data?
    func writeAtomically(_ data: Data, to url: URL) throws
    func remove(_ url: URL) throws
}

struct NativePolicyIOFailure: Error {}

struct NativePolicySystemIO: NativePolicyFileIO {
    init() {}

    func read(_ url: URL) throws -> Data? {
        let descriptor = open(url.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW)
        if descriptor < 0 {
            if errno == ENOENT { return nil }
            throw NativePolicyIOFailure()
        }
        let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        var info = stat()
        guard fstat(descriptor, &info) == 0, (info.st_mode & 0o170000) == 0o100000 else { throw NativePolicyIOFailure() }
        var data = Data()
        let limit = nativeMaxDocumentBytes + 1
        while data.count < limit {
            guard let chunk = try handle.read(upToCount: limit - data.count), !chunk.isEmpty else { break }
            data.append(chunk)
        }
        return data
    }

    func writeAtomically(_ data: Data, to url: URL) throws {
        let temporary = url.deletingLastPathComponent().appendingPathComponent(".tmp-" + UUID().uuidString)
        let descriptor = open(temporary.path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0o600)
        guard descriptor >= 0 else { throw NativePolicyIOFailure() }
        var succeeded = false
        defer { if !succeeded { unlink(temporary.path) } }
        #if os(iOS)
        // Best effort: this is already the default class for app group files, and the rename keeps it.
        try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                                               ofItemAtPath: temporary.path)
        #endif
        var offset = 0
        let total = data.count
        while offset < total {
            let written = data.withUnsafeBytes { buffer -> Int in
                write(descriptor, buffer.baseAddress! + offset, total - offset)
            }
            if written < 0 {
                if errno == EINTR { continue }
                close(descriptor)
                throw NativePolicyIOFailure()
            }
            offset += written
        }
        guard fsync(descriptor) == 0 else { close(descriptor); throw NativePolicyIOFailure() }
        guard close(descriptor) == 0, rename(temporary.path, url.path) == 0 else { throw NativePolicyIOFailure() }
        succeeded = true
        try synchronizeDirectory(url.deletingLastPathComponent())
    }

    /// The rename is durable only once the directory entry itself reaches storage.
    private func synchronizeDirectory(_ directory: URL) throws {
        let descriptor = open(directory.path, O_RDONLY | O_CLOEXEC)
        guard descriptor >= 0 else { throw NativePolicyIOFailure() }
        defer { close(descriptor) }
        guard fsync(descriptor) == 0 else { throw NativePolicyIOFailure() }
    }

    func remove(_ url: URL) throws {
        if unlink(url.path) != 0 && errno != ENOENT { throw NativePolicyIOFailure() }
    }
}

/// Runs App Group file work (`flock`, `fsync`) one job at a time, off the main thread.
/// Each settings model owns one, so its jobs finish and report in the order they were issued.
final class NativeStoreWorker {
    /// `nil` runs every job on the caller. Only unit tests use it, to stay deterministic.
    private let queue: DispatchQueue?

    init(label: String) { queue = DispatchQueue(label: "ifakerx.store." + label, qos: .userInitiated) }

    private init() { queue = nil }

    static func immediate() -> NativeStoreWorker { NativeStoreWorker() }

    /// Returns what `completion` returned when it already ran, otherwise `true`: the job was accepted and reports later.
    @MainActor
    func run<Outcome>(_ job: @escaping () -> Outcome, completion: @escaping @MainActor (Outcome) -> Bool) -> Bool {
        guard let queue else { return completion(job()) }
        queue.async {
            let outcome = job()
            // The main queue is FIFO, which separate main actor tasks do not promise.
            DispatchQueue.main.async { MainActor.assumeIsolated { _ = completion(outcome) } }
        }
        return true
    }
}
