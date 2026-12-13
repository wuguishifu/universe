import ExpoModulesCore
import Foundation

/// Reads a file a chunk at a time, so a big part is never in memory whole.
private let chunkBytes = 1 << 20

/// What the upload queue needs done to a byte range of a file that JS would do slowly: its
/// CRC64NVME (Hermes hashes at a few dozen MB/s, blocking the UI as it goes), and a copy of it into a
/// file of its own (an upload task sends whole files). Both run off the JS thread.
public class FileRangesModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FileRanges")

    AsyncFunction("crc64nvme") { (uri: String, start: Int, end: Int) throws -> String in
      var crc = Crc64Nvme()
      try readRange(of: try fileURL(uri), start: start, end: end) { crc.update($0) }
      return Data(crc.digest).base64EncodedString()
    }

    AsyncFunction("copyRange") { (uri: String, start: Int, end: Int, destination: String) throws in
      let destinationURL = try fileURL(destination)
      try FileManager.default.createDirectory(
        at: destinationURL.deletingLastPathComponent(), withIntermediateDirectories: true)
      guard FileManager.default.createFile(atPath: destinationURL.path, contents: nil) else {
        throw FileRangeException("Couldn't create \(destinationURL.lastPathComponent)")
      }
      let output = try FileHandle(forWritingTo: destinationURL)
      defer { try? output.close() }
      try readRange(of: try fileURL(uri), start: start, end: end) { bytes in
        // The throwing write: the old `write(_:)` raises an Objective-C exception (a full disk,
        // say), which Swift can't catch, so the app would crash instead of the upload failing.
        try output.write(contentsOf: Data(bytes))
      }
    }
  }
}

private func fileURL(_ uri: String) throws -> URL {
  guard let url = URL(string: uri), url.isFileURL else {
    throw FileRangeException("Not a file URL: \(uri)")
  }
  return url
}

/// Hands `body` the bytes from `start` up to `end`, a chunk at a time.
private func readRange(
  of url: URL, start: Int, end: Int, _ body: (UnsafeRawBufferPointer) throws -> Void
) throws {
  guard start >= 0, end >= start else {
    throw FileRangeException("Bad range \(start)-\(end)")
  }
  let input = try FileHandle(forReadingFrom: url)
  defer { try? input.close() }
  try input.seek(toOffset: UInt64(start))
  var remaining = end - start
  while remaining > 0 {
    let data = try autoreleasepool {
      try input.read(upToCount: min(chunkBytes, remaining)) ?? Data()
    }
    if data.isEmpty {
      throw FileRangeException("\(url.lastPathComponent) ends before byte \(end)")
    }
    try data.withUnsafeBytes { try body($0) }
    remaining -= data.count
  }
}

private final class FileRangeException: GenericException<String>, @unchecked Sendable {
  override var reason: String { param }
}
