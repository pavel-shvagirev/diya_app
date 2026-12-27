import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..', '..');

describe('macOS release icon', () => {
  it('uses a full-bleed 1024x1024 opaque RGB icon so macOS applies its own mask without padding', () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    const iconRel: string = pkg.build.mac.icon;
    expect(iconRel).toBe('build/icon-mac.png');

    // PNG signature (8 bytes) + IHDR length/type (8) + width, height, bit depth, colour type.
    const header = readFileSync(path.join(root, iconRel)).subarray(16, 26);
    expect(header.readUInt32BE(0)).toBe(1024);
    expect(header.readUInt32BE(4)).toBe(1024);
    expect(header[8]).toBe(8);
    expect(header[9]).toBe(2); // truecolour RGB: no alpha channel, so no transparent margin
  });
});
