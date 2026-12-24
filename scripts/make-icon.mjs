// Makes build-resources/icon.png (1024 x 1024) from build-resources/icon-source.png (or .jpg, .webp): the picture,
// cropped to a square, in a rounded square with the margin macOS icons have, corners transparent.
// electron-builder makes the Mac, Windows and Linux icons from icon.png.
// Run it after changing the picture: npm run icon.
import { app, BrowserWindow } from 'electron';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'build-resources');
const found = ['png', 'jpg', 'jpeg', 'webp'].find(ext => existsSync(join(dir, `icon-source.${ext}`)));
if (!found) throw new Error(`No icon-source.png (or .jpg, .webp) in ${dir}.`);
const source = `data:image/${found === 'jpg' ? 'jpeg' : found};base64,${readFileSync(join(dir, `icon-source.${found}`)).toString('base64')}`;
// Apple's icon grid: an 824-point square with a 185-point corner radius, centred in 1024.
const size = 1024, inset = 100, radius = 185;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: size, height: size, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } });
  const page = `<html><body style="margin:0;background:transparent;overflow:hidden">
    <div style="position:absolute;left:${inset}px;top:${inset}px;width:${size - 2 * inset}px;height:${size - 2 * inset}px;border-radius:${radius}px;overflow:hidden;
      background:url('${source}') center/cover no-repeat;box-shadow:inset 0 0 0 2px rgba(0,0,0,.25)"></div></body></html>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
  await new Promise(r => setTimeout(r, 300));
  const image = (await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })).resize({ width: size, height: size });
  writeFileSync(join(dir, 'icon.png'), image.toPNG());
  console.log(`wrote ${join(dir, 'icon.png')}`);
  app.quit();
});
