const { app, BrowserWindow, screen, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-software-rasterizer');

const outDir = path.join(__dirname, 'perf_reports', 'screenshots');
if (!fs.existsSync(outDir)) {
  fs.mkdirSync(outDir, { recursive: true });
}

// 10 sample processes to simulate realistic workload
const sampleProcesses = [
  { name: 'chrome.exe', pid: 14200, cpu: 12.4, mem: 420, role: 'tab', tabs: ['YouTube - Music', 'Google'] },
  { name: 'Code.exe', pid: 21920, cpu: 8.1, mem: 512, role: 'app' },
  { name: 'explorer.exe', pid: 4890, cpu: 4.5, mem: 120, role: 'system' },
  { name: 'Discord.exe', pid: 18400, cpu: 3.2, mem: 280, role: 'app' },
  { name: 'PulseDock.exe', pid: 31004, cpu: 1.5, mem: 110, role: 'system' },
  { name: 'svchost.exe', pid: 1120, cpu: 1.1, mem: 85, role: 'system' },
  { name: 'dwm.exe', pid: 980, cpu: 0.9, mem: 95, role: 'system' },
  { name: 'slack.exe', pid: 28310, cpu: 0.7, mem: 340, role: 'app' },
  { name: 'Terminal.exe', pid: 15420, cpu: 0.5, mem: 65, role: 'app' },
  { name: 'Spotify.exe', pid: 19880, cpu: 0.3, mem: 195, role: 'app' }
];

async function runScaleTest(scalePct, zoomFactor, simulatedWorkAreaHeight) {
  return new Promise(async (resolve) => {
    console.log(`\n========================================`);
    console.log(`Testing Scale: ${scalePct}% (zoom: ${zoomFactor}, workArea.height: ${simulatedWorkAreaHeight}px)`);
    console.log(`========================================`);

    const win = new BrowserWindow({
      width: 480,
      height: 900,
      show: true,
      frame: false,
      transparent: true,
      webPreferences: {
        preload: path.join(__dirname, 'src', 'preload.js'),
        contextIsolation: false,
        nodeIntegration: true
      }
    });

    win.webContents.setZoomFactor(zoomFactor);
    await win.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));

    // Wait for DOM & scripts to initialize
    await new Promise(r => setTimeout(r, 600));

    // Inject mock data, open flyout, and measure
    const testResult = await win.webContents.executeJavaScript(`
      (async function() {
        const container = document.getElementById('app') || document.querySelector('.app-container');
        container.classList.add('flyout-open');

        // Apply compact mode based on scale
        if (${scalePct} === 150) {
          document.body.classList.remove('compact-125');
          document.body.classList.add('compact-150');
        } else if (${scalePct} === 125) {
          document.body.classList.remove('compact-150');
          document.body.classList.add('compact-125');
        } else {
          document.body.classList.remove('compact-125', 'compact-150');
        }

        // Render sample 10 processes
        const sample = ${JSON.stringify(sampleProcesses)};
        displayedProcesses = sample;
        renderProcessListTable();

        // Fit height
        fitFlyoutHeight();

        // Wait for rendering
        await new Promise(r => setTimeout(r, 300));

        const drawer = document.getElementById('flyout-drawer');
        const rows = document.querySelectorAll('#proc-list tr');
        const footer = document.querySelector('.system-summary-footer');
        const lastRow = rows[rows.length - 1]; // 10th row

        const drawerRect = drawer.getBoundingClientRect();
        const footerRect = footer ? footer.getBoundingClientRect() : null;
        const lastRowRect = lastRow ? lastRow.getBoundingClientRect() : null;

        const padBottom = parseFloat(window.getComputedStyle(drawer).paddingBottom) || 6;
        const mb = parseFloat(window.getComputedStyle(drawer).marginBottom) || 10;
        const exactDrawerHeight = Math.ceil((footerRect || lastRowRect).bottom - drawerRect.top + padBottom);
        const totalWindowHeight = exactDrawerHeight + Math.round(mb) + 40;

        return {
          rowCount: rows.length,
          exactDrawerHeight,
          totalWindowHeight,
          mb,
          drawerBottom: drawerRect.bottom,
          footerBottom: footerRect ? footerRect.bottom : 0,
          tenthRowVisible: !!lastRow && (lastRowRect.bottom <= (footerRect ? footerRect.top + 4 : window.innerHeight)),
          lastRowRect: lastRow ? { top: lastRowRect.top, bottom: lastRowRect.bottom, height: lastRowRect.height } : null,
          footerRect: footerRect ? { top: footerRect.top, bottom: footerRect.bottom, height: footerRect.height } : null
        };
      })()
    `);

    console.log(`Rendered Rows: ${testResult.rowCount}`);
    console.log(`Exact Drawer Height: ${testResult.exactDrawerHeight}px`);
    console.log(`Calculated Total Window Height: ${testResult.totalWindowHeight}px`);
    console.log(`WorkArea Height: ${simulatedWorkAreaHeight}px`);
    console.log(`Margin Bottom (Taskbar Gap): ${testResult.mb}px`);
    console.log(`Fits inside WorkArea? ${testResult.totalWindowHeight <= simulatedWorkAreaHeight ? 'YES' : 'NO'}`);
    console.log(`10th Row Visible without scroll? ${testResult.tenthRowVisible ? 'YES (100% visible)' : 'NO'}`);

    // Resize window to exact measured totalWindowHeight
    const actualHeight = Math.min(testResult.totalWindowHeight, simulatedWorkAreaHeight - 16);
    win.setSize(480, actualHeight);
    await new Promise(r => setTimeout(r, 400));

    // Capture screenshot
    const image = await win.webContents.capturePage();
    const screenshotPath = path.join(outDir, `flyout_${scalePct}pct.png`);
    fs.writeFileSync(screenshotPath, image.toPNG());
    console.log(`Screenshot saved to: ${screenshotPath}`);

    win.close();
    resolve({
      scale: `${scalePct}%`,
      windowHeight: `${actualHeight}px`,
      workAreaHeight: `${simulatedWorkAreaHeight}px`,
      tenthRowVisible: testResult.tenthRowVisible ? '완전 표시 (스크롤 없음)' : '잘림'
    });
  });
}

app.whenReady().then(async () => {
  try {
    const results = [];
    // 100% scale (zoom 1.0, 1080p workArea ~1032px)
    results.push(await runScaleTest(100, 1.0, 1032));

    // 125% scale (zoom 1.25, 1080p / 1.25 workArea ~824px)
    results.push(await runScaleTest(125, 1.25, 824));

    // 150% scale (zoom 1.50, 1080p / 1.5 workArea ~680px)
    results.push(await runScaleTest(150, 1.5, 680));

    console.log(`\n========================================`);
    console.log(`FINAL SCALE VERIFICATION SUMMARY TABLE:`);
    console.log(`========================================`);
    console.table(results);

    fs.writeFileSync(
      path.join(__dirname, 'perf_reports', 'scale_verification_results.json'),
      JSON.stringify(results, null, 2)
    );
  } catch (err) {
    console.error('Error during scale test:', err);
  } finally {
    app.quit();
  }
});
