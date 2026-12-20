// release.mjs — v3.2.1-t（架构调整·发布全自动）
// 一条命令完成发布：预检（build/check/gate/sync-prompts/tests）→ bump 版本
// → 同步 package-lock → 重建产物 → npm pack → git commit/tag/push → GitHub Release。
//
// ⚠ 口径订正（门禁缺口批 2 · 2026-10-16 · F2）：旧标题写「build（含**版本注入**）」，
//   与实况不符 —— 实测 `src/host/**` 无 `__DASH_PLUGIN_VERSION__` 引用点、产物内亦 0 命中
//   ⇒ **构建期不发生版本注入**（该语句为空转）。版本单一事实源 = `package.json`，
//   由 `lib/harness.cjs` 的 `readPluginVersion()` **运行时直读**达成 ⇒ bump + 重建仍必要
//   （产物要随源码更新），但**不是**"把版本号注入产物"。
//
// 用法（需要 GITHUB_TOKEN 环境变量，GitHub Personal Access Token）：
//   GITHUB_TOKEN=xxx node scripts/release.mjs                 # patch 版（3.2.2 → 3.2.3）
//   GITHUB_TOKEN=xxx node scripts/release.mjs --minor          # minor 版（3.2.x → 3.3.0）
//   GITHUB_TOKEN=xxx node scripts/release.mjs --major          # major 版（3.x → 4.0.0）
//   GITHUB_TOKEN=xxx node scripts/release.mjs --version 3.5.0  # 指定版本
//   node scripts/release.mjs --dry-run                         # 只检查不发布（无需 token）
//
// ⚠ import 契约（P1-3）：本文件可被测试 import；所有动作只在 main() 内执行，
//   入口守卫在文件末尾；import 不 build / bump / pack / commit / tag / push。
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const NODE = process.execPath;
const PKG = join(root, 'package.json');
const LOCK = join(root, 'package-lock.json');
const REPO = 'Fishsb/dsh-voice-prompt-enhancer';
const TOKEN = process.env.GITHUB_TOKEN || '';

// ---- 纯函数（可单测；不读写文件、不启动进程）----
export function computeNextVersion(current, argv = []) {
  const seg = String(current).split('.').map(Number);
  if (seg.length !== 3 || seg.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error('当前版本号非法: ' + current);
  }
  const vi = argv.indexOf('--version');
  let next;
  if (vi !== -1 && argv[vi + 1]) next = argv[vi + 1];
  else if (argv.includes('--major')) next = (seg[0] + 1) + '.0.0';
  else if (argv.includes('--minor')) next = seg[0] + '.' + (seg[1] + 1) + '.0';
  else next = seg[0] + '.' + seg[1] + '.' + (seg[2] + 1);
  if (!/^\d+\.\d+\.\d+$/.test(next)) throw new Error('非法版本号: ' + next);
  return next;
}

/** 从 package.json 的 scripts.test 派生测试文件面（含 gate-shell-decl-consistency.cjs） */
export function deriveTestFiles(pkg) {
  const script = pkg && pkg.scripts && pkg.scripts.test;
  if (typeof script !== 'string' || script.trim() === '') {
    throw new Error('package.json scripts.test 缺失，无法派生测试清单');
  }
  const files = script.split(/\s+/).filter((t) => /^test\/[^\s]+\.cjs$/.test(t));
  if (files.length === 0) throw new Error('package.json scripts.test 未包含任何 test/*.cjs');
  return [...new Set(files)];
}

/** bump 后同步 package-lock.json 顶层 version 与 packages[""].version（纯函数）。 */
export function syncPackageLockVersion(lock, version) {
  if (!lock || typeof lock !== 'object' || Array.isArray(lock)) throw new Error('package-lock.json 顶层不是对象');
  lock.version = version;
  if (!lock.packages || typeof lock.packages !== 'object' || Array.isArray(lock.packages)) {
    lock.packages = {};
  }
  if (!lock.packages[''] || typeof lock.packages[''] !== 'object' || Array.isArray(lock.packages[''])) {
    lock.packages[''] = {};
  }
  lock.packages[''].version = version;
  return lock;
}

