const http = require("http");
const net = require("net");
const { WebSocketServer } = require("ws");

const PORT = Number(process.env.PORT || 8080);
const UUID = process.env.VLESS_UUID || "";
const US_HOST = process.env.US_HOST || "";
const SG_HOST = process.env.SG_HOST || "";

function validUuid(value) {
  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(value);
}
function uuidBytes(value) {
  return Buffer.from(value.replace(/-/g, ""), "hex");
}
function vlessLink(host, label) {
  const q = new URLSearchParams({
    encryption: "none",
    security: "tls",
    sni: host,
    type: "ws",
    host,
    path: "/ws"
  });
  return `vless://${UUID}@${host}:443?${q.toString()}#${encodeURIComponent(label)}`;
}
function subscription() {
  if (!validUuid(UUID) || !US_HOST || !SG_HOST) {
    return { error: "Set VLESS_UUID, US_HOST and SG_HOST environment variables." };
  }
  const body = [
    vlessLink(US_HOST, "美国-加州"),
    vlessLink(SG_HOST, "新加坡")
  ].join("\n");
  return { body: Buffer.from(body, "utf8").toString("base64") };
}
function parseRequest(buf) {
  if (buf.length < 24 || !UUID) throw new Error("invalid VLESS header");
  if (buf[0] !== 0x00) throw new Error("unsupported VLESS version");
  if (!buf.subarray(1, 17).equals(uuidBytes(UUID))) throw new Error("invalid UUID");
  const addonLen = buf[17];
  let p = 18 + addonLen;
  if (buf.length < p + 4) throw new Error("incomplete VLESS header");
  const command = buf[p++];
  if (command !== 0x01) throw new Error("only TCP is supported");
  const port = buf.readUInt16BE(p); p += 2;
  const atyp = buf[p++];
  let host;
  if (atyp === 0x01) {
    if (buf.length < p + 4) throw new Error("incomplete IPv4");
    host = [...buf.subarray(p, p + 4)].join(".");
    p += 4;
  } else if (atyp === 0x02) {
    if (buf.length < p + 1) throw new Error("incomplete domain");
    const n = buf[p++];
    if (buf.length < p + n) throw new Error("incomplete domain");
    host = buf.subarray(p, p + n).toString("utf8");
    p += n;
  } else if (atyp === 0x03) {
    if (buf.length < p + 16) throw new Error("incomplete IPv6");
    const parts = [];
    for (let i = 0; i < 16; i += 2) parts.push(buf.readUInt16BE(p + i).toString(16));
    host = parts.join(":");
    p += 16;
  } else {
    throw new Error("unsupported address type");
  }
  return { host, port, data: buf.subarray(p) };
}

const server = http.createServer((req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (req.method === "GET" && path === "/") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    return res.end("ok");
  }
  if (req.method === "GET" && path === "/sub") {
    const result = subscription();
    if (result.error) {
      res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
      return res.end(result.error);
    }
    res.writeHead(200, {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store"
    });
    return res.end(result.body);
  }
  res.writeHead(404);
  res.end("not found");
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
server.on("upgrade", (req, socket, head) => {
  if (new URL(req.url, "http://localhost").pathname !== "/ws") {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, ws => wss.emit("connection", ws, req));
});

wss.on("connection", ws => {
  let tcp = null;
  let connected = false;
  let pending = Buffer.alloc(0);

  ws.on("message", (chunk, isBinary) => {
    if (!isBinary) return ws.close();
    const data = Buffer.from(chunk);
    if (!connected) {
      pending = Buffer.concat([pending, data]);
      let request;
      try { request = parseRequest(pending); }
      catch (err) {
        if (err.message.startsWith("incomplete")) return;
        return ws.close();
      }
      connected = true;
      tcp = net.connect(request.port, request.host);
      tcp.once("connect", () => {
        ws.send(Buffer.from([0x00, 0x00]));
        if (request.data.length) tcp.write(request.data);
      });
      tcp.on("data", d => {
        if (ws.readyState === ws.OPEN) ws.send(d);
      });
      tcp.on("error", () => ws.close());
      tcp.on("close", () => {
        if (ws.readyState === ws.OPEN) ws.close();
      });
    } else if (tcp && !tcp.destroyed) {
      tcp.write(data);
    }
  });
  ws.on("close", () => { if (tcp && !tcp.destroyed) tcp.destroy(); });
  ws.on("error", () => { if (tcp && !tcp.destroyed) tcp.destroy(); });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`HTTP and VLESS-over-WebSocket listening on ${PORT}`);
});
