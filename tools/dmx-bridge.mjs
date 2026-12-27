#!/usr/bin/env node
/* ============================================================================
   FUTURELIGHT MH-660 — ZERO-DEPENDENCY LOCAL WEBSOCKET <-> ART-NET / sACN BRIDGE
   Uses ONLY Node.js built-ins (node:http, node:crypto, node:dgram).
   Usage: node tools/dmx-bridge.mjs [--port 8088] [--target 127.0.0.1] [--broadcast]
   Wire format (515 bytes): [0x44, proto(0=artnet,1=sacn), univ(0..15), ...512 DMX]
   ============================================================================ */
import http from 'node:http';
import crypto from 'node:crypto';
import dgram from 'node:dgram';

const args = process.argv.slice(2);
function getArg(name, fallback) {
  const idx = args.indexOf(name);
  return (idx >= 0 && args[idx + 1]) ? args[idx + 1] : fallback;
}
const WS_PORT = Math.max(1, Math.min(65535, Number(getArg('--port', '8088')) || 8088));
const TARGET_HOST = getArg('--target', '127.0.0.1');
const USE_BROADCAST = args.includes('--broadcast');
const ARTNET_PORT = 6454;
const SACN_PORT = 5568;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const clients = new Set();
let artnetSeq = 1;
let sacnSeq = 0;

const CID = crypto.randomBytes(16);

function buildArtNetPacket(universe, dmx512) {
  const pkt = Buffer.alloc(18 + 512);
  pkt.write('Art-Net\0', 0, 'ascii');
  pkt.writeUInt16LE(0x5000, 8);   // OpDmx
  pkt.writeUInt16BE(14, 10);      // ProtVer 14
  pkt[12] = artnetSeq++ & 0xFF;
  if (artnetSeq > 255) artnetSeq = 1;
  pkt[13] = 0;                    // Physical
  pkt.writeUInt16LE(universe & 0x7FFF, 14);
  pkt.writeUInt16BE(512, 16);     // Length
  dmx512.copy(pkt, 18, 0, Math.min(512, dmx512.length));
  return pkt;
}

function buildSacnPacket(universe0, dmx512) {
  const universe = (universe0 & 0xFF) + 1; // sACN universes are 1-indexed
  const pkt = Buffer.alloc(126 + 512);
  // Root Layer (38 bytes)
  pkt.writeUInt16BE(0x0010, 0);               // Preamble Size
  pkt.writeUInt16BE(0x0000, 2);               // Post-amble Size
  pkt.write('ASC-E1.17\0\0\0', 4, 'ascii');   // ACN PID
  pkt.writeUInt16BE(0x7000 | (638 - 16), 16); // Flags + Length
  pkt.writeUInt32BE(0x00000004, 18);          // VECTOR_ROOT_E131_DATA
  CID.copy(pkt, 22);
  // Framing Layer (77 bytes, starts at 38)
  pkt.writeUInt16BE(0x7000 | (638 - 38), 38);
  pkt.writeUInt32BE(0x00000002, 40);          // VECTOR_E131_DATA_PACKET
  pkt.write('MH-660 Virtual Console', 44, 'utf8');
  pkt[108] = 100;                             // Priority
  pkt.writeUInt16BE(0, 109);                  // Sync Address
  pkt[111] = sacnSeq++ & 0xFF;                // Sequence
  pkt[112] = 0;                               // Options
  pkt.writeUInt16BE(universe, 113);           // Universe (1..63999)
  // DMP Layer (starts at 115)
  pkt.writeUInt16BE(0x7000 | (638 - 115), 115);
  pkt[117] = 0x02;                            // VECTOR_DMP_SET_PROPERTY
  pkt[118] = 0xA1;                            // Address/Data Type
  pkt.writeUInt16BE(0x0000, 119);             // First Property Address
  pkt.writeUInt16BE(0x0001, 121);             // Address Increment
  pkt.writeUInt16BE(513, 123);                // Property Value Count (start code + 512)
  pkt[125] = 0x00;                            // DMX Start Code
  dmx512.copy(pkt, 126, 0, Math.min(512, dmx512.length));
  return pkt;
}

