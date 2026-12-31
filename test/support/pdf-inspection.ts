/**
 * Tiny synthetic PDF fixture plus independent readers for real-binary tests.
 *
 * The fixture generator and the PDF text/form/stream reader use only Node built-ins, so they do not share code with
 * Darkline or the plugin. The PNG decoder does the same for rendered redaction checks.
 */
import { deflateSync, inflateSync } from "node:zlib"

export const SYNTHETIC = {
  keep: "KEEP-CONTROL-PAGE-ONE",
  phrase: "RETRIEVE-THIS-PHRASE-7731",
  email: "example-user@example.test",
  fieldName: "applicant",
  fieldValue: "example-value",
  scanLine1: "SCAN CONTROL",
  scanLine2: "2468",
  pageWidth: 600,
  pageHeight: 400,
} as const

const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}

function drawScanText(lines: readonly string[], width: number, height: number): Buffer {
  const pixels = new Uint8Array(width * height).fill(255)
  const scale = 8
  for (let line = 0; line < lines.length; line += 1) {
    const text = lines[line] ?? ""
    const x0 = 12
    const y0 = 80 + line * 130
    let x = x0
    for (const char of text) {
      const glyph = GLYPHS[char] ?? GLYPHS[" "]
      if (glyph === undefined) continue
      for (let row = 0; row < 7; row += 1) {
        const bitmap = glyph[row] ?? "00000"
        for (let col = 0; col < 5; col += 1) {
          if (bitmap[col] !== "1") continue
          for (let dy = 0; dy < scale; dy += 1) {
            for (let dx = 0; dx < scale; dx += 1) {
              const px = x + col * scale + dx
              const py = y0 + row * scale + dy
              if (px >= 0 && px < width && py >= 0 && py < height) pixels[py * width + px] = 0
            }
          }
        }
      }
      x += 6 * scale
    }
  }
  return Buffer.from(pixels)
}

function pdfStream(dictionary: string, data: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from(`<< ${dictionary} /Length ${data.length} >>\nstream\n`),
    data,
    Buffer.from("\nendstream"),
  ])
}