/** 发布时允许提交的显式路径（P1-7：不再 `git add -A`，防止本地未跟踪文件被带入发布）。
 *  文档也在此列：CHANGELOG/README/release-notes 必须先于发布单独 commit（clean-tree 保证），
 *  这里把它们纳入显式 add 面，使 release 提交的文档面可审计。 */
export function releaseStagePaths(next) {
  const paths = ['package.json', 'package-lock.json', 'plugin-host.js', 'lib/client.cjs',
    'CHANGELOG.md', 'README.md', 'README.en.md'];
  if (typeof next === 'string' && next !== '') paths.push('release-notes/' + next + '.md');
  return paths;
}

/** 纯函数：解析 `git status --porcelain`，返回不在 allowedPaths 里的脏路径。 */
export function dirtyWorktreePaths(statusText, allowedPaths = []) {
  const allowed = new Set(allowedPaths);
  return String(statusText || '').split('\n').filter(Boolean)
    .map((line) => line.slice(3).trim())
    .filter((p) => p !== '' && !allowed.has(p));
}

/** 发布前文档版本一致性（P1-7 补：文档先单独 commit；缺一即拒绝发布）。
 *  io 可注入 exists/read（相对 root 的路径），便于单测。 */
export function releaseDocErrors(next, io = {}) {
  const exists = io.exists || ((p) => existsSync(join(root, p)));
  const read = io.read || ((p) => readFileSync(join(root, p), 'utf8'));
  const errors = [];
  const notes = 'release-notes/' + next + '.md';
  if (!exists(notes)) errors.push('缺少发布说明：' + notes);
  const changelog = read('CHANGELOG.md');
  if (!changelog.includes('## [' + next + ']')) errors.push('CHANGELOG.md 缺少 [' + next + '] 版本区块');
  for (const file of ['README.md', 'README.en.md']) {
    if (!read(file).includes('#v' + next)) errors.push(file + ' 未引用安装 tag #v' + next);
  }
  return errors;
}

/** 发布预检计划（P1-4）：build --check → gate 七环 → sync-prompts --check → 全量测试。 */
export function buildPreflightPlan({ pkg, npmCli, rootDir = root } = {}) {
  const tests = deriveTestFiles(pkg);
  const cli = npmCli || resolveNpmCli();
  return [
    { name: 'build-host --check', cmd: NODE, args: [join(rootDir, 'scripts', 'build-host.mjs'), '--check'] },
    { name: 'build-client --check', cmd: NODE, args: [join(rootDir, 'scripts', 'build-client.mjs'), '--check'] },
    { name: 'gate --accept-unjudged=arch-claims,cards', cmd: NODE, args: [cli, 'run', 'gate', '--', '--accept-unjudged=arch-claims,cards'] },
    { name: 'sync-prompts --check', cmd: NODE, args: [join(rootDir, 'scripts', 'sync-prompts.mjs'), '--check'] },
    { name: 'full tests', cmd: NODE, args: ['--test', ...tests] },
  ];
}

// ---- 运行时辅助（可被 main 的 deps 覆盖以便测试）----
function run(cmd, args) {
  execFileSync(cmd, args, { stdio: 'inherit', cwd: root });
}
function runNode(script, args) {
  run(NODE, [join(root, 'scripts', script), ...args]);
}
function sh(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8', cwd: root }).trim();
}

