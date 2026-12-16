/**
 * PNG/JPEG header inspection and image scaling for DOCX embedding.
 * No image decoding: dimensions come from the file headers, which is all a
 * DrawingML `wp:extent` needs.
 */

/** EMU per centimetre (1 inch = 2.54 cm = 914400 EMU). */
export const EMU_PER_CM = 914400 / 2.54
/** EMU per CSS pixel at the 96 dpi convention Office uses for screenshots. */
export const EMU_PER_PIXEL = 9525

/**
 * Read an image's format and pixel dimensions from its header.
 * @param buffer - PNG or JPEG file bytes.
 * @returns `{ type, width, height, extension, mime }` or `undefined`.
 */
export function imageInfo(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return undefined
  if (buffer.readUInt32BE(0) === 0x89504e47) {
    const width = buffer.readUInt32BE(16)
    const height = buffer.readUInt32BE(20)
    if (width <= 0 || height <= 0) return undefined
    return { type: 'png', width, height, extension: 'png', mime: 'image/png' }
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let cursor = 2
    while (cursor < buffer.length - 9) {
      if (buffer[cursor] !== 0xff) {
        cursor += 1
        continue
      }
      const marker = buffer[cursor + 1]
      const length = buffer.readUInt16BE(cursor + 2)
      const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isStartOfFrame) {
        const height = buffer.readUInt16BE(cursor + 5)
        const width = buffer.readUInt16BE(cursor + 7)
        if (width <= 0 || height <= 0) return undefined
        return { type: 'jpeg', width, height, extension: 'jpeg', mime: 'image/jpeg' }
      }
      cursor += 2 + length
    }
  }
  return undefined
}

/**
 * Fit an image inside the text area while preserving its aspect ratio.
 * @param info - dimensions from {@link imageInfo}.
 * @param options - `{ maxWidthCm, maxHeightCm, widthCm }`.
 * @returns `{ widthEmu, heightEmu, widthCm, heightCm }`.
 */
export function fitImage(info, options = {}) {
  const maxWidthCm = options.maxWidthCm ?? 15.5
  const maxHeightCm = options.maxHeightCm ?? 20
  const naturalWidthCm = (info.width / 96) * 2.54
  const naturalHeightCm = (info.height / 96) * 2.54
  let widthCm = Number.isFinite(options.widthCm) && options.widthCm > 0 ? options.widthCm : naturalWidthCm
  widthCm = Math.min(widthCm, maxWidthCm)
  let heightCm = (widthCm * naturalHeightCm) / naturalWidthCm
  if (heightCm > maxHeightCm) {
    heightCm = maxHeightCm
    widthCm = (heightCm * naturalWidthCm) / naturalHeightCm
  }
  return {
    widthCm: Math.round(widthCm * 100) / 100,
    heightCm: Math.round(heightCm * 100) / 100,
    widthEmu: Math.round(widthCm * EMU_PER_CM),
    heightEmu: Math.round(heightCm * EMU_PER_CM),
  }
}