/** Build the two-page synthetic PDF: page 1 has text and one fillable field, page 2 is an image-only scan. */
export function makeSyntheticPdf(options: { readonly detachedFieldValue?: string } = {}): Buffer {
  const width = SYNTHETIC.pageWidth
  const height = SYNTHETIC.pageHeight
  const page1Content = Buffer.from(
    `BT /F1 16 Tf 50 340 Td (${SYNTHETIC.keep}) Tj 0 -26 Td (${SYNTHETIC.phrase}) Tj 0 -26 Td (${SYNTHETIC.email}) Tj ET\n`,
  )
  const scan = deflateSync(drawScanText([SYNTHETIC.scanLine1, SYNTHETIC.scanLine2], width, height))
  const page2Content = Buffer.from(`q ${width} 0 0 ${height} 0 0 cm /Im1 Do Q\n`)
  const objects: Buffer[] = [
    Buffer.from(
      `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R] /DR << /Font << /F1 4 0 R >> >> /DA (/F1 12 Tf 0 g) >> >>`,
    ),
    Buffer.from("<< /Type /Pages /Kids [3 0 R 7 0 R] /Count 2 >>"),
    Buffer.from(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R] >>`,
    ),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"),
    pdfStream("", page1Content),
    Buffer.from(
      `<< /Type /Annot /Subtype /Widget /FT /Tx /T (${SYNTHETIC.fieldName}) /V () /Rect [50 90 250 110] /P 3 0 R /F 4 /DA (/F1 12 Tf 0 0 0 rg) /MK << /BG [1 1 1] /BC [0.4 0.4 0.4] >> /BS << /W 1 /S /S >> >>`,
    ),
    Buffer.from(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im1 8 0 R >> >> /Contents 9 0 R >>`,
    ),
    pdfStream(
      `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`,
      scan,
    ),
    pdfStream("", page2Content),
  ]
  if (options.detachedFieldValue !== undefined) {
    objects.push(
      Buffer.from(
        `<< /Type /Annot /Subtype /Widget /FT /Tx /T (detached) /V (${options.detachedFieldValue}) /Rect [50 50 150 70] /P 3 0 R >>`,
      ),
    )
  }
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")]
  const offsets: number[] = [0]
  let offset = chunks[0]?.length ?? 0
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(offset)
    const body = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), objects[index] ?? Buffer.alloc(0), Buffer.from("\nendobj\n")])
    chunks.push(body)
    offset += body.length
  }
  const xref = [
    `xref\n0 ${offsets.length}\n0000000000 65535 f \n`,
    ...offsets.slice(1).map((position) => `${String(position).padStart(10, "0")} 00000 n \n`),
  ].join("")
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`))
  return Buffer.concat(chunks)
}

interface ParsedObject {
  readonly id: number
  readonly dict: string
  readonly decoded?: Buffer
}

interface ParsedPdf {
  readonly objects: ReadonlyMap<number, ParsedObject>
  readonly pages: readonly ParsedObject[]
  readonly catalog?: ParsedObject
}

function decodePdfLiteral(raw: string): string {
  let out = ""
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index] ?? ""
    if (char !== "\\") {
      out += char
      continue
    }
    index += 1
    const next = raw[index] ?? ""
    if (next === "n") out += "\n"
    else if (next === "r") out += "\r"
    else if (next === "t") out += "\t"
    else if (next === "b") out += "\b"
    else if (next === "f") out += "\f"
    else if (next === "(" || next === ")" || next === "\\") out += next
    else if (next >= "0" && next <= "7") {
      let octal = next
      for (let count = 0; count < 2; count += 1) {
        const digit = raw[index + 1] ?? ""
        if (digit < "0" || digit > "7") break
        octal += digit
        index += 1
      }
      out += String.fromCharCode(Number.parseInt(octal, 8))
    } else if (next === "\r") {
      if (raw[index + 1] === "\n") index += 1
    } else if (next !== "\n") out += next
  }
  return out
}

function readLiteralToken(text: string, start: number): { readonly value: string; readonly end: number } | undefined {
  if (text[start] !== "(") return undefined
  let depth = 1
  let index = start + 1
  while (index < text.length) {
    const char = text[index]
    if (char === "\\") {
      index += 2
      continue
    }
    if (char === "(") depth += 1
    else if (char === ")") {
      depth -= 1
      if (depth === 0) {
        return { value: decodePdfLiteral(text.slice(start + 1, index)), end: index + 1 }
      }
    }
    index += 1
  }
  return undefined
}

function decodeHex(hex: string): string {
  const clean = hex.replace(/\s+/gu, "")
  const padded = clean.length % 2 === 0 ? clean : `${clean}0`
  const bytes = Buffer.from(padded, "hex")
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return bytes.subarray(2).swap16().toString("utf16le")
  }
  return bytes.toString("latin1")
}

function readPdfValue(dict: string, key: string): string | undefined {
  const match = new RegExp(`/${key}(?![A-Za-z0-9])\\s*`, "u").exec(dict)
  if (match === null) return undefined
  const start = match.index + match[0].length
  const first = dict[start]
  if (first === "(") return readLiteralToken(dict, start)?.value
  if (first === "<") {
    const end = dict.indexOf(">", start)
    if (end === -1) return undefined
    return decodeHex(dict.slice(start + 1, end))
  }
  if (first === "/") {
    const name = /^\/([^\s<>[\]()/]+)/u.exec(dict.slice(start))
    return name?.[1]
  }
  const bare = /^(null|true|false)/u.exec(dict.slice(start))
  return bare?.[1]
}

function parsePdf(buffer: Buffer): ParsedPdf {
  const text = buffer.toString("latin1")
  const objects = new Map<number, ParsedObject>()
  const header = /(?:^|[\r\n])(\d+)\s+\d+\s+obj\b/gu
  let cursor = 0
  while (cursor < text.length) {
    header.lastIndex = cursor
    const match = header.exec(text)
    if (match === null) break
    const id = Number(match[1])
    const contentStart = header.lastIndex
    const endObject = text.indexOf("endobj", contentStart)
    if (endObject === -1) break
    const streamMatch = /stream(?:\r\n|\n|\r)/u.exec(text.slice(contentStart, endObject))
    if (streamMatch !== null && !text.slice(contentStart, contentStart + streamMatch.index).includes("endobj")) {
      const dict = text.slice(contentStart, contentStart + streamMatch.index)
      const streamStart = contentStart + streamMatch.index + streamMatch[0].length
      const lengthMatch = /\/Length\s+(\d+)(?!\s+\d+\s+R)/u.exec(dict)
      let streamEnd = -1
      if (lengthMatch !== null) streamEnd = streamStart + Number(lengthMatch[1])
      if (streamEnd === -1 || text.slice(streamEnd, streamEnd + 20).indexOf("endstream") === -1) {
        const found = text.indexOf("endstream", streamStart)
        streamEnd = found === -1 ? endObject : found
      }
      const rawStream = buffer.subarray(streamStart, Math.min(streamEnd, buffer.length))
      const decoded = /\/FlateDecode\b/u.test(dict) ? inflateSync(rawStream) : rawStream
      objects.set(id, { id, dict, decoded })
      const afterStream = text.indexOf("endobj", streamEnd)
      cursor = afterStream === -1 ? endObject + 6 : afterStream + 6
    } else {
      objects.set(id, { id, dict: text.slice(contentStart, endObject) })
      cursor = endObject + 6
    }
  }
  for (const object of [...objects.values()]) {
    if (!/\/Type\s*\/ObjStm\b/u.test(object.dict) || object.decoded === undefined) continue
    const count = Number(/\/N\s+(\d+)/u.exec(object.dict)?.[1] ?? "0")
    const first = Number(/\/First\s+(\d+)/u.exec(object.dict)?.[1] ?? "0")
    const content = object.decoded.toString("latin1")
    const tokens = content
      .slice(0, first)
      .trim()
      .split(/\s+/u)
      .filter((token) => token !== "")
    for (let index = 0; index < count; index += 1) {
      const childId = Number(tokens[index * 2])
      const childOffset = Number(tokens[index * 2 + 1])
      if (!Number.isFinite(childId) || !Number.isFinite(childOffset)) continue
      const nextOffset = index + 1 < count ? Number(tokens[(index + 1) * 2 + 1]) : content.length - first
      const start = first + childOffset
      const end = first + (Number.isFinite(nextOffset) ? nextOffset : content.length - first)
      if (!objects.has(childId)) objects.set(childId, { id: childId, dict: content.slice(start, end).trim() })
    }
  }
  const catalog = [...objects.values()].find((object) => /\/Type\s*\/Catalog\b/u.test(object.dict))
  const pages: ParsedObject[] = []
  const visit = (id: number, seen: Set<number>): void => {
    if (seen.has(id)) return
    seen.add(id)
    const object = objects.get(id)
    if (object === undefined) return
    if (/\/Type\s*\/Pages\b/u.test(object.dict)) {
      const kids = /\/Kids\s*\[([^\]]*)\]/u.exec(object.dict)?.[1] ?? ""
      for (const ref of kids.matchAll(/(\d+)\s+0\s+R/gu)) visit(Number(ref[1]), seen)
    } else if (/\/Type\s*\/Page\b/u.test(object.dict)) {
      pages.push(object)
    }
  }
  const pagesRef = catalog === undefined ? undefined : /\/Pages\s+(\d+)\s+0\s+R/u.exec(catalog.dict)?.[1]
  if (pagesRef !== undefined) visit(Number(pagesRef), new Set())
  if (pages.length === 0) {
    for (const object of objects.values()) {
      if (/\/Type\s*\/Page\b/u.test(object.dict)) pages.push(object)
    }
  }
  return catalog === undefined ? { objects, pages } : { objects, pages, catalog }
}

function balancedDictionaryAt(text: string, start: number): string | undefined {
  if (!text.startsWith("<<", start)) return undefined
  let depth = 0
  let index = start
  while (index < text.length - 1) {
    if (text[index] === "(") {
      const token = readLiteralToken(text, index)
      if (token !== undefined) {
        index = token.end
        continue
      }
    }
    if (text[index] === "<" && text[index + 1] === "<") {
      depth += 1
      index += 2
      continue
    }
    if (text[index] === ">" && text[index + 1] === ">") {
      depth -= 1
      index += 2
      if (depth === 0) return text.slice(start, index)
      continue
    }
    index += 1
  }
  return undefined
}

function nestedDictionary(pdf: ParsedPdf, text: string, key: string): string | undefined {
  const match = new RegExp(`/${key}(?![A-Za-z0-9])\\s*`, "u").exec(text)
  if (match === null) return undefined
  const start = match.index + match[0].length
  if (text.startsWith("<<", start)) return balancedDictionaryAt(text, start)
  const ref = /^(\d+)\s+0\s+R/u.exec(text.slice(start))
  if (ref === null) return undefined
  return pdf.objects.get(Number(ref[1]))?.dict
}

function contentStrings(content: string): string[] {
  const strings: string[] = []
  let index = 0
  while (index < content.length) {
    const char = content[index]
    if (char === "(") {
      const token = readLiteralToken(content, index)
      if (token !== undefined) {
        if (token.value !== "") strings.push(token.value)
        index = token.end
        continue
      }
    } else if (char === "<" && content[index + 1] !== "<") {
      const end = content.indexOf(">", index + 1)
      if (end !== -1) {
        const value = decodeHex(content.slice(index + 1, end))
        if (value !== "") strings.push(value)
        index = end + 1
        continue
      }
    }
    index += 1
  }
  return strings
}

export function extractPdfText(buffer: Buffer): { readonly pages: readonly string[]; readonly all: string } {
  const pdf = parsePdf(buffer)
  const pages = pdf.pages.map((page) => {
    const contents = /\/Contents\s*(\[[^\]]*\]|\d+\s+0\s+R)/u.exec(page.dict)?.[1] ?? ""
    const parts: string[] = []
    for (const ref of contents.matchAll(/(\d+)\s+0\s+R/gu)) {
      const stream = pdf.objects.get(Number(ref[1]))?.decoded
      if (stream === undefined) continue
      parts.push(...contentStrings(stream.toString("latin1")))
    }
    return parts.join("\n")
  })
  return { pages, all: pages.join("\n") }
}

export function readPdfFormFields(buffer: Buffer): Readonly<Record<string, string>> {
  const pdf = parsePdf(buffer)
  if (pdf.catalog === undefined) return {}
  const acroForm = nestedDictionary(pdf, pdf.catalog.dict, "AcroForm")
  if (acroForm === undefined) return {}
  const fieldsArray = /\/Fields\s*\[([^\]]*)\]/u.exec(acroForm)?.[1]
  if (fieldsArray === undefined) return {}
  const fields: Record<string, string> = {}
  const seen = new Set<number>()
  const visit = (id: number): void => {
    if (seen.has(id)) return
    seen.add(id)
    const object = pdf.objects.get(id)
    if (object === undefined) return
    const kids = /\/Kids\s*\[([^\]]*)\]/u.exec(object.dict)?.[1]
    if (kids !== undefined) {
      for (const ref of kids.matchAll(/(\d+)\s+0\s+R/gu)) visit(Number(ref[1]))
    }
    if (!/\/FT\s*\/Tx\b/u.test(object.dict)) return
    const name = readPdfValue(object.dict, "T")
    if (name === undefined) return
    fields[name] = readPdfValue(object.dict, "V") ?? ""
  }
  for (const ref of fieldsArray.matchAll(/(\d+)\s+0\s+R/gu)) visit(Number(ref[1]))
  return fields
}

export function pdfPageCount(buffer: Buffer): number {
  return parsePdf(buffer).pages.length
}

export function pdfHasImageObject(buffer: Buffer): boolean {
  return [...parsePdf(buffer).objects.values()].some((object) => /\/Subtype\s*\/Image\b/u.test(object.dict))
}

export function pdfSearchableText(buffer: Buffer): string {
  const pdf = parsePdf(buffer)
  const parts: string[] = []
  for (const object of pdf.objects.values()) {
    parts.push(object.dict)
    if (object.decoded !== undefined) parts.push(object.decoded.toString("latin1"))
  }
  return parts.join("\n")
}

export function pdfContainsAscii(buffer: Buffer, value: string): boolean {
  return buffer.toString("latin1").includes(value) || pdfSearchableText(buffer).includes(value)
}

export interface DecodedPng {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

/** Decode an 8-bit non-interlaced PNG independently of the renderer. */
export function decodePng(buffer: Buffer): DecodedPng {
  if (buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("not a PNG")
  let width = 0
  let height = 0
  let channels = 0
  const idat: Buffer[] = []
  let offset = 8
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.subarray(offset + 4, offset + 8).toString("latin1")
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    offset += 12 + length
    if (type === "IHDR") {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      const bitDepth = data[8] ?? 0
      const colorType = data[9] ?? 0
      if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth}`)
      if (data[12] !== 0) throw new Error("interlaced PNG is not supported")
      channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0
      if (channels === 0) throw new Error(`unsupported PNG colour type ${colorType}`)
    } else if (type === "IDAT") {
      idat.push(data)
    }
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const previous = new Uint8Array(stride)
  const current = new Uint8Array(stride)
  const rgba = new Uint8Array(width * height * 4)
  let inOffset = 0
  for (let y = 0; y < height; y += 1) {
    const filter = raw[inOffset] ?? 0
    inOffset += 1
    for (let x = 0; x < stride; x += 1) {
      const value = raw[inOffset + x] ?? 0
      const left = x >= channels ? (current[x - channels] ?? 0) : 0
      const up = previous[x] ?? 0
      const upperLeft = x >= channels ? (previous[x - channels] ?? 0) : 0
      let restored = value
      if (filter === 1) restored = (value + left) & 0xff
      else if (filter === 2) restored = (value + up) & 0xff
      else if (filter === 3) restored = (value + Math.floor((left + up) / 2)) & 0xff
      else if (filter === 4) restored = (value + paeth(left, up, upperLeft)) & 0xff
      current[x] = restored
    }
    inOffset += stride
    for (let x = 0; x < width; x += 1) {
      const base = x * channels
      const out = (y * width + x) * 4
      const r = current[base] ?? 0
      const g = channels >= 3 ? (current[base + 1] ?? 0) : r
      const b = channels >= 3 ? (current[base + 2] ?? 0) : r
      const a = channels === 4 ? (current[base + 3] ?? 255) : channels === 2 ? (current[base + 1] ?? 255) : 255
      rgba[out] = r
      rgba[out + 1] = g
      rgba[out + 2] = b
      rgba[out + 3] = a
    }
    previous.set(current)
  }
  return { width, height, rgba }
}

