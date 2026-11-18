const http = require('http');
const fs = require('fs');
const path = require('path');
const si = require('systeminformation');

const PORT = 3456;
const PUBLIC_DIR = path.join(__dirname, 'public');

// Ensure public directory exists
if (!fs.existsSync(PUBLIC_DIR)) {
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
}

let tickCount = 0;
let cachedTopProcesses = [];
let cachedLatency = 24;
let latestMetrics = {};

// Metrics Collection Loop
async function updateMetrics() {
  try {
    tickCount++;
    const [load, mem, net, graphics] = await Promise.all([
      si.currentLoad(),
      si.mem(),
      si.networkStats(),
      si.graphics()
    ]);

    let rx_sec = 0;
    let tx_sec = 0;
    if (net && Array.isArray(net)) {
      for (const iface of net) {
        if (iface.operstate === 'up' || iface.rx_sec > 0 || iface.tx_sec > 0) {
          rx_sec += iface.rx_sec || 0;
          tx_sec += iface.tx_sec || 0;
        }
      }
    }

    let gpuModel = 'NVIDIA GeForce RTX 2060';
    let gpuUsage = 0;
    let gpuTemp = null;
    if (graphics && graphics.controllers && graphics.controllers.length > 0) {
      const primaryGpu = graphics.controllers.find(g => g.utilizationGpu !== undefined) || graphics.controllers[0];
      gpuModel = primaryGpu.model || gpuModel;
      gpuUsage = primaryGpu.utilizationGpu || 0;
      gpuTemp = primaryGpu.temperatureGpu || null;
    }

    if (tickCount % 4 === 0) {
      si.inetLatency('1.1.1.1').then(lat => {
        if (lat) cachedLatency = Math.round(lat);
      }).catch(() => {});
    }

    if (tickCount % 2 === 0 || cachedTopProcesses.length === 0) {
      try {
        const procs = await si.processes();
        cachedTopProcesses = procs.list
          .filter(p => p.name !== 'System Idle Process' && p.pid > 4)
          .sort((a, b) => (b.cpu + (b.mem * 2)) - (a.cpu + (a.mem * 2)))
          .slice(0, 5)
          .map(p => ({
            pid: p.pid,
            name: p.name,
            cpu: Math.round(p.cpu * 10) / 10,
            mem: Math.round((p.mem / 100) * (mem.total / (1024 * 1024 * 1024)) * 1024)
          }));
      } catch (e) {}
    }

    let diskInfo = null;
    if (tickCount % 10 === 0 || tickCount === 1) {
      try {
        const fsSize = await si.fsSize();
        if (fsSize && fsSize.length > 0) {
          const mainDrive = fsSize[0];
          diskInfo = {
            mount: mainDrive.mount,
            sizeGB: Math.round(mainDrive.size / (1024 * 1024 * 1024)),
            usedGB: Math.round(mainDrive.used / (1024 * 1024 * 1024)),
            usePercent: Math.round(mainDrive.use)
          };
        }
      } catch (e) {}
    }

    latestMetrics = {
      cpu: {
        current: Math.round(load.currentLoad),
        cores: (load.cpus || []).map(c => Math.round(c.load))
      },
      mem: {
        totalGB: (mem.total / (1024 * 1024 * 1024)).toFixed(1),
        usedGB: (mem.used / (1024 * 1024 * 1024)).toFixed(1),
        percent: Math.round((mem.used / mem.total) * 100)
      },
      net: {
        rx_sec: Math.round(rx_sec),
        tx_sec: Math.round(tx_sec),
        latency: cachedLatency
      },
      gpu: {
        model: gpuModel,
        usage: Math.round(gpuUsage),
        temp: gpuTemp
      },
      disk: diskInfo,
      topProcesses: cachedTopProcesses
    };
  } catch (err) {
    console.error('Metrics update error:', err);
  }
}

// Initial tick and interval
updateMetrics();
setInterval(updateMetrics, 1000);

// HTTP Server
const server = http.createServer((req, res) => {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  // SSE Stream for Real-time Hardware Metrics
  if (req.url === '/api/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });
    res.write(`data: ${JSON.stringify(latestMetrics)}\n\n`);

    const sseInterval = setInterval(() => {
      res.write(`data: ${JSON.stringify(latestMetrics)}\n\n`);
    }, 1000);

    req.on('close', () => clearInterval(sseInterval));
    return;
  }

  // Kill Process API
  if (req.url.startsWith('/api/kill/') && req.method === 'POST') {
    const pid = parseInt(req.url.split('/').pop(), 10);
    try {
      process.kill(pid, 'SIGKILL');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: e.message }));
    }
    return;
  }

  // Static file serving
  let filePath = path.join(PUBLIC_DIR, req.url === '/' ? 'index.html' : req.url);
  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'application/javascript',
    '.json': 'application/json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml'
  };

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
    } else {
      res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
      res.end(content);
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`wStatus Server running at http://localhost:${PORT}`);
});
