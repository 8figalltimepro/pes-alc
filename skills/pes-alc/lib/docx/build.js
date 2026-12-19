/**
 * DOCX builder and reader.
 *
 * The builder writes a Word document from a report spec: plain Word default
 * styles, no colour blocks, no custom fonts, no cover-page machinery. The reader
 * turns an existing DOCX back into structure so the gate can compare what is
 * actually inside the file against the requirements ledger and the spec.
 */
import { readZip, writeZip } from './zip.js'
import { escapeXml, findAll, findFirst, parseXml, textContent } from './xml.js'
import { STYLES_XML, NUMBERING_XML, ALLOWED_STYLES } from './styles.js'
import { fitImage, imageInfo } from './image.js'
import { nowIso, sha256 } from '../util.js'

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

/** Escape and keep spaces meaningful inside `w:t`. */
function run(text) {
  return `<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`
}

/** A run with a line break before it. */
function breakRun() {
  return '<w:r><w:br/></w:r>'
}

/** A paragraph carrying one style and any number of text lines. */
function paragraph(lines, styleId = 'Normal', options = {}) {
  const pPr = []
  if (styleId !== 'Normal') pPr.push(`<w:pStyle w:val="${styleId}"/>`)
  if (options.align !== undefined) pPr.push(`<w:jc w:val="${options.align}"/>`)
  if (options.numbering !== undefined) pPr.push(`<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${options.numbering}"/></w:numPr>`)
  const props = pPr.length === 0 ? '' : `<w:pPr>${pPr.join('')}</w:pPr>`
  const content = []
  const values = Array.isArray(lines) ? lines : [lines]
  values.forEach((line, index) => {
    if (index > 0) content.push(breakRun())
    if (line !== '') content.push(run(line))
  })
  if (content.length === 0) content.push('<w:r><w:t xml:space="preserve"></w:t></w:r>')
  return `<w:p>${props}${content.join('')}</w:p>`
}

/** One table cell with its required terminating paragraph. */
function cell(value, options = {}) {
  const width = options.widthTwips ?? 3000
  const bold = options.bold === true
  const lines = String(value ?? '').split('\n')
  const content = lines.map(line => (bold ? `<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>` : paragraph([line]))).join('')
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${content}</w:tc>`
}

const TWIPS_PER_CM = 1440 / 2.54

/** Deterministic value in [0, 1) with a golden-ratio offset so successive items spread out. */
function layoutUnit(seed, key, offset = 0) {
  const base = parseInt(sha256(`${seed}|${key}`).slice(0, 8), 16) / 0x100000000
  return (base + offset * 0.6180339887498949) % 1
}

function maxLineChars(value) {
  return Math.max(1, ...String(value ?? '').split('\n').map(line => line.length))
}

/** Content-weighted table geometry with varied width and a small left offset. */
function planTableLayout(block, { layoutSeed, tableIndex, textWidthTwips }) {
  const columns = block.header.length
  const identity = block.header.join('|')
  const widthUnit = layoutUnit(layoutSeed, 'table-width', tableIndex - 1)
  const indentUnit = layoutUnit(layoutSeed, 'table-indent', tableIndex - 1)
  const desiredWidth = Math.round(textWidthTwips * (0.70 + widthUnit * 0.23))
  const indentTwips = Math.min(330, Math.round(30 + indentUnit * 300))
  const totalWidth = Math.max(1, Math.min(desiredWidth, textWidthTwips - indentTwips))
  const minColumn = Math.min(620, Math.floor(totalWidth / columns))
  const weights = Array.from({ length: columns }, (_, columnIndex) => {
    const values = [block.header[columnIndex], ...block.rows.map(row => row[columnIndex])]
    const chars = Math.max(...values.map(maxLineChars))
    const jitter = layoutUnit(layoutSeed, `table-column:${identity}:${columnIndex}`, tableIndex - 1)
    return Math.max(1, chars + 1) * (0.86 + jitter * 0.28)
  })
  const remaining = Math.max(0, totalWidth - minColumn * columns)
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  const shares = weights.map(weight => (remaining * weight) / totalWeight)
  const columnWidths = shares.map(share => minColumn + Math.floor(share))
  const order = shares.map((share, columnIndex) => ({ columnIndex, fraction: share - Math.floor(share) }))
    .sort((a, b) => b.fraction - a.fraction || a.columnIndex - b.columnIndex)
  let leftover = totalWidth - columnWidths.reduce((sum, width) => sum + width, 0)
  for (let index = 0; leftover > 0; index += 1, leftover -= 1) columnWidths[order[index % columns].columnIndex] += 1
  return { columnWidths, totalWidth, indentTwips }
}

/** A bordered table using the built-in Table Grid style. */
function table(block, columnWidths, layout) {
  const rows = []
  const headerCells = block.header.map((value, index) => cell(value, { bold: true, widthTwips: columnWidths[index] }))
  rows.push(`<w:tr>${headerCells.join('')}</w:tr>`)
  for (const row of block.rows) {
    rows.push(`<w:tr>${row.map((value, index) => cell(value, { widthTwips: columnWidths[index] })).join('')}</w:tr>`)
  }
  const grid = columnWidths.map(width => `<w:gridCol w:w="${width}"/>`).join('')
  return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${layout.totalWidth}" w:type="dxa"/><w:tblInd w:w="${layout.indentTwips}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows.join('')}</w:tbl>`
}

