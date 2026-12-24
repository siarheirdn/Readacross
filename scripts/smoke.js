'use strict';
// Starts the built program with an empty data folder and checks that its window opens and it stays alive.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DIST = path.join(__dirname, '..', 'dist');
const BUILDS = {
  win32: ['win-unpacked/Readacross.exe'],
  linux: ['linux-unpacked/Readacross'],
  darwin: [`mac${process.arch === 'arm64' ? '-arm64' : ''}/Readacross.app/Contents/MacOS/Readacross`],
};
const bin = (BUILDS[process.platform] || []).map((f) => path.join(DIST, f)).find((f) => fs.existsSync(f));
if (!bin) { console.error('No build found, run "npm run dist" first'); process.exit(1); }

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'readacross-smoke-'));
const child = spawn(bin, process.platform === 'linux' ? ['--no-sandbox'] : [], {
  env: { ...process.env, READACROSS_DATA: data, READACROSS_OLD: path.join(data, 'none') }, stdio: 'inherit',
});
const finish = (error) => {
  child.removeAllListeners('exit');
  child.kill();
  console.log(error || 'The window opened and the program stays alive');
  process.exit(error ? 1 : 0);
};
child.on('error', (e) => finish(e.message));
child.on('exit', (code) => finish(`The program exited with code ${code}`));

// tabs.json is written once the window is ready.
const started = Date.now();
const timer = setInterval(() => {
  if (fs.existsSync(path.join(data, 'tabs.json'))) { clearInterval(timer); setTimeout(finish, 5000); }
  else if (Date.now() - started > 90_000) finish('The window has not opened in 90 seconds');
}, 500);