function encodeWsFrame(payload, opcode = 0x02) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function broadcastToClients(protoByte, universe, dmx512) {
  if (clients.size === 0) return;
  const pkt = Buffer.alloc(515);
  pkt[0] = 0x44;
  pkt[1] = protoByte;
  pkt[2] = universe & 0x0F;
  dmx512.copy(pkt, 3, 0, Math.min(512, dmx512.length));
  const frame = encodeWsFrame(pkt, 0x02);
  for (const sock of clients) {
    try { sock.write(frame); } catch (e) { clients.delete(sock); }
  }
}

// UDP Sockets (Art-Net 6454 & sACN 5568)
const artnetSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
artnetSock.on('message', msg => {
  if (msg.length >= 18 && msg.toString('ascii', 0, 8) === 'Art-Net\0' && msg.readUInt16LE(8) === 0x5000) {
    const univ = msg.readUInt16LE(14) & 0x0F;
    const len = Math.min(512, msg.readUInt16BE(16));
    broadcastToClients(0, univ, msg.subarray(18, 18 + len));
  }
});
artnetSock.on('error', err => console.warn('[Art-Net UDP]', err.message));
artnetSock.bind(ARTNET_PORT, () => {
  if (USE_BROADCAST) {
    try { artnetSock.setBroadcast(true); } catch (e) {}
  }
});

const sacnSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
sacnSock.on('message', msg => {
  if (msg.length >= 127 && msg.toString('ascii', 4, 13) === 'ASC-E1.17' && msg.readUInt32BE(18) === 4) {
    const univ = Math.max(0, (msg.readUInt16BE(113) - 1)) & 0x0F;
    broadcastToClients(1, univ, msg.subarray(126, Math.min(638, msg.length)));
  }
});
sacnSock.on('error', err => console.warn('[sACN UDP]', err.message));
sacnSock.bind(SACN_PORT);

function handleWirePacket(payload) {
  if (payload.length >= 515 && payload[0] === 0x44) {
    const protoByte = payload[1];
    const universe = payload[2] & 0x0F;
    const dmx = payload.subarray(3, 515);
    if (protoByte === 1) {
      const pkt = buildSacnPacket(universe, dmx);
      sacnSock.send(pkt, SACN_PORT, TARGET_HOST);
    } else {
      const pkt = buildArtNetPacket(universe, dmx);
      artnetSock.send(pkt, ARTNET_PORT, TARGET_HOST);
    }
  }
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('MH-660 WebSocket <-> Art-Net / sACN Bridge running.\n');
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  clients.add(socket);

  let rxBuf = Buffer.alloc(0);
  socket.on('data', chunk => {
    rxBuf = Buffer.concat([rxBuf, chunk]);
    while (rxBuf.length >= 2) {
      const opcode = rxBuf[0] & 0x0F;
      const masked = (rxBuf[1] & 0x80) !== 0;
      let len = rxBuf[1] & 0x7F;
      let offset = 2;
      if (len === 126) {
        if (rxBuf.length < 4) return;
        len = rxBuf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (rxBuf.length < 10) return;
        len = Number(rxBuf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (rxBuf.length < offset + maskLen + len) return;
      const mask = masked ? rxBuf.subarray(offset, offset + 4) : null;
      const payload = Buffer.from(rxBuf.subarray(offset + maskLen, offset + maskLen + len));
      rxBuf = rxBuf.subarray(offset + maskLen + len);
      if (masked) {
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      }
      if (opcode === 0x08) { socket.end(); clients.delete(socket); return; }
      if (opcode === 0x09) { socket.write(encodeWsFrame(payload, 0x0A)); continue; }
      if (opcode === 0x02) handleWirePacket(payload);
    }
  });
  socket.on('close', () => clients.delete(socket));
  socket.on('error', () => clients.delete(socket));
});

server.listen(WS_PORT, '127.0.0.1', () => {
  console.log(`MH-660 DMX Bridge aktív: ws://127.0.0.1:${WS_PORT}`);
  console.log(`  Art-Net UDP :${ARTNET_PORT} -> ${TARGET_HOST} (broadcast: ${USE_BROADCAST ? 'BE' : 'KI'})`);
  console.log(`  sACN    UDP :${SACN_PORT} -> ${TARGET_HOST}`);
  console.log('  Drótprotokoll: [0x44, proto(0=artnet,1=sacn), univ(0..15), ...512 DMX]');
});
