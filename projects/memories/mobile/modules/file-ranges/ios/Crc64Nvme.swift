/// CRC-64/NVME, as S3 has it: reflected, polynomial 0xad93d23594c93659, all bits set before and
/// after. Eight bytes at a time (slicing-by-8), so a big video's parts hash quickly.
struct Crc64Nvme {
  private static let tables: [[UInt64]] = {
    let reflectedPolynomial: UInt64 = 0x9a6c_9329_ac4b_c9b5
    var tables = [[UInt64]](repeating: [UInt64](repeating: 0, count: 256), count: 8)
    for i in 0..<256 {
      var crc = UInt64(i)
      for _ in 0..<8 {
        crc = (crc & 1) != 0 ? (crc >> 1) ^ reflectedPolynomial : crc >> 1
      }
      tables[0][i] = crc
    }
    for i in 0..<256 {
      for t in 1..<8 {
        let previous = tables[t - 1][i]
        tables[t][i] = tables[0][Int(previous & 0xff)] ^ (previous >> 8)
      }
    }
    return tables
  }()

  private var crc: UInt64 = ~0

  mutating func update(_ bytes: UnsafeRawBufferPointer) {
    var crc = self.crc
    let t = Crc64Nvme.tables
    var index = 0
    let count = bytes.count
    while count - index >= 8 {
      let word = crc ^ bytes.loadUnaligned(fromByteOffset: index, as: UInt64.self).littleEndian
      crc =
        t[7][Int(word & 0xff)] ^ t[6][Int((word >> 8) & 0xff)]
        ^ t[5][Int((word >> 16) & 0xff)] ^ t[4][Int((word >> 24) & 0xff)]
        ^ t[3][Int((word >> 32) & 0xff)] ^ t[2][Int((word >> 40) & 0xff)]
        ^ t[1][Int((word >> 48) & 0xff)] ^ t[0][Int(word >> 56)]
      index += 8
    }
    while index < count {
      crc = t[0][Int((crc ^ UInt64(bytes[index])) & 0xff)] ^ (crc >> 8)
      index += 1
    }
    self.crc = crc
  }

  /// The checksum's eight bytes, most significant first.
  var digest: [UInt8] {
    let value = ~crc
    return (0..<8).map { UInt8((value >> (56 - 8 * UInt64($0))) & 0xff) }
  }
}