/**
 * Inline drawing for one image.
 * @param relationshipId - the `rId` that points at the media part.
 * @param info - image dimensions.
 * @param sizing - fitted EMU extents.
 * @param name - description used for accessibility.
 * @param drawingId - unique positive integer.
 */
function drawing(relationshipId, info, sizing, name, drawingId) {
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${sizing.widthEmu}" cy="${sizing.heightEmu}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${drawingId}" name="Picture ${drawingId}" descr="${escapeXml(name)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${drawingId}" name="Picture ${drawingId}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relationshipId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${sizing.widthEmu}" cy="${sizing.heightEmu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
}

/** Content type for an embedded image. */
function imageContentType(info) {
  return info.type === 'png' ? 'image/png' : 'image/jpeg'
}

/**
 * Build a DOCX from a normalized report spec.
 * @param spec - normalized report spec.
 * @param options - `{ identity, images, pageSize, generatedAt }`.
 * @returns `{ buffer, report }`.
 */
export function buildDocx(spec, options = {}) {
  const identity = options.identity ?? {}
  const generatedAt = options.generatedAt instanceof Date ? options.generatedAt : new Date()
  const pageSizeName = options.pageSize === 'Letter' ? 'Letter' : 'A4'
  const textWidthTwips = pageSizeName === 'Letter' ? 9360 : 9026
  const layoutSeed = sha256(JSON.stringify({ title: spec.title, identity: spec.identity, blocks: spec.blocks }))
  const media = []
  const rels = []
  const body = []
  const report = { headings: [], paragraphs: 0, tables: 0, images: [], words: 0, styleIds: new Set(['Normal']) }
  let drawingId = 0
  let imageRel = 0
  let figureCount = 0
  let tableCount = 0

  const identityLines = []
  if (identity.name !== undefined && String(identity.name).trim() !== '') identityLines.push(`Student Name: ${String(identity.name).trim()}`)
  if (identity.srn !== undefined && String(identity.srn).trim() !== '') identityLines.push(`SRN: ${String(identity.srn).trim()}`)
  if (identity.subject !== undefined && String(identity.subject).trim() !== '') identityLines.push(`Subject: ${String(identity.subject).trim()}`)

  for (const block of spec.blocks) {
    switch (block.type) {
      case 'title':
        body.push(paragraph(block.text, 'Title', { align: 'left' }))
        report.headings.push({ level: 0, text: block.text })
        break
      case 'identity':
        for (const line of identityLines) body.push(paragraph(line, 'Normal', { align: 'left' }))
        break
      case 'heading': {
        const styleId = `Heading${block.level}`
        report.styleIds.add(styleId)
        body.push(paragraph(block.text, styleId))
        report.headings.push({ level: block.level, text: block.text })
        break
      }
      case 'paragraph':
        body.push(paragraph(block.text.split('\n')))
        report.paragraphs += 1
        report.words += block.text.split(/\s+/).filter(Boolean).length
        break
      case 'list': {
        report.styleIds.add('ListParagraph')
        const numbering = block.ordered === true ? 2 : 1
        for (const item of block.items) body.push(paragraph([item], 'ListParagraph', { numbering }))
        break
      }
      case 'table': {
        report.styleIds.add('TableGrid')
        tableCount += 1
        const tableIndex = report.tables + 1
        const layout = planTableLayout(block, { layoutSeed, tableIndex, textWidthTwips })
        body.push(table(block, layout.columnWidths, layout))
        report.tables += 1
        break
      }
      case 'image': {
        const image = options.images?.get(block.path)
        if (image === undefined) throw new Error(`Image not found or unreadable: ${block.path}`)
        const info = imageInfo(image.buffer)
        if (info === undefined) throw new Error(`Image is not a PNG or JPEG: ${block.path}`)
        const imageIndex = report.images.length + 1
        const maxWidthCm = options.maxWidthCm ?? 15.5
        const maxHeightCm = options.maxHeightCm ?? 20
        const widthUnit = layoutUnit(layoutSeed, 'image-width', imageIndex - 1)
        const indentUnit = layoutUnit(layoutSeed, 'image-indent', imageIndex - 1)
        const naturalWidthCm = (info.width / 96) * 2.54
        const variedWidthCm = Math.min(naturalWidthCm, maxWidthCm * (0.78 + widthUnit * 0.20))
        const requestedWidthCm = Number.isFinite(block.width_cm) && block.width_cm > 0 ? block.width_cm : variedWidthCm
        const sizing = fitImage(info, { widthCm: requestedWidthCm, maxWidthCm, maxHeightCm })
        imageRel += 1
        drawingId += 1
        const relationshipId = `rIdImage${imageRel}`
        const target = `media/image${imageRel}.${info.extension}`
        media.push({ name: `word/${target}`, data: image.buffer, info })
        rels.push(`<Relationship Id="${relationshipId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${target}"/>`)
        const availableTwips = Math.max(0, Math.round(textWidthTwips - sizing.widthCm * TWIPS_PER_CM))
        const indentTwips = Math.min(availableTwips, Math.round(30 + indentUnit * 330))
        body.push(`<w:p><w:pPr><w:ind w:left="${indentTwips}"/></w:pPr>${drawing(relationshipId, info, sizing, block.alt ?? block.path, drawingId)}</w:p>`)
        figureCount += 1
        report.images.push({ path: block.path, target, width: info.width, height: info.height, widthCm: sizing.widthCm, heightCm: sizing.heightCm })
        break
      }
      case 'code': {
        report.styleIds.add('CodeBlock')
        for (const line of block.text.split('\n')) body.push(paragraph([line], 'CodeBlock'))
        break
      }
      case 'pagebreak':
        body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
        break
      default:
        throw new Error(`Unsupported block type: ${block.type}`)
    }
  }

  const pageSize = pageSizeName === 'Letter'
    ? '<w:pgSz w:w="12240" w:h="15840"/>'
    : '<w:pgSz w:w="11906" w:h="16838"/>'
  const sectionProperties = `<w:sectPr>${pageSize}<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/><w:cols w:space="720"/><w:docGrid w:linePitch="360"/></w:sectPr>`

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
<w:body>${body.join('')}${sectionProperties}</w:body></w:document>`

  const stylesXml = STYLES_XML
  const numberingXml = NUMBERING_XML
  const settingsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="${W_NS}"><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`

  const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/><Relationship Id="rIdSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>${rels.join('')}</Relationships>`

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`

  const author = String(identity.name ?? '').trim() || 'Student'
  const created = generatedAt.toISOString().replace(/\.\d+Z$/, 'Z')
  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeXml(spec.title ?? '')}</dc:title><dc:creator>${escapeXml(author)}</dc:creator><cp:lastModifiedBy>${escapeXml(author)}</cp:lastModifiedBy><cp:revision>2</cp:revision><dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${created}</dcterms:modified></cp:coreProperties>`

  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Template>Normal.dotm</Template><TotalTime>0</TotalTime><Application>Microsoft Office Word</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop><Company></Company><LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged><AppVersion>16.0000</AppVersion></Properties>`

  const entries = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'docProps/core.xml', data: coreXml },
    { name: 'docProps/app.xml', data: appXml },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/_rels/document.xml.rels', data: documentRels },
    { name: 'word/styles.xml', data: stylesXml },
    { name: 'word/numbering.xml', data: numberingXml },
    { name: 'word/settings.xml', data: settingsXml },
    ...media.map(item => ({ name: item.name, data: item.data, compress: false })),
  ]
  const buffer = writeZip(entries, { date: generatedAt })
  report.styleIds = [...report.styleIds].filter(styleId => ALLOWED_STYLES.includes(styleId))
  report.generatedAt = nowIso()
  return { buffer, report }
}

/**
 * Read a DOCX back into structure.
 * @param buffer - DOCX bytes.
 * @returns `{ headings, paragraphs, tables, images, text, styleIds, core, parts }`.
 */
export function inspectDocx(buffer) {
  const files = readZip(buffer)
  const documentXml = files.get('word/document.xml')?.toString('utf8')
  if (documentXml === undefined) throw new Error('DOCX has no word/document.xml')
  const document = parseXml(documentXml)
  const body = findFirst(document, 'w:body')
  const relsXml = files.get('word/_rels/document.xml.rels')?.toString('utf8') ?? ''
  const rels = new Map()
  for (const relationship of findAll(parseXml(relsXml), 'Relationship')) {
    rels.set(relationship.attrs.Id, relationship.attrs.Target)
  }
  const stylesXml = files.get('word/styles.xml')?.toString('utf8') ?? ''
  const stylesTree = parseXml(stylesXml)
  const styleIds = findAll(stylesTree, 'w:style').map(style => style.attrs['w:styleId']).filter(Boolean)
  const colorValues = [
    ...findAll(stylesTree, 'w:color').map(node => node.attrs['w:val']),
    ...findAll(document, 'w:color').map(node => node.attrs['w:val']),
  ].filter(Boolean)
  const coreXml = files.get('docProps/core.xml')?.toString('utf8') ?? ''
  const core = parseXml(coreXml)
  const coreProps = {
    creator: textContent(findFirst(core, 'dc:creator')),
    lastModifiedBy: textContent(findFirst(core, 'cp:lastModifiedBy')),
    description: textContent(findFirst(core, 'dc:description')),
    title: textContent(findFirst(core, 'dc:title')),
    created: textContent(findFirst(core, 'dcterms:created')),
    modified: textContent(findFirst(core, 'dcterms:modified')),
  }

  const headings = []
  const paragraphs = []
  const tables = []
  const images = []
  for (const child of body?.children ?? []) {
    if (child.name === 'w:p') {
      const paragraphInfo = readParagraph(child, rels)
      paragraphs.push(paragraphInfo)
      if (paragraphInfo.styleId.startsWith('Heading')) {
        const level = Number(paragraphInfo.styleId.replace('Heading', '')) || 1
        headings.push({ level, text: paragraphInfo.text.trim(), styleId: paragraphInfo.styleId })
      }
    } else if (child.name === 'w:tbl') {
      const rows = []
      for (const row of findAll(child, 'w:tr')) {
        const cells = []
        for (const cellNode of row.children.filter(node => node.name === 'w:tc')) {
          cells.push(findAll(cellNode, 'w:t').map(node => textContent(node)).join('').trim())
        }
        rows.push(cells)
      }
      tables.push(rows)
    }
  }
  for (const node of findAll(document, 'w:drawing')) {
    const docPr = findFirst(node, 'wp:docPr')
    const blip = findFirst(node, 'a:blip')
    const embed = blip?.attrs['r:embed']
    const target = embed === undefined ? undefined : rels.get(embed)
    images.push({ description: docPr?.attrs.descr ?? '', target })
  }
  const text = paragraphs.map(paragraph => paragraph.text).join('\n')
  return {
    headings,
    paragraphs,
    paragraphTexts: paragraphs.map(paragraph => paragraph.text),
    tables,
    images,
    text,
    styleIds,
    colorValues,
    core: coreProps,
    parts: [...files.keys()],
  }
}

/** Read one `w:p` node into style, alignment and flattened text. */
function readParagraph(node, rels) {
  const pPr = node.children.find(child => child.name === 'w:pPr')
  const styleNode = pPr?.children.find(child => child.name === 'w:pStyle')
  const styleId = styleNode?.attrs['w:val'] ?? 'Normal'
  const justify = pPr?.children.find(child => child.name === 'w:jc')?.attrs['w:val']
  const numbering = pPr?.children.find(child => child.name === 'w:numPr') !== undefined
  const text = flattenText(node, rels)
  return { styleId, align: justify, numbered: numbering, text }
}

/** Flatten run content, turning breaks and drawings into visible markers. */
function flattenText(node, rels) {
  let text = ''
  const walk = (current) => {
    for (const child of current.children) {
      if (child.name === 'w:t') text += textContent(child)
      else if (child.name === 'w:br') text += '\n'
      else if (child.name === 'w:tab') text += '\t'
      else if (child.name === 'w:drawing') {
        const blip = findFirst(child, 'a:blip')
        const target = blip === undefined ? '' : rels.get(blip.attrs['r:embed']) ?? ''
        text += `[image${target === '' ? '' : `:${target}`}]`
      } else if (child.name === 'w:fldSimple') text += textContent(child)
      else if (child.name !== 'w:pPr') walk(child)
    }
  }
  walk(node)
  return text
}
