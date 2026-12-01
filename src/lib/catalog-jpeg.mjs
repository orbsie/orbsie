/** Read the dimensions of an 8-bit baseline JPEG before allocating pixels. */
export function catalogJpegDimensions(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
  let offset = 2;
  let dimensions;
  while (offset < bytes.length) {
    if (bytes[offset++] !== 0xff) return;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined || offset + 2 > bytes.length) return;
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) return;
    if (marker === 0xda) return dimensions;
    if (marker === 0xc0) {
      if (dimensions || length < 8 || bytes[offset + 2] !== 8) return;
      const components = bytes[offset + 7];
      if (
        (components !== 1 && components !== 3) ||
        length !== 8 + 3 * components
      )
        return;
      dimensions = [
        (bytes[offset + 5] << 8) | bytes[offset + 6],
        (bytes[offset + 3] << 8) | bytes[offset + 4],
      ];
    } else if (
      !(marker >= 0xe0 && marker <= 0xef) &&
      ![0xc4, 0xdb, 0xdd, 0xfe].includes(marker)
    ) {
      // Accept the tables used by the baseline encoder, plus APP and COM
      // comments. Other frame types and delayed heights are outside this profile.
      return;
    }
    offset += length;
  }
}