// npm-cli.js 解析：优先仓库内 node_modules/npm（旧路径），缺失时回退 node 同级全局 npm
// （v3.2.3 修复：本机 node_modules/npm 不存在，硬编码路径 MODULE_NOT_FOUND 曾阻塞发布；
// 不跑 `npm root -g`——Windows 下 execFileSync 无法直接执行 .cmd，且 PATH 布局不可靠）
let npmCliCache = null;
function resolveNpmCli() {
  if (npmCliCache) return npmCliCache;
  const local = join(root, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (existsSync(local)) { npmCliCache = local; return local; }
  const nodeDir = dirname(process.execPath);
  const candidates = [
    join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const p of candidates) if (existsSync(p)) { npmCliCache = p; return p; }
  throw new Error('npm-cli.js not found: 仓库 node_modules/npm 与 node 同级全局 npm 均缺失');
}

function http(url, opts) {
  const u = new URL(url);
  const transport = u.protocol === 'http:' ? require('node:http') : require('node:https');
  return new Promise((resolvePromise, reject) => {
    const req = transport.request(u, {
      method: opts.method || 'GET',
      headers: { authorization: 'token ' + TOKEN, 'user-agent': 'dsh-release', 'content-type': 'application/json', ...(opts.headers || {}) },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolvePromise({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (opts.body !== undefined) req.write(typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body));
    req.end();
  });
}

function syncPackageLockFile(version, d) {
  if (!d.exists(LOCK)) return false;
  const lock = JSON.parse(d.readFile(LOCK));
  syncPackageLockVersion(lock, version);
  d.writeFile(LOCK, JSON.stringify(lock, null, 2) + '\n');
  return true;
}

function executePlan(plan, d) {
  for (const step of plan) {
    d.log('-- ' + step.name);
    try { d.run(step.cmd, step.args); }
    catch (e) { d.error('预检失败：' + step.name); return false; }
  }
  return true;
}

/** 发布主流程；返回退出码而不是直接 process.exit（便于 import 测试）。 */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const d = {
    readFile: (p) => readFileSync(p, 'utf8'),
    readBinary: (p) => readFileSync(p),
    writeFile: (p, content) => writeFileSync(p, content, 'utf8'),
    exists: existsSync,
    stat: statSync,
    run,
    sh,
    http,
    now: () => new Date(),
    log: (...a) => console.log(...a),
    error: (...a) => console.error(...a),
    resolveNpmCli,
    ...deps,
  };
  const dryRun = argv.includes('--dry-run');
  const pkg = JSON.parse(d.readFile(PKG));
  const cur = pkg.version;
  const next = computeNextVersion(cur, argv);
  const tag = 'v' + next;
  d.log('发布 ' + cur + ' → ' + next + '（tag ' + tag + '）' + (dryRun ? ' [dry-run]' : ''));

  if (!dryRun) {
    // P1-7：发布前必须干净（否则显式 add 不会带走未提交源码，tag 会指向不完整内容）。
    const dirty = dirtyWorktreePaths(d.sh('git', ['status', '--porcelain']));
    if (dirty.length > 0) {
      d.error('发布前工作区不干净，拒绝发布（请先提交/清理）：');
      for (const p of dirty) d.error('  ' + p);
      return 1;
    }
    const docErrors = releaseDocErrors(next);
    if (docErrors.length > 0) {
      d.error('发布文档未就绪（文档必须先单独 commit）：');
      for (const e of docErrors) d.error('  ' + e);
      return 1;
    }
    d.log('== build（版本注入见头注订正：实为运行时直读，非构建期注入）==');
    d.run(NODE, [join(root, 'scripts', 'build-host.mjs')]);
    d.run(NODE, [join(root, 'scripts', 'build-client.mjs')]);
  } else {
    d.log('== 预检（dry-run：只读，不 build）==');
  }

  const plan = buildPreflightPlan({ pkg, npmCli: d.resolveNpmCli(), rootDir: root });
  if (!executePlan(plan, d)) return 1;

  if (dryRun) {
    d.log('[dry-run] 校验通过，未做任何写操作。');
    return 0;
  }

  // ---- bump 版本 + 同步 package-lock ----
  const bumped = JSON.parse(d.readFile(PKG));
  bumped.version = next;
  d.writeFile(PKG, JSON.stringify(bumped, null, 2) + '\n');
  if (!syncPackageLockFile(next, d)) d.log('⚠ package-lock.json 缺位，跳过锁同步');
  d.log('== bump 后 package-lock 身份校验 ==');
  d.run(NODE, ['--test', 'test/package-lock-identity.test.cjs']);

  d.run(NODE, [join(root, 'scripts', 'build-host.mjs')]);
  d.run(NODE, [join(root, 'scripts', 'build-client.mjs')]);
  d.log('== npm pack ==');
  const npmCli = d.resolveNpmCli();
  const packOut = d.sh(NODE, [npmCli, 'pack', '--pack-destination', '.']).split('\n').pop().trim();
  const tgz = join(root, packOut);
  if (!d.exists(tgz)) { d.error('npm pack 失败'); return 1; }
  d.log('产物: ' + packOut + ' (' + d.stat(tgz).size + 'B)');

  // ---- git commit + tag ----
  d.log('== git commit + tag ==');
  const stagePaths = releaseStagePaths(next).filter((p) => d.exists(join(root, p)));
  d.log('git add -- ' + stagePaths.join(' '));
  d.sh('git', ['add', '--', ...stagePaths]);
  d.sh('git', ['commit', '-m', 'release: v' + next + '（自动发布 ' + d.now().toISOString().slice(0, 10) + '）']);
  d.sh('git', ['tag', tag]);
  d.sh('git', ['push', 'https://' + TOKEN + '@github.com/' + REPO + '.git', 'main']);
  d.sh('git', ['push', 'https://' + TOKEN + '@github.com/' + REPO + '.git', tag]);

  // ---- GitHub Release + 资产 ----
  d.log('== GitHub Release ==');
  const notesFile = join(root, 'release-notes', next + '.md');
  const notesBody = d.exists(notesFile)
    ? d.readFile(notesFile)
    : '自动发布 v' + next + '（build --check 校验 + 全量测试通过）。详见 CHANGELOG.md。';
  d.log(d.exists(notesFile) ? '正文: release-notes/' + next + '.md' : '正文: 通用文案（未找到 release-notes/' + next + '.md）');
  const rel = await d.http('https://api.github.com/repos/' + REPO + '/releases', {
    method: 'POST',
    body: { tag_name: tag, name: tag, body: notesBody, draft: false, prerelease: false },
  });
  if (rel.status >= 300) { d.error('Release 创建失败: ' + rel.status + ' ' + rel.body.slice(0, 300)); return 1; }
  const release = JSON.parse(rel.body);
  d.log('Release: ' + release.html_url);

  d.log('== 上传 tgz 资产 ==');
  const up = await d.http('https://uploads.github.com/repos/' + REPO + '/releases/' + release.id + '/assets?name=' + encodeURIComponent(packOut), {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', 'content-length': d.stat(tgz).size },
    body: d.readBinary(tgz),
  });
  if (up.status >= 300) { d.error('资产上传失败: ' + up.status + ' ' + up.body.slice(0, 300)); return 1; }
  const asset = JSON.parse(up.body);
  d.log('资产: ' + asset.browser_download_url);

  d.log('== 上传 .sha256 资产 ==');
  const { createHash } = require('node:crypto');
  const sha256 = createHash('sha256').update(d.readBinary(tgz)).digest('hex');
  const shaName = packOut + '.sha256';
  const shaBody = sha256 + '  ' + packOut + '\n';
  const upSha = await d.http('https://uploads.github.com/repos/' + REPO + '/releases/' + release.id + '/assets?name=' + encodeURIComponent(shaName), {
    method: 'POST',
    headers: { 'content-type': 'text/plain; charset=utf-8', 'content-length': Buffer.byteLength(shaBody) },
    body: shaBody,
  });
  if (upSha.status >= 300) { d.error('.sha256 资产上传失败: ' + upSha.status + ' ' + upSha.body.slice(0, 300)); return 1; }
  d.log('sha256: ' + sha256);

  d.log('');
  d.log('✅ 发布完成：' + tag);
  d.log('   安装命令：dsh plugin --profile web add github:' + REPO + '#' + tag);
  return 0;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main(process.argv.slice(2)).then((code) => { if (code) process.exitCode = code; }).catch((e) => {
    console.error(e && e.stack ? e.stack : e);
    process.exitCode = 1;
  });
}
