import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const logoPath = join(import.meta.dir, "..", "public", "logo.png");
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const MAX_DIMENSION = 300;

describe("public bitmap logo", () => {
  it("is a PNG no bigger than 300x300 pixels", () => {
    const bytes = readFileSync(logoPath);

    expect(bytes.subarray(0, PNG_SIGNATURE.length)).toEqual(PNG_SIGNATURE);
    expect(bytes.subarray(12, 16).toString("ascii")).toBe("IHDR");
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
    expect(width).toBeLessThanOrEqual(MAX_DIMENSION);
    expect(height).toBeLessThanOrEqual(MAX_DIMENSION);
  });
});
