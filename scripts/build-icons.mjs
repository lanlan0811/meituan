// 生成应用图标与托盘图标：SVG 设计稿 → 多尺寸 PNG → build/icon.ico
//
// 用法：pnpm icons
// 依赖本机 Edge/Chrome（puppeteer-core 渲染 SVG），不能用 EDGE_PATH 时自动探测。
//
// 设计（画布「应用图标」页面的 A + C 双形态）：
//   A 字母 M，透明底 —— 托盘用，16px 下退化成三笔实心，不会被插值糊掉
//   C M 装进近黑圆角块 —— 窗口 / 任务栏 / 安装包用
// 改图标时只改下面 ART 里的 path，重跑本脚本即可，不要再去 main.cjs 里画位图。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'

const OUT_DIR = 'build'

/** 48×48 设计网格里的字母 M：笔画 8、V 收到 y=30。
 *  16px 下实测（对比笔画 7/9、V 深浅共四版）这一版结构最清楚：
 *  更细会被插值糊成灰，更粗则中间 V 的凹陷被填掉。 */
const M_PATH = 'M8 9h8l8 9 8-9h8v30h-8V22l-8 9-8-9v17H8z'

const ART = {
  /** A：透明底 M（托盘） */
  mark: (color) => `<path d="${M_PATH}" fill="${color}"/>`,
  /** C：近黑圆角块 + 白色 M（应用图标）。块内 M 按同一比例缩到 24×21，V 深 6 */
  tile: (color) => `<rect x="0" y="0" width="48" height="48" rx="11" fill="${color}"/>` +
    `<path d="M12 14h6l6 7 6-7h6v21h-6V22l-6 7-6-7v13h-6z" fill="#ffffff"/>`,
}

const INK = '#18181b'
const PAPER = '#ffffff'

/** ICO 容器里塞 PNG（Vista 起支持），比传统 BMP 简单且能带完整 alpha */
function buildIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // 1 = icon
  header.writeUInt16LE(images.length, 4)

  const entries = []
  let offset = 6 + 16 * images.length
  for (const { size, buffer } of images) {
    const entry = Buffer.alloc(16)
    entry.writeUInt8(size >= 256 ? 0 : size, 0) // 0 表示 256
    entry.writeUInt8(size >= 256 ? 0 : size, 1)
    entry.writeUInt8(0, 2) // 调色板数
    entry.writeUInt8(0, 3) // 保留
    entry.writeUInt16LE(1, 4) // 色彩平面
    entry.writeUInt16LE(32, 6) // 位深
    entry.writeUInt32LE(buffer.length, 8)
    entry.writeUInt32LE(offset, 12)
    entries.push(entry)
    offset += buffer.length
  }

  return Buffer.concat([header, ...entries, ...images.map((item) => item.buffer)])
}

function findBrowser() {
  const candidates = [
    process.env.EDGE_PATH,
    process.env.CHROME_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  ].filter(Boolean)
  const found = candidates.find((file) => existsSync(file))
  if (!found) {
    console.error('没找到 Edge/Chrome：用 EDGE_PATH 或 CHROME_PATH 指定可执行文件后重试')
    process.exit(1)
  }
  return found
}

const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true })

/** 按精确像素尺寸渲染一段 SVG，返回 PNG buffer */
async function render(svgBody, size) {
  const page = await browser.newPage()
  await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 })
  await page.setContent(
    `<html><body style="margin:0;background:transparent">
      <svg width="${size}" height="${size}" viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg"
           style="display:block" stroke-linejoin="round" stroke-linecap="round">${svgBody}</svg>
    </body></html>`,
    { waitUntil: 'domcontentloaded' },
  )
  const buffer = await page.screenshot({ omitBackground: true })
  await page.close()
  return buffer
}

mkdirSync(OUT_DIR, { recursive: true })
const written = []

// ---------- 1. 应用图标：icon.ico（16 → 256）+ 一张 256 PNG 备用 ----------
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
const tileImages = []
for (const size of ICO_SIZES) {
  const buffer = await render(ART.tile(INK), size)
  tileImages.push({ size, buffer })
  if (size === 256) {
    writeFileSync(path.join(OUT_DIR, 'icon.png'), buffer)
    written.push('build/icon.png (256)')
  }
}
writeFileSync(path.join(OUT_DIR, 'icon.ico'), buildIco(tileImages))
written.push(`build/icon.ico (${ICO_SIZES.join('/')})`)

// ---------- 2. 托盘图标：透明底 M，深浅两套，各带 @2x ----------
// 浅色任务栏要深色图标，深色任务栏要白色图标；只给一张会因为主题切换而"消失"
const TRAY_SETS = [
  { name: 'tray-for-light', color: INK, note: '深色图标，用于浅色任务栏' },
  { name: 'tray-for-dark', color: PAPER, note: '白色图标，用于深色任务栏' },
]
for (const set of TRAY_SETS) {
  for (const [suffix, size] of [['', 16], ['@2x', 32]]) {
    const buffer = await render(ART.mark(set.color), size)
    writeFileSync(path.join(OUT_DIR, `${set.name}${suffix}.png`), buffer)
    written.push(`build/${set.name}${suffix}.png (${size})`)
  }
  written.push(`  └ ${set.note}`)
}

await browser.close()
console.log('已生成：')
for (const line of written) console.log(`  ${line}`)