export function pngDarkPixels(image: DecodedPng, box?: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }): number {
  const x0 = Math.max(0, box?.x0 ?? 0)
  const y0 = Math.max(0, box?.y0 ?? 0)
  const x1 = Math.min(image.width, box?.x1 ?? image.width)
  const y1 = Math.min(image.height, box?.y1 ?? image.height)
  let count = 0
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const index = (y * image.width + x) * 4
      const r = image.rgba[index] ?? 255
      const g = image.rgba[index + 1] ?? 255
      const b = image.rgba[index + 2] ?? 255
      const alpha = image.rgba[index + 3] ?? 255
      if (alpha > 0 && (r + g + b) / 3 < 128) count += 1
    }
  }
  return count
}

export function pngDiff(
  left: DecodedPng,
  right: DecodedPng,
  box?: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number },
): { readonly count: number; readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number } {
  if (left.width !== right.width || left.height !== right.height) throw new Error("PNG dimensions differ")
  const x0 = Math.max(0, box?.x0 ?? 0)
  const y0 = Math.max(0, box?.y0 ?? 0)
  const x1 = Math.min(left.width, box?.x1 ?? left.width)
  const y1 = Math.min(left.height, box?.y1 ?? left.height)
  let count = 0
  let minX = x1
  let minY = y1
  let maxX = -1
  let maxY = -1
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const index = (y * left.width + x) * 4
      if (
        left.rgba[index] !== right.rgba[index] ||
        left.rgba[index + 1] !== right.rgba[index + 1] ||
        left.rgba[index + 2] !== right.rgba[index + 2] ||
        left.rgba[index + 3] !== right.rgba[index + 3]
      ) {
        count += 1
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  return { count, minX: count === 0 ? -1 : minX, minY: count === 0 ? -1 : minY, maxX, maxY }
}
