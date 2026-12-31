import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, 'dist');
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const SYNC_STATE_PATH = path.resolve(__dirname, 'sync', 'state.json');

const PORT = Number(process.env.DEFAULT_APP_PORT || 3000);
const HOST = '0.0.0.0';
const FOLDER_ID = '1hW81cCvQUV0xPxGCXAjIQ_tRuc-DgIzm';

const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,120}$/;
const SHA_RE = /^[0-9a-f]{40}$/i;
const ASSET_PATH_RE = /^assets\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,180}\.(webp|pdf|png|jpe?g)$/i;
const PUBLIC_ASSET_RE = /^assets\/aistudio\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,180}\.(png|jpe?g|webp|svg)$/i;
const STATIC_ROOT_FILES = new Map([
  ['index.html', 'text/html; charset=utf-8'],
  ['app.js', 'text/javascript; charset=utf-8'],
  ['styles.css', 'text/css; charset=utf-8'],
  ['manifest.json', 'application/manifest+json; charset=utf-8'],
  ['favicon.ico', 'image/x-icon'],
  ['favicon.svg', 'image/svg+xml'],
]);

function normalizeRepo(raw) {
  let value = (raw || 'toktoki203/ocb-quick-feed').trim();
  value = value.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  return value;
}

const GITHUB_REPO = normalizeRepo(process.env.GITHUB_REPO);
const GITHUB_BRANCH = (process.env.GITHUB_BRANCH || 'main').trim();
const GITHUB_TOKEN = (process.env.GITHUB_TOKEN || '').trim();
const CONFIG_ERROR = !REPO_RE.test(GITHUB_REPO)
  ? 'Giá trị GITHUB_REPO không hợp lệ (định dạng đúng: owner/repo).'
  : !BRANCH_RE.test(GITHUB_BRANCH) || GITHUB_BRANCH.includes('..')
    ? 'Giá trị GITHUB_BRANCH không hợp lệ.'
    : null;

const TREE_TTL_MS = 30_000;
const MAX_BLOB_CACHE_BYTES = 64 * 1024 * 1024;

let treeCache = {
  fetchedAt: 0,
  files: null,
  commitSha: null,
  error: null,
  statusCode: null,
};

const blobCache = new Map();
let blobCacheBytes = 0;

