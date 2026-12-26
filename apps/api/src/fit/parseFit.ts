import { AthleteFacingError } from "../http/errors.js";

export const FIT_EPOCH_SECONDS = 631_065_600;

/** Global messages the activity mapper reads; all others are skipped. */
const KEPT_MESSAGE_NUMBERS = new Set([0, 12, 18, 19, 20, 21, 34, 225]);

/** Base type widths indexed by the five-bit FIT base type id. */
const BASE_TYPE_WIDTHS: Readonly<Record<number, number>> = {
  0: 1, // enum
  1: 1, // sint8
  2: 1, // uint8
  3: 2, // sint16
  4: 2, // uint16
  5: 4, // sint32
  6: 4, // uint32
  7: 1, // string (per byte)
  8: 4, // float32
  9: 8, // float64
  10: 1, // uint8z
  11: 2, // uint16z
  12: 4, // uint32z
  13: 1, // byte
};

const CRC_TABLE = buildCrcTable();

export type FitFieldValue = number | string | Array<number | string | null>;

export interface FitMessage {
  globalMessageNumber: number;
  fields: ReadonlyMap<number, FitFieldValue>;
}

export interface ParsedFit {
  fileIds: FitMessage[];
  sports: FitMessage[];
  sessions: FitMessage[];
  laps: FitMessage[];
  records: FitMessage[];
  events: FitMessage[];
  activities: FitMessage[];
  sets: FitMessage[];
}

/** A FIT file that cannot be read as a complete activity file. */
export class FitParseError extends AthleteFacingError {
  constructor(message: string) {
    super(message);
    this.name = "FitParseError";
  }
}

interface FitFieldDefinition {
  fieldNumber: number;
  size: number;
  baseType: number;
}

interface FitDefinition {
  globalMessageNumber: number;
  littleEndian: boolean;
  fields: FitFieldDefinition[];
  developerFieldSizes: number[];
}

interface FitHeader {
  headerSize: number;
  dataEnd: number;
}

interface ParseState {
  bytes: Uint8Array;
  view: DataView;
  dataEnd: number;
  cursor: number;
  definitions: Map<number, FitDefinition>;
  messages: ParsedFit;
  lastTimestamp: number | undefined;
}

/**
 * Decodes one FIT activity file. Validates its header and CRC when present,
 * decodes definition/data records, and keeps only the messages the activity
 * mapper needs. Throws a {@link FitParseError} for a damaged or non-FIT file.
 */
