// Draws the extension and app icons into extension/images and the Safari app.
// Usage: xcrun swift scripts/make-icons.swift
import AppKit
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

enum Variant { case app, ext }

let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

func color(_ hex: UInt32, _ alpha: CGFloat = 1) -> CGColor {
  CGColor(
    srgbRed: CGFloat((hex >> 16) & 0xff) / 255,
    green: CGFloat((hex >> 8) & 0xff) / 255,
    blue: CGFloat(hex & 0xff) / 255,
    alpha: alpha
  )
}

func gradient(_ stops: [(UInt32, CGFloat)]) -> CGGradient {
  CGGradient(
    colorsSpace: sRGB,
    colors: stops.map { color($0.0) } as CFArray,
    locations: stops.map { $0.1 }
  )!
}

// Everything is drawn on a 1024 canvas. Like Apple's macOS icon template, the app icon's
// rounded square is 824 wide with continuous corners, leaving room for its shadow.
let canvas: CGFloat = 1024
let tile = CGRect(x: 100, y: 100, width: 824, height: 824)
let tileShape = RoundedRectangle(cornerRadius: 185.4, style: .continuous).path(in: tile).cgPath

let backgroundGradient = gradient([(0x3e3c49, 0), (0x1c1b21, 1)])
let badgeGradient = gradient([(0xffd96e, 0), (0xf0a012, 1)])
let glyphColor = color(0xf4f4f7)
let checkColor = color(0x211f26)

func strokeWidth(for pixels: Int) -> CGFloat {
  switch pixels {
  case ..<24: return 92
  case ..<48: return 76
  case ..<96: return 64
  default: return 56
  }
}

func drawGlyph(in ctx: CGContext, strokeWidth sw: CGFloat) {
  let ringRadius: CGFloat = 62
  let left: CGFloat = 313
  let top: CGFloat = 300
  let bottom: CGFloat = 672
  let badgeCenter = CGPoint(x: 649, y: bottom)
  let badgeRadius: CGFloat = 152
  let turnRadius: CGFloat = 112
  let arrowTip = left + ringRadius + sw / 2 + 44
  let arrowArm: CGFloat = 84

  ctx.setStrokeColor(glyphColor)
  ctx.setLineWidth(sw)
  ctx.setLineJoin(.round)

  // Source branch: two commits joined by a line.
  ctx.setLineCap(.butt)
  ctx.move(to: CGPoint(x: left, y: top + ringRadius))
  ctx.addLine(to: CGPoint(x: left, y: bottom - ringRadius))
  ctx.strokePath()
  for y in [top, bottom] {
    ctx.strokeEllipse(in: CGRect(
      x: left - ringRadius, y: y - ringRadius, width: ringRadius * 2, height: ringRadius * 2
    ))
  }

  // Merge request: from the approved commit, up and back towards the source branch.
  ctx.setLineCap(.round)
  let branch = CGMutablePath()
  branch.move(to: badgeCenter)
  branch.addLine(to: CGPoint(x: badgeCenter.x, y: top + turnRadius))
  branch.addArc(
    tangent1End: CGPoint(x: badgeCenter.x, y: top),
    tangent2End: CGPoint(x: arrowTip, y: top),
    radius: turnRadius
  )
  branch.addLine(to: CGPoint(x: arrowTip, y: top))
  branch.move(to: CGPoint(x: arrowTip + arrowArm, y: top - arrowArm))
  branch.addLine(to: CGPoint(x: arrowTip, y: top))
  branch.addLine(to: CGPoint(x: arrowTip + arrowArm, y: top + arrowArm))
  ctx.addPath(branch)
  ctx.strokePath()

  // The approved commit: the amber "Approved by you" check.
  let badge = CGRect(
    x: badgeCenter.x - badgeRadius, y: badgeCenter.y - badgeRadius,
    width: badgeRadius * 2, height: badgeRadius * 2
  )
  ctx.saveGState()
  ctx.addEllipse(in: badge)
  ctx.clip()
  ctx.drawLinearGradient(
    badgeGradient,
    start: CGPoint(x: badge.midX, y: badge.minY),
    end: CGPoint(x: badge.midX, y: badge.maxY),
    options: []
  )
  ctx.restoreGState()

  let r = badgeRadius
  ctx.setStrokeColor(checkColor)
  ctx.setLineWidth(max(sw * 0.86, 48))
  ctx.move(to: CGPoint(x: badgeCenter.x - 0.44 * r, y: badgeCenter.y + 0.02 * r))
  ctx.addLine(to: CGPoint(x: badgeCenter.x - 0.12 * r, y: badgeCenter.y + 0.34 * r))
  ctx.addLine(to: CGPoint(x: badgeCenter.x + 0.46 * r, y: badgeCenter.y - 0.30 * r))
  ctx.strokePath()
}

func render(_ pixels: Int, _ variant: Variant) -> CGImage {
  let ctx = CGContext(
    data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0,
    space: sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  )!
  let scale = CGFloat(pixels) / canvas
  ctx.translateBy(x: 0, y: CGFloat(pixels))
  ctx.scaleBy(x: scale, y: -scale)

  if variant == .ext {
    // Safari shows extension icons on their own, so the tile fills the image.
    let margin = canvas * 0.03
    let fit = (canvas - margin * 2) / tile.width
    ctx.translateBy(x: margin, y: margin)
    ctx.scaleBy(x: fit, y: fit)
    ctx.translateBy(x: -tile.minX, y: -tile.minY)
  } else {
    // Shadow offsets and blur are in device pixels, with y pointing up.
    ctx.saveGState()
    ctx.setShadow(
      offset: CGSize(width: 0, height: -10 * scale), blur: 22 * scale, color: color(0x000000, 0.32)
    )
    ctx.addPath(tileShape)
    ctx.setFillColor(color(0x1c1b21))
    ctx.fillPath()
    ctx.restoreGState()
  }

  ctx.saveGState()
  ctx.addPath(tileShape)
  ctx.clip()
  ctx.drawLinearGradient(
    backgroundGradient,
    start: CGPoint(x: tile.midX, y: tile.minY),
    end: CGPoint(x: tile.midX, y: tile.maxY),
    options: []
  )
  drawGlyph(in: ctx, strokeWidth: strokeWidth(for: pixels))
  ctx.restoreGState()

  return ctx.makeImage()!
}

func write(_ image: CGImage, _ url: URL) {
  try! FileManager.default.createDirectory(
    at: url.deletingLastPathComponent(), withIntermediateDirectories: true
  )
  let destination = CGImageDestinationCreateWithURL(
    url as CFURL, UTType.png.identifier as CFString, 1, nil
  )!
  CGImageDestinationAddImage(destination, image, nil)
  guard CGImageDestinationFinalize(destination) else { fatalError("Could not write \(url.path)") }
}

let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
let app = repo.appendingPathComponent("safari/GitLab Approved by You")
for points in [16, 32, 128, 256, 512] {
  for scale in [1, 2] {
    write(render(points * scale, .app), app.appendingPathComponent(
      "Assets.xcassets/AppIcon.appiconset/mac-icon-\(points)@\(scale)x.png"
    ))
  }
}
write(render(384, .app), app.appendingPathComponent("Resources/Icon.png"))
for pixels in [16, 32, 48, 64, 96, 128, 256, 512] {
  write(render(pixels, .ext), repo.appendingPathComponent("extension/images/icon-\(pixels).png"))
}
print("Updated the icons in extension/images and safari/")