function contentTypeFor(filePath) {
  if (STATIC_ROOT_FILES.has(filePath)) return STATIC_ROOT_FILES.get(filePath);
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeResolve(baseDir, relPath) {
  const resolved = path.resolve(baseDir, relPath);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

async function fileExists(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

async function hasLocalDist() {
  const indexFile = safeResolve(DIST_DIR, 'index.html');
  const storiesFile = safeResolve(DIST_DIR, 'stories.json');
  if (!indexFile || !storiesFile) return false;
  const [hasIndex, hasStories] = await Promise.all([
    fileExists(indexFile),
    fileExists(storiesFile),
  ]);
  return hasIndex && hasStories;
}

function githubHeaders(accept) {
  const headers = {
    Accept: accept,
    'User-Agent': 'ocb-quick-feed-ai-studio',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${GITHUB_TOKEN}`;
  }
  return headers;
}

function putBlobCache(sha, buffer) {
  if (buffer.byteLength > MAX_BLOB_CACHE_BYTES / 2) return;
  if (blobCache.has(sha)) {
    blobCacheBytes -= blobCache.get(sha).byteLength;
    blobCache.delete(sha);
  }
  while (blobCacheBytes + buffer.byteLength > MAX_BLOB_CACHE_BYTES && blobCache.size > 0) {
    const oldestKey = blobCache.keys().next().value;
    blobCacheBytes -= blobCache.get(oldestKey).byteLength;
    blobCache.delete(oldestKey);
  }
  blobCache.set(sha, buffer);
  blobCacheBytes += buffer.byteLength;
}

async function loadGitHubTree(force = false) {
  const now = Date.now();
  if (CONFIG_ERROR) {
    return {
      fetchedAt: now,
      files: null,
      commitSha: null,
      error: CONFIG_ERROR,
      statusCode: 400,
    };
  }
  if (!force && treeCache.fetchedAt && now - treeCache.fetchedAt < TREE_TTL_MS) {
    return treeCache;
  }

  const branchUrl = `https://api.github.com/repos/${GITHUB_REPO}/branches/${encodeURIComponent(GITHUB_BRANCH)}`;
  try {
    const branchRes = await fetch(branchUrl, {
      headers: githubHeaders('application/vnd.github+json'),
      signal: AbortSignal.timeout(8000),
    });

    if (!branchRes.ok) {
      let reason = `GitHub trả về mã lỗi ${branchRes.status}`;
      if (branchRes.status === 404) {
        reason = GITHUB_TOKEN
          ? 'Không tìm thấy repository hoặc token chưa có quyền đọc (Contents: Read-only).'
          : 'Repository đang ở chế độ Private nên chưa thể đọc nếu chưa cấu hình GITHUB_TOKEN.';
      } else if (branchRes.status === 401) {
        reason = 'GITHUB_TOKEN không hợp lệ hoặc đã hết hạn.';
      } else if (branchRes.status === 403) {
        reason = 'Bị giới hạn truy cập hoặc GITHUB_TOKEN thiếu quyền Contents: Read-only.';
      }
      treeCache = {
        fetchedAt: now,
        files: null,
        commitSha: null,
        error: reason,
        statusCode: branchRes.status,
      };
      return treeCache;
    }

    const branchData = await branchRes.json();
    const commitSha = branchData?.commit?.sha || null;
    const treeSha = branchData?.commit?.commit?.tree?.sha || GITHUB_BRANCH;

    const treeUrl = `https://api.github.com/repos/${GITHUB_REPO}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`;
    const treeRes = await fetch(treeUrl, {
      headers: githubHeaders('application/vnd.github+json'),
      signal: AbortSignal.timeout(8000),
    });

    if (!treeRes.ok) {
      treeCache = {
        fetchedAt: now,
        files: null,
        commitSha,
        error: `Không thể đọc danh sách tệp từ GitHub (HTTP ${treeRes.status}).`,
        statusCode: treeRes.status,
      };
      return treeCache;
    }

    const treeData = await treeRes.json();
    const files = new Map();
    for (const item of treeData.tree || []) {
      if (item.type !== 'blob' || typeof item.path !== 'string') continue;
      if (item.path.startsWith('dist/') || item.path === 'sync/state.json') {
        files.set(item.path, { sha: item.sha, size: item.size || 0 });
      }
    }

    if (!files.has('dist/index.html') || !files.has('dist/stories.json')) {
      treeCache = {
        fetchedAt: now,
        files,
        commitSha,
        error: 'Repository trên GitHub không có đủ dist/index.html và dist/stories.json.',
        statusCode: 404,
      };
      return treeCache;
    }

    treeCache = {
      fetchedAt: now,
      files,
      commitSha,
      error: null,
      statusCode: 200,
    };
    return treeCache;
  } catch (err) {
    treeCache = {
      fetchedAt: now,
      files: null,
      commitSha: null,
      error: `Không thể kết nối GitHub API: ${err?.message || 'Lỗi mạng'}`,
      statusCode: 502,
    };
    return treeCache;
  }
}

async function fetchGitHubFile(repoPath, forceTree = false) {
  const tree = await loadGitHubTree(forceTree);
  if (!tree.files) return null;

  const entry = tree.files.get(repoPath);
  if (!entry || !SHA_RE.test(entry.sha)) return null;

  if (blobCache.has(entry.sha)) {
    return { buffer: blobCache.get(entry.sha), etag: entry.sha };
  }

  const blobUrl = `https://api.github.com/repos/${GITHUB_REPO}/git/blobs/${encodeURIComponent(entry.sha)}`;
  const res = await fetch(blobUrl, {
    headers: githubHeaders('application/vnd.github.raw+json'),
    signal: AbortSignal.timeout(20000),
  });

  if (!res.ok) {
    throw new Error(`GitHub blob fetch failed (${res.status}) for ${repoPath}`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  putBlobCache(entry.sha, buffer);
  return { buffer, etag: entry.sha };
}

async function fetchRawPublicFile(repoPath, timeoutMs = 4000) {
  if (CONFIG_ERROR) return null;
  const rawUrl = `https://raw.githubusercontent.com/${GITHUB_REPO}/${encodeURIComponent(GITHUB_BRANCH)}/${repoPath}`;
  try {
    const res = await fetch(rawUrl, {
      headers: { 'User-Agent': 'ocb-quick-feed-ai-studio' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    const etag = (res.headers.get('etag') || '').replaceAll('"', '') || `raw-${buffer.byteLength}`;
    return { buffer, etag };
  } catch {
    return null;
  }
}

async function fetchLatestFromGitHub(repoPath, forceTree = false, timeoutMs = 4000) {
  if (GITHUB_TOKEN) {
    return fetchGitHubFile(repoPath, forceTree);
  }
  const raw = await fetchRawPublicFile(repoPath, timeoutMs);
  if (raw) return raw;
  return fetchGitHubFile(repoPath, forceTree);
}

async function buildCatalogResponse(forceRefresh) {
  try {
    const storiesFile = await fetchLatestFromGitHub('dist/stories.json', forceRefresh, 3500);
    if (storiesFile) {
      const parsed = JSON.parse(storiesFile.buffer.toString('utf8'));
      let syncedAt = null;
      let sourceFolderId = FOLDER_ID;
      try {
        const stateFile = await fetchLatestFromGitHub('sync/state.json', false, 2000);
        if (stateFile) {
          const state = JSON.parse(stateFile.buffer.toString('utf8'));
          if (typeof state?.syncedAt === 'string') syncedAt = state.syncedAt;
          if (typeof state?.sourceFolderId === 'string') sourceFolderId = state.sourceFolderId;
        }
      } catch {
        // Optional sync/state.json
      }
      const payload = Array.isArray(parsed)
        ? { sourceFolderId, syncedAt, stories: parsed }
        : parsed;
      return { payload, etag: storiesFile.etag, source: 'github' };
    }
  } catch {
    // Fall back to local snapshot below
  }

  if (await hasLocalDist()) {
    const storiesFile = safeResolve(DIST_DIR, 'stories.json');
    const raw = await fs.readFile(storiesFile, 'utf8');
    const parsed = JSON.parse(raw);
    let syncedAt = null;
    if (await fileExists(SYNC_STATE_PATH)) {
      try {
        const state = JSON.parse(await fs.readFile(SYNC_STATE_PATH, 'utf8'));
        syncedAt = state?.syncedAt ?? null;
      } catch {
        // Ignore malformed optional sync/state.json
      }
    }
    const payload = Array.isArray(parsed)
      ? { sourceFolderId: FOLDER_ID, syncedAt, stories: parsed }
      : parsed;
    return { payload, etag: 'local-dist', source: 'local' };
  }

  return null;
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.byteLength,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(res.req?.method === 'HEAD' ? undefined : body);
}

function renderSetupPage(statusInfo) {
  const repoEsc = escapeHtml(GITHUB_REPO);
  const branchEsc = escapeHtml(GITHUB_BRANCH);
  const errorEsc = escapeHtml(statusInfo.error || 'Chưa có dữ liệu từ GitHub.');
  const tokenState = GITHUB_TOKEN ? 'Đã thiết lập GITHUB_TOKEN (kiểm tra lại quyền đọc repo)' : 'Chưa thiết lập GITHUB_TOKEN';

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>OCB Quick Feed — Kết nối dữ liệu GitHub</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f6f7f5;
      --surface: #ffffff;
      --ink: #12211a;
      --muted: #526259;
      --accent: #008c44;
      --accent-dark: #006b34;
      --border: #dce3de;
      --warn-bg: #fff8ea;
      --warn-border: #f0cf85;
      --warn-ink: #6e4a00;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--ink);
      display: grid;
      place-items: center;
      padding: 24px 16px;
      line-height: 1.55;
    }
    main {
      width: 100%;
      max-width: 680px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 28px;
      box-shadow: 0 12px 32px rgba(18, 33, 26, 0.06);
    }
    .brand {
      display: inline-block;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--accent);
      margin-bottom: 8px;
    }
    h1 {
      margin: 0 0 12px;
      font-size: 24px;
      line-height: 1.25;
    }
    p {
      margin: 0 0 14px;
      color: var(--muted);
    }
    .alert {
      background: var(--warn-bg);
      border: 1px solid var(--warn-border);
      color: var(--warn-ink);
      border-radius: 10px;
      padding: 12px 14px;
      font-size: 14px;
      margin: 16px 0 20px;
    }
    .meta {
      display: grid;
      gap: 6px;
      font-size: 14px;
      padding: 12px 14px;
      border-radius: 10px;
      background: #f2f5f3;
      margin-bottom: 20px;
    }
    .meta code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13px;
      color: var(--ink);
    }
    h2 {
      margin: 20px 0 10px;
      font-size: 16px;
    }
    ol {
      margin: 0 0 20px;
      padding-left: 20px;
      color: var(--ink);
      font-size: 14.5px;
    }
    li { margin-bottom: 8px; }
    code {
      background: #eef2ef;
      padding: 1px 6px;
      border-radius: 5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13px;
    }
    .actions {
      display: flex;
      gap: 12px;
      flex-wrap: wrap;
      align-items: center;
      margin-top: 8px;
    }
    button {
      appearance: none;
      border: 0;
      background: var(--accent);
      color: #fff;
      font-weight: 600;
      font-size: 14px;
      padding: 10px 18px;
      border-radius: 10px;
      cursor: pointer;
    }
    button:hover { background: var(--accent-dark); }
    button:disabled { opacity: 0.6; cursor: wait; }
    #msg { font-size: 13.5px; color: var(--muted); }
  </style>
</head>
<body>
  <main>
    <div class="brand">OCB Quick Feed V3</div>
    <h1>Chưa đọc được dữ liệu thật từ GitHub</h1>
    <p>
      Khi import dự án vào AI Studio, thư mục <code>dist/</code> (chứa giao diện gốc
      <code>index.html</code>, <code>app.js</code>, <code>styles.css</code>, <code>stories.json</code> và toàn bộ ảnh/PDF trong <code>dist/assets/</code>)
      không được sao chép kèm. Ứng dụng không tạo dữ liệu giả mà sẽ tải trực tiếp đúng dữ liệu từ repository GitHub của bạn.
    </p>

    <div class="alert">
      <strong>Trạng thái hiện tại:</strong> ${errorEsc}
    </div>

    <div class="meta">
      <div><strong>Repository:</strong> <code>${repoEsc}</code> (nhánh <code>${branchEsc}</code>)</div>
      <div><strong>Xác thực máy chủ:</strong> <code>${escapeHtml(tokenState)}</code></div>
    </div>

    <h2>Cách 1 — Đồng bộ trực tiếp từ GitHub (Khuyên dùng)</h2>
    <ol>
      <li>Trên GitHub, tạo một <strong>Fine-grained Personal Access Token</strong> chỉ chọn đúng repository <code>${repoEsc}</code> với quyền <code>Repository permissions → Contents: Read-only</code>.</li>
      <li>Trong AI Studio, mở mục <strong>Settings → Secrets / Environment Variables</strong> và thêm biến <code>GITHUB_TOKEN</code> với giá trị token vừa tạo.</li>
      <li>Lưu và khởi động lại ứng dụng (hoặc bấm nút kiểm tra bên dưới). Mọi cập nhật mới từ GitHub Actions sẽ tự động hiển thị đúng nguyên bản.</li>
    </ol>

    <h2>Cách 2 — Đưa trực tiếp thư mục <code>dist/</code> vào dự án</h2>
    <ol>
      <li>Sao chép nguyên thư mục <code>dist/</code> từ GitHub (<code>index.html</code>, <code>app.js</code>, <code>styles.css</code>, <code>stories.json</code>, <code>assets/</code>) vào dự án này; máy chủ sẽ tự động phát hiện và phục vụ ngay lập tức.</li>
    </ol>

    <div class="actions">
      <button id="retry" type="button">Kiểm tra lại kết nối GitHub</button>
      <span id="msg"></span>
    </div>
  </main>
  <script>
    const btn = document.getElementById('retry');
    const msg = document.getElementById('msg');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      msg.textContent = 'Đang kiểm tra kết nối tới GitHub...';
      try {
        const res = await fetch('/api/github/refresh', { method: 'POST' });
        const data = await res.json();
        if (data.ready) {
          msg.textContent = 'Đã kết nối thành công! Đang tải dữ liệu thật...';
          window.location.reload();
        } else {
          msg.textContent = data.error || 'Vẫn chưa đọc được repository.';
          btn.disabled = false;
        }
      } catch {
        msg.textContent = 'Không thể liên hệ máy chủ.';
        btn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
}

function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function handleRequest(req, res) {
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const cleanPath = reqUrl.pathname.replace(/^\/+/, '');
  const method = req.method || 'GET';

  if ((cleanPath === 'health' || cleanPath === '_health') && (method === 'GET' || method === 'HEAD')) {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(method === 'HEAD' ? undefined : '{"ok":true}');
    return;
  }

  if (cleanPath === 'api/github/status' && (method === 'GET' || method === 'HEAD')) {
    const local = await hasLocalDist();
    if (local) {
      const cat = await buildCatalogResponse(false);
      return sendJson(res, 200, {
        source: 'local',
        repo: GITHUB_REPO,
        branch: GITHUB_BRANCH,
        hasToken: Boolean(GITHUB_TOKEN),
        ready: true,
        storyCount: cat?.payload?.stories?.length ?? 0,
        syncedAt: cat?.payload?.syncedAt ?? null,
      });
    }
    const tree = await loadGitHubTree(reqUrl.searchParams.get('refresh') === '1');
    return sendJson(res, 200, {
      source: 'github',
      repo: GITHUB_REPO,
      branch: GITHUB_BRANCH,
      hasToken: Boolean(GITHUB_TOKEN),
      ready: Boolean(tree.files && !tree.error),
      commitSha: tree.commitSha,
      error: tree.error,
    });
  }

  if (cleanPath === 'api/github/refresh' && method === 'POST') {
    if (!isSameOrigin(req)) {
      return sendJson(res, 403, { error: 'Forbidden origin' });
    }
    if (await hasLocalDist()) {
      return sendJson(res, 200, { source: 'local', ready: true });
    }
    const tree = await loadGitHubTree(true);
    return sendJson(res, 200, {
      source: 'github',
      ready: Boolean(tree.files && !tree.error),
      commitSha: tree.commitSha,
      error: tree.error,
    });
  }

  if (method !== 'GET' && method !== 'HEAD') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  if (cleanPath === 'stories.json' || cleanPath === 'api/sync/status') {
    const forceRefresh =
      reqUrl.search.length > 0 ||
      req.headers['cache-control'] === 'no-cache' ||
      req.headers.pragma === 'no-cache';
    const cat = await buildCatalogResponse(forceRefresh);
    if (!cat) {
      const tree = await loadGitHubTree(false);
      return sendJson(res, 503, {
        error: tree.error || 'GitHub catalog unavailable',
        repo: GITHUB_REPO,
        branch: GITHUB_BRANCH,
      });
    }
    return sendJson(res, 200, cat.payload, {
      ETag: `"${cat.etag}"`,
      'X-OCB-Data-Source': cat.source,
    });
  }

  const targetPath = cleanPath || 'index.html';
  const isAllowedStatic = STATIC_ROOT_FILES.has(targetPath);
  const isAllowedAsset = !targetPath.includes('..') && ASSET_PATH_RE.test(targetPath);
  const isAllowedPublicAsset = !targetPath.includes('..') && PUBLIC_ASSET_RE.test(targetPath);

  if (isAllowedPublicAsset) {
    const publicFile = safeResolve(PUBLIC_DIR, targetPath);
    if (publicFile && (await fileExists(publicFile))) {
      const buf = await fs.readFile(publicFile);
      res.writeHead(200, {
        'Content-Type': contentTypeFor(targetPath),
        'Content-Length': buf.byteLength,
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(method === 'HEAD' ? undefined : buf);
      return;
    }
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(method === 'HEAD' ? undefined : 'Asset not found');
    return;
  }

  if (!isAllowedStatic && !isAllowedAsset) {
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(method === 'HEAD' ? undefined : 'Not found');
    return;
  }

  // 1. Serve immutable/synced local dist/ files immediately when present
  const localFile = safeResolve(DIST_DIR, targetPath);
  if (localFile && (await fileExists(localFile))) {
    const buf = await fs.readFile(localFile);
    res.writeHead(200, {
      'Content-Type': contentTypeFor(targetPath),
      'Content-Length': buf.byteLength,
      'Cache-Control': isAllowedAsset ? 'private, max-age=86400' : 'private, no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(method === 'HEAD' ? undefined : buf);
    return;
  }

  // 2. Serve newly added or unbundled files directly from GitHub dist/
  const forceTree = targetPath === 'index.html' && reqUrl.searchParams.get('refresh') === '1';
  const ghFile = await fetchLatestFromGitHub(`dist/${targetPath}`, forceTree, isAllowedAsset ? 15000 : 5000);
  if (ghFile) {
    res.writeHead(200, {
      'Content-Type': contentTypeFor(targetPath),
      'Content-Length': ghFile.buffer.byteLength,
      'Cache-Control': isAllowedAsset ? 'private, max-age=86400' : 'private, no-cache',
      ETag: `"${ghFile.etag}"`,
      'X-Content-Type-Options': 'nosniff',
      'X-OCB-Data-Source': 'github',
    });
    res.end(method === 'HEAD' ? undefined : ghFile.buffer);
    return;
  }

  // 3. If root page cannot load from GitHub yet, show clear setup instructions (no fake data)
  if (targetPath === 'index.html') {
    const tree = await loadGitHubTree(false);
    const html = Buffer.from(renderSetupPage(tree), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': html.byteLength,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(method === 'HEAD' ? undefined : html);
    return;
  }

  res.writeHead(404, {
    'Content-Type': 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(method === 'HEAD' ? undefined : 'Not found');
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    console.error('OCB server error:', err?.message || err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'Internal server error' });
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`OCB Quick Feed server listening on http://${HOST}:${PORT}`);
});
