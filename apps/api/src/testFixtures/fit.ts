/** Minimal FIT encoder for hand-built, synthetic test fixtures. */

export interface FitFixtureField {
  number: number;
  /** FIT base type byte, including the endian flag (for example 0x86). */
  baseType: number;
  value: number | string | number[];
}

export interface FitFixtureMessage {
  global: number;
  fields: FitFixtureField[];
  /** Emit a compressed-timestamp header with this 0..31 offset. */
  compressedOffset?: number;
}

export interface FitFixtureOptions {
  bigEndian?: boolean;
  headerSize?: 12 | 14;
  corruptFileCrc?: boolean;
  includeCrc?: boolean;
}

const BASE_WIDTHS: Readonly<Record<number, number>> = {
  0: 1,
  1: 1,
  2: 1,
  3: 2,
  4: 2,
  5: 4,
  6: 4,
  7: 1,
  8: 4,
  9: 8,
  10: 1,
  11: 2,
  12: 4,
  13: 1,
};

function baseWidth(baseType: number): number {
  const width = BASE_WIDTHS[baseType & 0x1f];
  if (width === undefined) {
    throw new Error(`Unsupported test base type ${baseType}`);
  }
  return width;
}

function fieldBytes(field: FitFixtureField, littleEndian: boolean): Uint8Array {
  const typeId = field.baseType & 0x1f;
  if (typeId === 7) {
    const encoded = new TextEncoder().encode(String(field.value));
    const padded = new Uint8Array(Math.max(encoded.length + 1, 2));
    padded.set(encoded);
    return padded;
  }
  const width = baseWidth(field.baseType);
  const values = Array.isArray(field.value) ? field.value : [field.value];
  const bytes = new Uint8Array(width * values.length);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => {
    const offset = index * width;
    const number = Number(value);
    switch (typeId) {
      case 0:
      case 2:
      case 7:
      case 10:
      case 13:
        view.setUint8(offset, number);
        break;
      case 1:
        view.setInt8(offset, number);
        break;
      case 3:
        view.setInt16(offset, number, littleEndian);
        break;
      case 4:
      case 11:
        view.setUint16(offset, number, littleEndian);
        break;
      case 5:
        view.setInt32(offset, number, littleEndian);
        break;
      case 6:
      case 12:
        view.setUint32(offset, number, littleEndian);
        break;
      case 8:
        view.setFloat32(offset, number, littleEndian);
        break;
      case 9:
        view.setFloat64(offset, number, littleEndian);
        break;
    }
  });
  return bytes;
}

function encodeMessage(
  message: FitFixtureMessage,
  local: number,
  littleEndian: boolean,
): number[] {
  const out: number[] = [];
  const encodedFields = message.fields.map((field) => ({
    field,
    bytes: fieldBytes(field, littleEndian),
  }));
  out.push(0x40 | local);
  out.push(0);
  out.push(littleEndian ? 0 : 1);
  if (littleEndian) {
    out.push(message.global & 0xff, (message.global >> 8) & 0xff);
  } else {
    out.push((message.global >> 8) & 0xff, message.global & 0xff);
  }
  out.push(encodedFields.length);
  for (const { field, bytes } of encodedFields) {
    out.push(field.number, bytes.length, field.baseType);
  }
  if (message.compressedOffset !== undefined) {
    out.push(0x80 | ((local & 0x03) << 5) | (message.compressedOffset & 0x1f));
    for (const { field, bytes } of encodedFields) {
      if (field.number === 253) {
        continue;
      }
      out.push(...bytes);
    }
  } else {
    out.push(local & 0x0f);
    for (const { bytes } of encodedFields) {
      out.push(...bytes);
    }
  }
  return out;
}

function crc16(bytes: readonly number[]): number {
  let value = 0;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? (value >>> 1) ^ 0xa001 : value >>> 1;
    }
  }
  return value;
}

/** Field builders for the common FIT types used in activity fixtures. */
export const fitField = {
  uint8: (number: number, value: number): FitFixtureField => ({
    number,
    baseType: 0x02,
    value,
  }),
  sint8: (number: number, value: number): FitFixtureField => ({
    number,
    baseType: 0x01,
    value,
  }),
  uint16: (number: number, value: number): FitFixtureField => ({
    number,
    baseType: 0x84,
    value,
  }),
  sint16: (number: number, value: number): FitFixtureField => ({
    number,
    baseType: 0x83,
    value,
  }),
  uint32: (number: number, value: number): FitFixtureField => ({
    number,
    baseType: 0x86,
    value,
  }),
  sint32: (number: number, value: number): FitFixtureField => ({
    number,
    baseType: 0x85,
    value,
  }),
  uint16Array: (number: number, value: number[]): FitFixtureField => ({
    number,
    baseType: 0x84,
    value,
  }),
  string: (number: number, value: string): FitFixtureField => ({
    number,
    baseType: 0x07,
    value,
  }),
};

/** Builds one FIT file from synthetic messages, with valid CRCs by default. */
export function fitFixture(
  messages: readonly FitFixtureMessage[],
  options: FitFixtureOptions = {},
): Uint8Array {
  const littleEndian = options.bigEndian !== true;
  const headerSize = options.headerSize ?? 14;
  const body: number[] = [];
  for (const message of messages) {
    body.push(...encodeMessage(message, 0, littleEndian));
  }
  const header = new Uint8Array(headerSize);
  header[0] = headerSize;
  header[1] = 0x20;
  header[2] = 0x00;
  header[3] = 0x00;
  new DataView(header.buffer).setUint32(4, body.length, true);
  header.set(new TextEncoder().encode(".FIT"), 8);
  if (headerSize === 14) {
    const headerCrc = crc16([...header.subarray(0, 12)]);
    new DataView(header.buffer).setUint16(12, headerCrc, true);
  }
  const preCrc = [...header, ...body];
  const fileCrc = crc16(preCrc);
  const expected = options.corruptFileCrc ? fileCrc ^ 0xffff : fileCrc;
  const bytes = new Uint8Array(
    preCrc.length + (options.includeCrc === false ? 0 : 2),
  );
  bytes.set(preCrc);
  if (options.includeCrc !== false) {
    new DataView(bytes.buffer).setUint16(preCrc.length, expected, true);
  }
  return bytes;
}