export function parseFit(bytes: Uint8Array): ParsedFit {
  const header = validateHeader(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const state: ParseState = {
    bytes,
    view,
    dataEnd: header.dataEnd,
    cursor: header.headerSize,
    definitions: new Map(),
    messages: emptyParsedFit(),
    lastTimestamp: undefined,
  };
  while (state.cursor < state.dataEnd) {
    readRecord(state);
  }
  return state.messages;
}

function emptyParsedFit(): ParsedFit {
  return {
    fileIds: [],
    sports: [],
    sessions: [],
    laps: [],
    records: [],
    events: [],
    activities: [],
    sets: [],
  };
}

function validateHeader(bytes: Uint8Array): FitHeader {
  if (bytes.length < 12) {
    throw new FitParseError("The FIT file is too short to be valid.");
  }
  const headerSize = bytes[0];
  if (headerSize !== 12 && headerSize !== 14) {
    throw new FitParseError("The FIT file has an invalid header.");
  }
  if (bytes.length < headerSize) {
    throw new FitParseError("The FIT file is incomplete.");
  }
  const signature = String.fromCharCode(
    bytes[8] ?? 0,
    bytes[9] ?? 0,
    bytes[10] ?? 0,
    bytes[11] ?? 0,
  );
  if (signature !== ".FIT") {
    throw new FitParseError(
      "This is not a FIT file. Only FIT activity files are supported.",
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dataLength = view.getUint32(4, true);
  const dataEnd = headerSize + dataLength;
  if (dataEnd > bytes.length) {
    throw new FitParseError("The FIT file is incomplete or damaged.");
  }
  if (
    headerSize === 14 &&
    bytes.length >= 14 &&
    view.getUint16(12, true) !== 0 &&
    crc16(bytes.subarray(0, 12)) !== view.getUint16(12, true)
  ) {
    throw new FitParseError("The FIT file header checksum is invalid.");
  }
  if (dataEnd + 2 <= bytes.length) {
    const expected = view.getUint16(dataEnd, true);
    if (crc16(bytes.subarray(0, dataEnd)) !== expected) {
      throw new FitParseError("The FIT file checksum is invalid.");
    }
  }
  return { headerSize, dataEnd };
}

function readRecord(state: ParseState): void {
  const header = takeByte(state);
  if ((header & 0x80) === 0) {
    if ((header & 0x40) !== 0) {
      readDefinition(state, header);
      return;
    }
    if ((header & 0x20) !== 0) {
      throw new FitParseError("The FIT file has an invalid data record.");
    }
    readDataMessage(state, header & 0x0f, undefined);
    return;
  }
  const localMessageNumber = (header >> 5) & 0x03;
  const timeOffset = header & 0x1f;
  const timestamp = compressedTimestamp(state.lastTimestamp, timeOffset);
  state.lastTimestamp = timestamp;
  readDataMessage(state, localMessageNumber, timestamp);
}

function compressedTimestamp(
  previous: number | undefined,
  offset: number,
): number {
  if (previous === undefined) {
    throw new FitParseError(
      "The FIT file has an invalid compressed timestamp.",
    );
  }
  let timestamp = Math.floor(previous / 32) * 32 + offset;
  if (timestamp < previous) {
    timestamp += 32;
  }
  return timestamp;
}

function readDefinition(state: ParseState, header: number): void {
  const localMessageNumber = header & 0x0f;
  if (takeByte(state) !== 0) {
    throw new FitParseError("The FIT file has an invalid definition record.");
  }
  const architecture = takeByte(state);
  if (architecture > 1) {
    throw new FitParseError("The FIT file has an invalid definition record.");
  }
  const littleEndian = architecture === 0;
  const globalMessageNumber = littleEndian
    ? takeByte(state) | (takeByte(state) << 8)
    : (takeByte(state) << 8) | takeByte(state);
  const fieldCount = takeByte(state);
  const fields: FitFieldDefinition[] = [];
  for (let index = 0; index < fieldCount; index += 1) {
    const field = {
      fieldNumber: takeByte(state),
      size: takeByte(state),
      baseType: takeByte(state),
    };
    if (field.size === 0) {
      throw new FitParseError("The FIT file has an invalid field definition.");
    }
    fields.push(field);
  }
  const developerFieldSizes: number[] = [];
  if ((header & 0x20) !== 0) {
    const count = takeByte(state);
    for (let index = 0; index < count; index += 1) {
      takeByte(state); // developer field number
      const size = takeByte(state);
      takeByte(state); // developer data index
      if (size === 0) {
        throw new FitParseError("The FIT file has an invalid developer field.");
      }
      developerFieldSizes.push(size);
    }
  }
  state.definitions.set(localMessageNumber, {
    globalMessageNumber,
    littleEndian,
    fields,
    developerFieldSizes,
  });
}

function readDataMessage(
  state: ParseState,
  localMessageNumber: number,
  compressedTimestampValue: number | undefined,
): void {
  const definition = state.definitions.get(localMessageNumber);
  if (definition === undefined) {
    throw new FitParseError(
      "The FIT file has a data record without a definition.",
    );
  }
  const keep = KEPT_MESSAGE_NUMBERS.has(definition.globalMessageNumber);
  const fields = new Map<number, FitFieldValue>();
  let timestamp = compressedTimestampValue;
  for (const field of definition.fields) {
    if (compressedTimestampValue !== undefined && field.fieldNumber === 253) {
      continue;
    }
    const raw = takeBytes(state, field.size);
    if (field.fieldNumber === 253) {
      timestamp = readNumber(raw, field, definition.littleEndian);
      state.lastTimestamp = timestamp;
      if (compressedTimestampValue !== undefined) {
        continue;
      }
    }
    if (keep) {
      const value = readFieldValue(raw, field, definition.littleEndian);
      if (value !== undefined) {
        fields.set(field.fieldNumber, value);
      }
    }
  }
  for (const size of definition.developerFieldSizes) {
    takeBytes(state, size);
  }
  if (!keep) {
    return;
  }
  if (timestamp !== undefined && !fields.has(253)) {
    fields.set(253, timestamp);
  }
  pushMessage(state.messages, definition.globalMessageNumber, fields);
}

function readFieldValue(
  raw: Uint8Array,
  field: FitFieldDefinition,
  littleEndian: boolean,
): FitFieldValue | undefined {
  const typeId = field.baseType & 0x1f;
  if (typeId === 7) {
    return readString(raw);
  }
  const width = BASE_TYPE_WIDTHS[typeId];
  if (width === undefined || width > 4 || raw.length % width !== 0) {
    return undefined;
  }
  const count = raw.length / width;
  const values: Array<number | null> = [];
  for (let index = 0; index < count; index += 1) {
    values.push(readScalar(raw, index * width, typeId, littleEndian));
  }
  if (count === 1) {
    const value = values[0];
    return value === null || value === undefined ? undefined : value;
  }
  return values;
}

function readNumber(
  raw: Uint8Array,
  field: FitFieldDefinition,
  littleEndian: boolean,
): number | undefined {
  const value = readFieldValue(raw, field, littleEndian);
  return typeof value === "number" ? value : undefined;
}

function readString(raw: Uint8Array): string | undefined {
  let end = raw.indexOf(0);
  if (end === -1) {
    end = raw.length;
  }
  const value = new TextDecoder().decode(raw.subarray(0, end)).trim();
  return value === "" ? undefined : value;
}

function readScalar(
  raw: Uint8Array,
  offset: number,
  typeId: number,
  littleEndian: boolean,
): number | null {
  const view = new DataView(
    raw.buffer,
    raw.byteOffset + offset,
    raw.byteLength - offset,
  );
  switch (typeId) {
    case 0:
    case 2:
    case 13: {
      const value = view.getUint8(0);
      return value === 0xff ? null : value;
    }
    case 1:
      return invalidSigned8(view) ? null : view.getInt8(0);
    case 3: {
      const value = view.getInt16(0, littleEndian);
      return value === 0x7fff ? null : value;
    }
    case 4: {
      const value = view.getUint16(0, littleEndian);
      return value === 0xffff ? null : value;
    }
    case 5: {
      const value = view.getInt32(0, littleEndian);
      return value === 0x7fffffff ? null : value;
    }
    case 6: {
      const value = view.getUint32(0, littleEndian);
      return value === 0xffffffff ? null : value;
    }
    case 8: {
      const value = view.getFloat32(0, littleEndian);
      return Number.isFinite(value) ? value : null;
    }
    case 9:
      // float64 is decoded only for completeness; no mapped field uses it.
      return null;
    case 10: {
      const value = view.getUint8(0);
      return value === 0 ? null : value;
    }
    case 11: {
      const value = view.getUint16(0, littleEndian);
      return value === 0 ? null : value;
    }
    case 12: {
      const value = view.getUint32(0, littleEndian);
      return value === 0 ? null : value;
    }
    default:
      return null;
  }
}

function invalidSigned8(view: DataView): boolean {
  return view.getUint8(0) === 0x7f;
}

function takeByte(state: ParseState): number {
  return takeBytes(state, 1)[0] ?? 0;
}

function takeBytes(state: ParseState, size: number): Uint8Array {
  if (state.cursor + size > state.dataEnd) {
    throw new FitParseError("The FIT file is incomplete or damaged.");
  }
  const bytes = state.bytes.subarray(state.cursor, state.cursor + size);
  state.cursor += size;
  return bytes;
}

function pushMessage(
  messages: ParsedFit,
  globalMessageNumber: number,
  fields: Map<number, FitFieldValue>,
): void {
  const message: FitMessage = { globalMessageNumber, fields };
  switch (globalMessageNumber) {
    case 0:
      messages.fileIds.push(message);
      break;
    case 12:
      messages.sports.push(message);
      break;
    case 18:
      messages.sessions.push(message);
      break;
    case 19:
      messages.laps.push(message);
      break;
    case 20:
      messages.records.push(message);
      break;
    case 21:
      messages.events.push(message);
      break;
    case 34:
      messages.activities.push(message);
      break;
    case 225:
      messages.sets.push(message);
      break;
  }
}

function buildCrcTable(): Uint16Array {
  const table = new Uint16Array(256);
  for (let byte = 0; byte < 256; byte += 1) {
    let value = byte;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? (value >>> 1) ^ 0xa001 : value >>> 1;
    }
    table[byte] = value;
  }
  return table;
}

function crc16(bytes: Uint8Array): number {
  let value = 0;
  for (const byte of bytes) {
    value = (value >>> 8) ^ (CRC_TABLE[(value ^ byte) & 0xff] ?? 0);
  }
  return value;
}
