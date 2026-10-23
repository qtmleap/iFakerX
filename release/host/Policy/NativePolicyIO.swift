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
        let descriptor = open(url.path, O_RDONLY | O_CLOEXEC)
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
        let descriptor = open(temporary.path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0o600)
        guard descriptor >= 0 else { throw NativePolicyIOFailure() }
        var succeeded = false
        defer { if !succeeded { unlink(temporary.path) } }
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
        guard close(descriptor) == 0 else { throw NativePolicyIOFailure() }
        guard rename(temporary.path, url.path) == 0 else { throw NativePolicyIOFailure() }
        succeeded = true
    }

    func remove(_ url: URL) throws {
        if unlink(url.path) != 0 && errno != ENOENT { throw NativePolicyIOFailure() }
    }
}
