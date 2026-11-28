import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';

/** Alpha evidence only: a supported segment, never proof of sheath anatomy. */
function inspectRightEdge(png) {
  const minimumRun = Math.max(3, Math.ceil(png.height * 0.02));
  let run = 0,
    longestRun = 0,
    gaps = 0,
    supportedPixels = 0;
  for (let y = 0; y < png.height; y++) {
    const edgeAlpha = png.data[(y * png.width + png.width - 1) * 4 + 3];
    let innerAlpha = 0;
    for (let dx = 1; dx <= Math.min(3, png.width - 1); dx++)
      innerAlpha = Math.max(
        innerAlpha,
        png.data[(y * png.width + png.width - 1 - dx) * 4 + 3]
      );
    // An antialiased edge counts only when backed by opaque interior pixels.
    if (edgeAlpha >= 32 && innerAlpha >= 128) {
      supportedPixels++;
      run++;
      gaps = 0;
      longestRun = Math.max(longestRun, run);
    } else if (run && gaps < 2) {
      gaps++;
    } else {
      run = 0;
      gaps = 0;
    }
  }
  return {
    status: longestRun >= minimumRun ? 'EDGE_EVIDENCE_PRESENT' : 'NEEDS_REVIEW',
    supportedPixels,
    longestSupportedRun: longestRun,
    minimumRun,
    semanticVerification:
      'MANUAL_REQUIRED: edge pixels must belong to intact sheath/body',
    automaticRegeneration: false,
  };
}

/** Decode pixels and CRCs. Requested API dimensions are advisory, never a validity gate. */
export function validateCableImagePng(buffer, config) {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 33 ||
    !buffer
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    throw new Error('Expected a PNG file');
  const widthHeader = buffer.readUInt32BE(16),
    heightHeader = buffer.readUInt32BE(20);
  if (widthHeader <= 0 || heightHeader <= 0)
    throw new Error('PNG dimensions must be positive');
  if (widthHeader * heightHeader > 16_000_000)
    throw new Error('PNG exceeds the pixel limit');
  let png;
  try {
    png = PNG.sync.read(buffer, { checkCRC: true });
  } catch {
    throw new Error('PNG cannot be decoded or has invalid CRC');
  }
  let hasTransparencyChunk = false;
  for (let offset = 8; offset + 12 <= buffer.length; ) {
    const length = buffer.readUInt32BE(offset);
    if (buffer.toString('ascii', offset + 4, offset + 8) === 'tRNS')
      hasTransparencyChunk = true;
    offset += length + 12;
  }
  const hasAlphaChannel = !!png.alpha || hasTransparencyChunk;
  if (config.background === 'transparent' && !hasAlphaChannel)
    throw new Error(
      'PNG has no alpha channel for requested transparent background'
    );
  let transparent = 0,
    nonOpaque = 0,
    foreground = 0;
  let marginPixels = 0,
    marginHaze = 0;
  let minX = png.width,
    minY = png.height,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < png.height; y++)
    for (let x = 0; x < png.width; x++) {
      const alpha = png.data[(y * png.width + x) * 4 + 3];
      if (x < png.width * 0.025 || y < png.height * 0.015 || y >= png.height * 0.985) {
        marginPixels++;
        if (alpha > 8 && alpha < 224) marginHaze++;
      }
      if (alpha <= 8) transparent++;
      if (alpha < 255) nonOpaque++;
      if (alpha >= 32) {
        foreground++;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  const count = png.width * png.height;
  const warnings = [];
  const limits = config.validation || {};
  if (config.background === 'transparent' && marginHaze / marginPixels > 0.12)
    warnings.push('Broad translucent residue at the top, bottom or left frame margin; inspect for haze or glow');
  if (
    config.background === 'transparent' &&
    transparent / count < (limits.minimumTransparentRatio ?? 0.15)
  )
    warnings.push(
      'PNG lacks sufficient real background transparency; visual review required'
    );
  if (foreground / count < (limits.minimumForegroundRatio ?? 0.04))
    warnings.push('PNG subject is empty or too small; visual review required');
  const margin = limits.minimumMarginRatio ?? 0.02;
  if (
    foreground &&
    (minX < png.width * margin ||
      minY < png.height * margin ||
      (!config.composition?.rightEdgeCrop &&
        maxX >= png.width * (1 - margin)) ||
      maxY >= png.height * (1 - margin))
  )
    warnings.push('PNG subject touches the frame margin; review cropping');
  const rightEdgeCheck = inspectRightEdge(png);
  if (
    config.composition?.rightEdgeCrop &&
    foreground &&
    rightEdgeCheck.status === 'NEEDS_REVIEW'
  )
    warnings.push(
      'Intact jacket does not reach the right edge; visual review required'
    );
  let rightEdgeForeground = 0;
  for (let y = 0; y < png.height; y++)
    if (png.data[(y * png.width + png.width - 1) * 4 + 3] >= 32)
      rightEdgeForeground++;
  return {
    width: png.width,
    height: png.height,
    requested_size: config.size,
    has_alpha_channel: hasAlphaChannel,
    touches_right_edge: rightEdgeForeground > 0,
    right_edge_foreground_ratio: rightEdgeForeground / png.height,
    compositionCheck: {
      rightEdge: {
        ...rightEdgeCheck,
        required: !!config.composition?.rightEdgeCrop,
      },
      leftTips: {
        status:
          foreground && minX >= Math.max(1, Math.ceil(png.width * 0.005))
            ? 'LEFT_MARGIN_PRESENT'
            : 'NEEDS_REVIEW',
        semanticVerification: 'MANUAL_REQUIRED: all metal tips fully visible',
      },
      framing: foreground ? {
        horizontalCanvas: png.width > png.height,
        occupiedWidthRatio: (maxX - minX + 1) / png.width,
        leftMarginRatio: minX / png.width,
        topMarginRatio: minY / png.height,
        bottomMarginRatio: (png.height - maxY - 1) / png.height,
        semanticVerification: 'MANUAL_REQUIRED: alpha bounds can include residual background',
      } : null,
      automaticRegeneration: false,
    },
    has_transparency: nonOpaque > 0,
    transparent_ratio: transparent / count,
    non_opaque_ratio: nonOpaque / count,
    foreground_ratio: foreground / count,
    bounds: foreground ? { minX, minY, maxX, maxY } : null,
    warnings,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    bytes: buffer.length,
  };
}
