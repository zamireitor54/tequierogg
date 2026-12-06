// Escritor ZIP mínimo (deflate, nombres UTF-8, sin ZIP64): suficiente para empaquetar el código sin dependencias ni programas externos.
import zlib from 'node:zlib';

const dosTime = (d) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
const dosDate = (d) => (((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;

function record(size, fields) {
  const buf = Buffer.alloc(size);
  let at = 0;
  for (const [bytes, value] of fields) { if (bytes === 2) buf.writeUInt16LE(value, at); else buf.writeUInt32LE(value >>> 0, at); at += bytes; }
  return buf;
}

/** entries: [{ name: 'carpeta/archivo', data: Buffer, mtime?: Date }] → Buffer con el ZIP. */
export function createZip(entries) {
  if (entries.length > 0xfffe) throw new Error('Demasiados archivos para un ZIP sin ZIP64');
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data, mtime = new Date() } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const method = packed.length < data.length ? 8 : 0;
    const body = method ? packed : data;
    const crc = zlib.crc32(data);
    const common = [[2, 20], [2, 0x0800], [2, method], [2, dosTime(mtime)], [2, dosDate(mtime)], [4, crc], [4, body.length], [4, data.length], [2, nameBytes.length], [2, 0]];
    const local = record(30, [[4, 0x04034b50], ...common]);
    parts.push(local, nameBytes, body);
    central.push(record(46, [[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), nameBytes);
    offset += local.length + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = record(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, entries.length], [2, entries.length], [4, directory.length], [4, offset], [2, 0]]);
  return Buffer.concat([...parts, directory, end]);
}

/** Lee un ZIP creado por createZip (para comprobar lo escrito): [{ name, data }]. */
export function readZip(buffer) {
  const end = buffer.length - 22;
  if (buffer.readUInt32LE(end) !== 0x06054b50) throw new Error('ZIP no reconocido');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const method = buffer.readUInt16LE(at + 10);
    const crc = buffer.readUInt32LE(at + 16);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const body = buffer.subarray(start, start + size);
    const data = method ? zlib.inflateRawSync(body) : Buffer.from(body);
    if (zlib.crc32(data) !== crc) throw new Error(`CRC incorrecto: ${name}`);
    out.push({ name, data });
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  return out;
}
