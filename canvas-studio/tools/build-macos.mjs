// The macOS app: dist-macos/Симметрика.app (and with --dmg, Симметрика-<version>.dmg).
// The web build (tools/build.mjs) goes into the bundle together with the neural
// network of «Удалить фон» (apps/web/heavy), the CSP the server would send
// (packages/server/src/static.ts) and the Swift shell (apps/macos), compiled for
// Apple silicon and Intel. Needs the Command Line Tools of Xcode (swiftc, lipo,
// iconutil, codesign; hdiutil for the image). Signed ad hoc: runs on this Mac;
// for other Macs — the signing and notarization step (docs/ROADMAP.md).
//
// Every build has a number (the commits of the repository: it only grows) and,
// with --dmg, what the server hands out (dist-macos/downloads/macos, deploy.sh
// puts it on the server): the disk image for the first installation, the
// update archive Simmetrika-<build>.zip and latest.json — its number, size,
// SHA-256, server and notes under one Ed25519 signature, which the app checks
// before it shows or downloads anything (Updater.swift). The signing key is made on the first build and kept outside
// the repository (~/.config/simmetrika/macos-update-ed25519.pem, or the file
// CS_MAC_UPDATE_KEY names): without it no update is accepted by the apps out there.
//
//   node tools/build-macos.mjs          the app
//   node tools/build-macos.mjs --dmg    the app, the disk image, the update
//   node tools/build-macos.mjs --skip-web   without rebuilding dist/
//   node tools/build-macos.mjs --server https://…   the app signs in, syncs and updates there
//   --notes "…"   what is new (the app shows it with the update) · --build <n>, --out <dir> — for tests
import { spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { chmod, cp, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ROOT } from './transform.mjs';
import { cspFor, SANDBOX_CSP, SANDBOX_HTML } from '../packages/server/src/static.ts';

const NAME = 'Симметрика';
const BUNDLE_ID = 'online.simmetrika.app';
const argv = process.argv.slice(2);
const args = new Set(argv);
const option = (name) => (argv.indexOf(name) >= 0 ? argv[argv.indexOf(name) + 1] : undefined);
const OUT = option('--out') ?? join(ROOT, 'dist-macos');
const APP = join(OUT, `${NAME}.app`);
// The server the app talks to (ServerLink.swift); none — its own files only.
const SERVER = option('--server') ?? process.env.CS_MAC_SERVER;
// https only (plain http — to this Mac's own server, for development): the sign-in never travels unencrypted.
if (SERVER && !/^https:\/\/[^\s/]+(\/\S*)?$/.test(SERVER) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/\S*)?$/.test(SERVER)) throw new Error('--server: адрес вида https://… (http — только для этого Mac: 127.0.0.1, localhost)');
const KEY_FILE = process.env.CS_MAC_UPDATE_KEY ?? join(homedir(), '.config/simmetrika/macos-update-ed25519.pem');

function run(command, list, options = {}) {
  const result = spawnSync(command, list, { stdio: 'inherit', ...options });
  if (result.status !== 0) throw new Error(`${command} ${list.join(' ')}: exit ${result.status ?? result.signal}`);
}

const git = (...a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' }).stdout.trim();

/**
 * The update key: read, or made once when there is no file at all (then said loudly — it must be kept).
 * A file there but unreadable stops the build: a new key would make every installed app refuse every update.
 */
async function updateKey() {
  let text;
  try {
    text = await readFile(KEY_FILE, 'utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw new Error(`ключ обновлений ${KEY_FILE} не читается (${error?.code ?? error}) — сборка остановлена, ключ не пересоздан`);
  }
  if (text !== undefined) return createPrivateKey(text);
  {
    const { privateKey } = generateKeyPairSync('ed25519');
    await mkdir(dirname(KEY_FILE), { recursive: true });
    // 'wx': never over a file that appeared meanwhile.
    await writeFile(KEY_FILE, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
    await chmod(KEY_FILE, 0o600);
    console.log(`\n⚠️  Создан ключ обновлений приложения: ${KEY_FILE}\n    Сохраните копию в надёжном месте. Без него установленные приложения не примут ни одного обновления.\n`);
    return privateKey;
  }
}

/** The raw 32 bytes of the public key, as CryptoKit's Curve25519 takes them. */
const rawPublic = (privateKey) => createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');

async function main() {
  const started = performance.now();
  const build = Number(option('--build') ?? git('rev-list', '--count', 'HEAD'));
  if (!Number.isInteger(build) || build <= 0) throw new Error('номер сборки: нет git и нет --build');
  // The version shown (and in the disk image's name): major.minor of package.json, the build as the third
  // number — every build its own (0.1.429, 0.1.430 …), with no hand edits; updates still go by the build.
  const [major = '0', minor = '1'] = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')).version.split('.');
  const version = `${major}.${minor}.${build}`;
  const commit = git('rev-parse', '--short', 'HEAD') || '—';
  const built = new Date().toISOString();
  const key = await updateKey();
  if (!args.has('--skip-web')) run(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'tools/build.mjs')]);

  // With --dmg everything is made anew (older images and updates go); without it only the app is,
  // the disk image and the update files stay (a build for the regress wiped them, 06.11).
  if (args.has('--dmg')) await rm(OUT, { recursive: true, force: true });
  else await rm(APP, { recursive: true, force: true });
  const contents = join(APP, 'Contents');
  const resources = join(contents, 'Resources');
  await mkdir(join(contents, 'MacOS'), { recursive: true });
  await mkdir(resources, { recursive: true });

  // The page and its files; the service worker stays out (the app is its own cache).
  await cp(join(ROOT, 'dist'), join(resources, 'web'), { recursive: true, filter: (src) => !src.endsWith('/sw.js') });
  await cp(join(ROOT, 'apps/web/heavy'), join(resources, 'heavy'), { recursive: true, filter: (src) => !src.split('/').pop().startsWith('.') });

  // The CSP of each page, as serveStatic/serveSandbox send it.
  const csp = { '/index.html': cspFor(await readFile(join(ROOT, 'dist/index.html'), 'utf8')), '/html-sandbox': SANDBOX_CSP };
  const legal = join(ROOT, 'dist/apps/web/legal');
  for (const name of await readdir(legal)) {
    if (name.endsWith('.html')) csp[`/apps/web/legal/${name}`] = cspFor(await readFile(join(legal, name), 'utf8'));
  }
  await writeFile(join(resources, 'headers.json'), JSON.stringify({ csp, sandbox: SANDBOX_HTML }, null, 1));

  await writeFile(join(contents, 'Info.plist'), plist({
    CFBundleName: NAME,
    CFBundleDisplayName: NAME,
    CFBundleIdentifier: BUNDLE_ID,
    CFBundleExecutable: 'Simmetrika',
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: version,
    // The build's number: an update is a bigger one (Updater.swift).
    CFBundleVersion: String(build),
    SimmetrikaCommit: commit,
    SimmetrikaBuilt: built,
    // What an update must be signed with (Updater.swift checks before it replaces the app).
    SimmetrikaUpdateKey: rawPublic(key),
    CFBundleIconFile: 'AppIcon',
    CFBundleDevelopmentRegion: 'ru',
    LSMinimumSystemVersion: '13.0',
    LSApplicationCategoryType: 'public.app-category.graphics-design',
    NSHighResolutionCapable: true,
    NSSupportsAutomaticTermination: false,
    NSHumanReadableCopyright: '© Симметрика',
    ...(SERVER ? { SimmetrikaServer: SERVER } : {}),
    // «Открыть в программе», onto the Dock icon: what «Открыть с диска…» takes. Alternate — never the default for .json or .pptx.
    CFBundleDocumentTypes: [
      { CFBundleTypeName: 'Файл Симметрики', CFBundleTypeRole: 'Editor', LSHandlerRank: 'Alternate', CFBundleTypeExtensions: ['csdoc', 'json'] },
      { CFBundleTypeName: 'Файл Figma', CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Alternate', CFBundleTypeExtensions: ['fig', 'jam'] },
      { CFBundleTypeName: 'Презентация PowerPoint', CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Alternate', CFBundleTypeExtensions: ['pptx'] },
    ],
  }));

  // The shell, for both kinds of Mac.
  const sources = (await readdir(join(ROOT, 'apps/macos/Sources'))).filter((f) => f.endsWith('.swift')).map((f) => join(ROOT, 'apps/macos/Sources', f));
  const work = join(OUT, 'build');
  await mkdir(work, { recursive: true });
  const slices = [];
  for (const arch of ['arm64', 'x86_64']) {
    const out = join(work, `Simmetrika-${arch}`);
    run('swiftc', ['-O', '-target', `${arch}-apple-macos13.0`, '-module-name', 'Simmetrika', '-o', out, ...sources]);
    slices.push(out);
  }
  run('lipo', ['-create', '-output', join(contents, 'MacOS/Simmetrika'), ...slices]);

  // The icon: every size of the macOS set from one SVG.
  const iconset = join(work, 'AppIcon.iconset');
  await mkdir(iconset, { recursive: true });
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = size * scale;
      const file = join(iconset, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`);
      run('sips', ['-s', 'format', 'png', '-z', String(px), String(px), join(ROOT, 'apps/macos/AppIcon.svg'), '--out', file], { stdio: 'ignore' });
    }
  }
  run('iconutil', ['-c', 'icns', '-o', join(resources, 'AppIcon.icns'), iconset]);
  await rm(work, { recursive: true, force: true });

  run('codesign', ['--force', '--deep', '--sign', '-', APP]);

  if (args.has('--dmg')) {
    // The image: the app and a link to «Программы», to drag one onto the other.
    const stage = join(OUT, 'dmg');
    await mkdir(stage, { recursive: true });
    await cp(APP, join(stage, `${NAME}.app`), { recursive: true, verbatimSymlinks: true });
    await symlink('/Applications', join(stage, 'Программы'));
    const dmg = join(OUT, `${NAME}-${version}.dmg`);
    run('hdiutil', ['create', '-volname', NAME, '-srcfolder', stage, '-format', 'UDZO', '-ov', dmg], { stdio: 'ignore' });
    await rm(stage, { recursive: true, force: true });

    // What the server hands out: the image for the first installation, the update and its description.
    const downloads = join(OUT, 'downloads/macos');
    await mkdir(downloads, { recursive: true });
    await cp(dmg, join(downloads, 'Simmetrika.dmg'));
    const zipName = `Simmetrika-${build}.zip`;
    run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', APP, join(downloads, zipName)]);
    const zip = await readFile(join(downloads, zipName));
    const feed = {
      version,
      build,
      commit,
      date: built,
      url: zipName,
      size: zip.length,
      sha256: createHash('sha256').update(zip).digest('hex'),
      minimumSystemVersion: '13.0',
      // The server the build is for: an app updates only to a build of its own server (Updater.swift).
      server: SERVER ?? '',
      notes: option('--notes') ?? '',
    };
    // Over the whole description (the archive's hash with it), by the key whose public half every app carries:
    // the app checks it before it shows a word of it or downloads anything (Updater.manifest — the same lines).
    feed.signature = sign(null, Buffer.from(manifest(feed), 'utf8'), key).toString('base64');
    // latest.json last: a server that has it has the archive it names.
    await writeFile(join(downloads, 'latest.json'), JSON.stringify(feed, null, 1));
  }
  const size = args.has('--dmg') ? ` · обновление ${((await stat(join(OUT, `downloads/macos/Simmetrika-${build}.zip`))).size / 1e6).toFixed(0)} МБ` : '';
  console.log(`macOS: ${APP} — ${version}, сборка ${build} (${commit})${SERVER ? `, сервер ${SERVER}` : ', без сервера'}${args.has('--dmg') ? ` + ${NAME}-${version}.dmg${size}` : ''} (${((performance.now() - started) / 1000).toFixed(1)} с)`);
}

/** What is signed of an update: these lines in this order (Updater.swift manifest). */
function manifest(f) {
  return ['simmetrika-update-1', f.build, f.version, f.url, f.size, f.sha256, f.minimumSystemVersion, f.server, f.notes].join('\n');
}

function plist(values) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const value = (v, pad) =>
    typeof v === 'boolean'
      ? `<${v}/>`
      : Array.isArray(v)
        ? `<array>\n${v.map((x) => `${pad}  ${value(x, pad + '  ')}`).join('\n')}\n${pad}</array>`
        : typeof v === 'object'
          ? `<dict>\n${Object.entries(v).map(([k, x]) => `${pad}  <key>${esc(k)}</key>\n${pad}  ${value(x, pad + '  ')}`).join('\n')}\n${pad}</dict>`
          : `<string>${esc(v)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${value(values, '')}\n</plist>\n`;
}

await main();
