const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../web');
const screenshotDir = process.env.IMAGE_HOSTING_SCREENSHOTS;
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a9sAAAAASUVORK5CYII=', 'base64');

async function fixture(browser, { theme = 'light', width = 1280, anonymous = false, signedOut = false, noWorkspace = false, nearExpiry = false, fileActions = false, legacyDisplayName = '', backupState = null, clockTime = null, folderHierarchy = false, backupHierarchy = false, emptyBackup = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
  const calls = [];
  let polls = 0;
  let failure = false;
  let folderEntries = 0;
  let uploadConflict = false;
  let downloadFailure = false;
  let backupPollFailure = false;
  let restoreFailure = false;
  const displayNames = new Map(legacyDisplayName ? [['hero.png', legacyDisplayName]] : []);
  const publishedCopies = [];
  const publishedMoves = new Map();
  function publishedPaths() {
    return ['hero.png', 'logo/logo.png', 'logo/old.png', ...publishedCopies.map(item => item.relPath)]
      .map(path => publishedMoves.get(path) || path);
  }
  let moveConflict = false;
  let logoChange = { changeType: 'updated', changedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const heroChange = { changeType: 'new', changedAt: new Date(Date.now() - (nearExpiry ? 86400000 - 20000 : 0)).toISOString(), updatedAt: new Date().toISOString() };
  const drive = [
    { name: 'Campaigns', path: 'Campaigns', kind: 'folder' },
    { name: 'logo.png', path: 'logo.png', kind: 'file', size: 12000, contentType: 'image/png', previewUrl: 'https://images.test/logo.png', updatedAt: '2026-11-22T11:00:00Z' }
  ];
  const backup = { id: 'snapshot', status: 'completed', sandboxes: ['demo'], fileCount: 3, bytes: 34000, createdAt: '2026-11-22T10:00:00Z' };
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({ theme, anonymous, signedOut }) => {
    localStorage.setItem('aepTheme', theme);
    window.__fixtureAnonymous = anonymous;
    window.__fixtureSignedOut = signedOut;
    window.__fixtureUid = 'owner-one';
  }, { theme, anonymous, signedOut });
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === 'images.test') {
      assert.equal(request.headers().authorization, undefined, 'signed previews/downloads must not receive lab tokens');
      if (downloadFailure) return route.fulfill({ status: 503, body: 'Unavailable' });
      return route.fulfill({ contentType: url.pathname.endsWith('.zip') ? 'application/zip' : 'image/png', body: image });
    }
    if (url.pathname.endsWith('/aep-global-sandbox.js')) {
      return route.fulfill({ contentType: 'application/javascript', body: `window.AepGlobalSandbox={
        getSandboxName:()=> 'demo', loadSandboxesIntoSelect:async (select)=>{select.innerHTML='<option value="demo">demo</option><option value="retail">retail</option>';},
        onSandboxSelectChange:()=>{},attachStorageSync:()=>{}
      };` });
    }
    if (url.pathname.endsWith('/aep-lab-sandbox-sync.js')) {
      return route.fulfill({ contentType: 'application/javascript', body: `window.AepLabSandboxSync={
        whenReady:Promise.resolve(),
        getAuthHeaders:async()=>window.__fixtureSignedOut?{}:{Authorization:'Bearer fixture'}
      }; window.firebase={apps:[{}],auth:()=>({
        currentUser:window.__fixtureSignedOut?null:{isAnonymous:window.__fixtureAnonymous,uid:window.__fixtureUid},
        onAuthStateChanged:callback=>{window.__fixtureAuthChange=callback;}
      })};` });
    }
    if (url.pathname.endsWith('/aep-lab-nav.js') || url.pathname.endsWith('/aep-theme-prefs.js')) {
      return route.fulfill({ contentType: 'application/javascript', body: '' });
    }
    if (url.hostname !== 'aep.test') return route.abort();
    if (url.pathname.startsWith('/api/')) {
      calls.push({ path: url.pathname, query: url.searchParams, method: request.method(), body: request.postDataJSON() });
      assert.equal(request.headers().authorization, 'Bearer fixture', 'every API request is authenticated');
      if (failure && url.pathname.endsWith('/drive')) return route.fulfill({ status: 500, json: { ok: false, error: 'Storage unavailable' } });
      let result = { ok: true };
      if (url.pathname.endsWith('/sandboxes-used')) {
        result.sandboxes = noWorkspace ? [] : [{ name: 'demo', fileCount: 2 }];
        if (noWorkspace) result.reason = 'An owned lab workspace is required.';
      }
      else if (url.pathname.endsWith('/library') && request.method() === 'GET') {
        assert.equal(url.searchParams.get('limit'), '100');
        result.items = url.searchParams.has('cursor') ?
          [{ relPath: 'hero.png', file: 'hero.png', size: 22000, contentType: 'image/png', cdnUrl: '/cdn/demo/hero.png', ...heroChange }] :
          [
            { relPath: 'logo/logo.png', file: 'logo.png', folder: 'logo', size: 12000, contentType: 'image/png', cdnUrl: '/cdn/demo/logo/logo.png', ...logoChange },
            { relPath: 'logo/old.png', file: 'old.png', folder: 'logo', changeType: 'new', changedAt: new Date(Date.now() - 86401000).toISOString() }
          ];
        if (folderHierarchy && !url.searchParams.has('cursor')) {
          for (const relPath of ['logo/deep/banner.png', 'loyalty/card.png', 'mobile/app.png', 'empty/nested/.aep-library-folder']) {
            result.items.push({ relPath, contentType: relPath.endsWith('.aep-library-folder') ? 'application/json' : 'image/png', size: image.length });
          }
        }
        if (!url.searchParams.has('cursor')) result.nextCursor = 'page-two';
        else result.items.push(...publishedCopies.map(item => ({ ...item })));
        result.items.forEach(item => {
          item.relPath = publishedMoves.get(item.relPath) || item.relPath;
          item.file = item.relPath.split('/').pop();
          item.folder = item.relPath.slice(0, item.relPath.lastIndexOf('/') + 1).replace(/\/$/, '');
          item.cdnUrl = '/cdn/demo/' + item.relPath;
          item.displayName = displayNames.get(item.relPath);
        });
      } else if (url.pathname.endsWith('/library/display-name')) {
        const { relPath, newName } = request.postDataJSON();
        displayNames.set(relPath, newName);
        Object.assign(result, { relPath, displayName: newName });
      } else if (url.pathname.endsWith('/library/duplicate')) {
        const { relPath, newName } = request.postDataJSON();
        const target = relPath.slice(0, relPath.lastIndexOf('/') + 1) + newName;
        if (publishedPaths().includes(target)) {
          return route.fulfill({ status: 409, json: { error: 'Destination already exists' } });
        }
        publishedCopies.push({ relPath: target, file: newName, contentType: 'image/png', size: image.length, cdnUrl: '/cdn/demo/' + target });
        Object.assign(result, { relPath: target, displayName: newName });
      } else if (url.pathname.endsWith('/library/rename') && fileActions) {
        const { relPath, newRelPath } = request.postDataJSON();
        if (moveConflict || (relPath !== newRelPath && publishedPaths().includes(newRelPath))) {
          return route.fulfill({ status: 409, json: { error: 'Destination already exists' } });
        }
        const original = [...publishedMoves.entries()].find(([, current]) => current === relPath)?.[0] || relPath;
        publishedMoves.set(original, newRelPath);
        const displayName = displayNames.get(relPath);
        displayNames.delete(relPath);
        if (relPath.split('/').pop() !== newRelPath.split('/').pop()) displayNames.set(newRelPath, newRelPath.split('/').pop());
        else if (displayName) displayNames.set(newRelPath, displayName);
        Object.assign(result, { relPath, newRelPath });
      } else if (url.pathname.endsWith('/library/replace')) {
        logoChange = { changeType: 'updated', changedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        result.published = { path: 'demo/library/logo/logo.png', relPath: 'logo/logo.png', cdnUrl: '/cdn/demo/logo/logo.png', ...logoChange };
      } else if (url.pathname.endsWith('/library/upload')) result.uploaded = [{ relPath: 'upload.png', file: 'upload.png' }];
      else if (url.pathname.endsWith('/drive') && request.method() === 'GET') {
        result.items = fileActions ? drive.filter(item => item.path.slice(0, item.path.lastIndexOf('/') + 1).replace(/\/$/, '') === (url.searchParams.get('path') || '')) :
          url.searchParams.get('path') ? Array.from({ length: folderEntries }, (_, index) => ({
          name: index + '.png', path: url.searchParams.get('path') + '/' + index + '.png', kind: 'file'
        })) : drive;
      } else if (url.pathname.endsWith('/drive/upload')) {
        result.uploaded = uploadConflict ? [] : [{ name: 'upload.png', path: 'upload.png', kind: 'file' }];
        if (uploadConflict) result.errors = [{ name: 'upload.png', status: 409, error: 'Already exists' }];
      }
      else if (url.pathname.endsWith('/drive/rename') && fileActions) {
        const body = request.postDataJSON();
        const item = drive.find(item => item.path === body.path);
        item.path = body.newName; item.name = body.newName;
        Object.assign(result, { path: item.path, name: item.name });
      }
      else if (url.pathname.endsWith('/drive/duplicate') && fileActions) {
        const body = request.postDataJSON();
        if (drive.some(item => item.path === body.newName)) return route.fulfill({ status: 409, json: { error: 'Destination already exists' } });
        const item = { ...drive.find(item => item.path === body.path), path: body.newName, name: body.newName };
        drive.push(item);
        Object.assign(result, { path: item.path, name: item.name });
      }
      else if (url.pathname.endsWith('/drive/move') && fileActions) {
        const body = request.postDataJSON();
        if (drive.some(item => item.path === body.to)) return route.fulfill({ status: 409, json: { error: 'Destination already exists' } });
        const item = drive.find(item => item.path === body.from);
        item.path = body.to; item.name = body.to.split('/').pop();
        Object.assign(result, { from: body.from, to: body.to });
      }
      else if (url.pathname.endsWith('/drive/folder')) drive.push({ name: request.postDataJSON().path, path: request.postDataJSON().path, kind: 'folder' });
      else if (url.pathname.endsWith('/backups') && request.method() === 'GET') Object.assign(result, {
        backups: [backupState ? { ...backup, id: 'new-snapshot', ...backupState } : backup], totalBytes: backupState?.bytes ?? 34000
      });
      else if (url.pathname.endsWith('/backups') && request.method() === 'POST') result.backupId = 'new-snapshot';
      else if (url.pathname.endsWith('/new-snapshot')) {
        polls++;
        if (backupPollFailure) return route.fulfill({ status: 503, json: { ok: false, error: 'Worker status unavailable' } });
        result.backup = backupState ? { ...backup, id: 'new-snapshot', ...backupState } :
          { ...backup, id: 'new-snapshot', status: polls === 1 ? 'running' : 'completed', progress: { done: polls === 1 ? 1 : 3, total: 3 } };
      } else if (url.pathname.endsWith('/files')) {
        result.items = [
          { sandbox: 'demo', relPath: 'logo/logo.png', size: 12000, contentType: 'image/png', previewUrl: 'https://images.test/logo.png' },
          { sandbox: 'demo', relPath: 'hero.png', size: 22000, contentType: 'image/png', previewUrl: 'https://images.test/hero.png' }
        ];
        if (backupHierarchy) {
          result.items = url.searchParams.has('cursor') ? [
            { sandbox: 'demo', relPath: 'loyalty/cards/member.png', size: 12000, contentType: 'image/png', previewUrl: 'https://images.test/member.png' },
            { sandbox: 'demo', relPath: 'mobile/app.png', size: 12000, contentType: 'image/png', previewUrl: 'https://images.test/app.png' }
          ] : result.items;
          if (!url.searchParams.has('cursor')) {
            result.folders = ['demo', 'demo/empty', 'demo/empty/nested', 'demo/logo', 'demo/loyalty', 'demo/loyalty/cards', 'demo/mobile'];
            result.nextCursor = 'backup-page-two';
          }
        }
        if (emptyBackup) Object.assign(result, { items: [], folders: ['demo'], nextCursor: null });
      } else if (url.pathname.endsWith('/restore/preview')) {
        result.items = [
          { sandbox: 'demo', relPath: 'logo/logo.png', action: 'overwrite' },
          { sandbox: 'demo', relPath: 'hero.png', action: 'add' },
          { sandbox: 'demo', relPath: 'unchanged.png', action: 'unchanged' }
        ];
        result.counts = { add: 1, overwrite: 1, unchanged: 1 };
        if (request.postDataJSON().mode === 'replace') {
          result.items.push({ sandbox: 'demo', relPath: 'newer.png', action: 'delete' });
          Object.assign(result, { mode: 'replace', workspace: 'demo', snapshotVersion: 2, previewToken: 'a'.repeat(64) });
          result.counts.delete = 1;
        }
      } else if (url.pathname.endsWith('/restore')) {
        if (restoreFailure) return route.fulfill({ status: 409, json: { ok: false, error: 'The active folder changed. Review a new restore preview.' } });
        Object.assign(result, { restored: 1, skipped: 1 });
        if (request.postDataJSON().mode === 'replace') Object.assign(result, { mode: 'replace', deleted: 1, recoveryBackupId: 'recovery-snapshot' });
      }
      else if (url.pathname.endsWith('/download')) result.url = 'https://images.test/backup.zip';
      else if (url.pathname.endsWith('/scrapes')) result.items = [{ scrapeId: 'scrape', brandName: 'Demo' }];
      else if (url.pathname.endsWith('/scrapes/scrape')) result = { scrapeId: 'scrape', brandName: 'Demo', crawlSummary: { assets: { images: [{}], imagesV2: [] } } };
      // The production library routes return no `ok` field.
      if (url.pathname.includes('/image-hosting/library')) delete result.ok;
      return route.fulfill({ json: result });
    }
    if (url.pathname.startsWith('/cdn/')) {
      if (downloadFailure) return route.fulfill({ status: 503, body: 'Unavailable' });
      if (fileActions) {
        if (!publishedPaths().includes(decodeURIComponent(url.pathname.slice('/cdn/demo/'.length)))) return route.fulfill({ status: 404, body: 'Not found' });
      }
      return route.fulfill({ contentType: 'image/png', body: image });
    }
    const file = path.resolve(root, '.' + url.pathname);
    if (!file.startsWith(root + path.sep)) return route.abort();
    try {
      return route.fulfill({ contentType: { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript' }[path.extname(file)], body: await fs.readFile(file) });
    } catch (error) {
      if (error.code === 'ENOENT') return route.fulfill({ status: 404, body: '' });
      throw error;
    }
  });
  if (clockTime) {
    await page.clock.install({ time: new Date(clockTime.getTime() - 1000) });
    await page.clock.pauseAt(clockTime);
  } else if (nearExpiry) await page.clock.install();
  await page.goto('http://aep.test/profile-viewer/image-hosting.html');
  return {
    page, calls, errors, setFailure: value => { failure = value; }, setFolderEntries: value => { folderEntries = value; },
    setDownloadFailure: value => { downloadFailure = value; },
    setBackupState: value => { backupState = value; },
    setBackupPollFailure: value => { backupPollFailure = value; },
    setRestoreFailure: value => { restoreFailure = value; },
    setMoveConflict: value => { moveConflict = value; },
    setUploadConflict: value => { uploadConflict = value; }
  };
}

async function ready(page) {
  await page.waitForFunction(() => document.getElementById('imageHostingStatus').textContent === 'Image folders ready.');
}
async function settled(page) {
  await page.waitForFunction(() => document.getElementById('ihFiles').getAttribute('aria-busy') !== 'true');
}
async function assertDownload(page, button, filename) {
  const pending = page.waitForEvent('download');
  await button.click();
  const download = await pending;
  assert.equal(download.suggestedFilename(), filename);
  assert.deepEqual(await fs.readFile(await download.path()), image);
  await settled(page);
}

async function fileActionChecks(browser, theme) {
  const { page, calls, errors, setDownloadFailure } = await fixture(browser, { theme, fileActions: true, legacyDisplayName: 'Customer hero.png' });
  const details = page.locator('#ihDetails');
  const file = name => page.locator('#ihItems .ih-item').filter({ has: page.getByRole('button', { name, exact: true }) });
  await ready(page);
  await file('Customer hero.png').locator('.ih-thumbnail').click();
  assert.equal(await page.locator('#ihSelection').isVisible(), true, 'clicking an image also selects it');
  assert.equal(await page.getByRole('checkbox', { name: 'Select hero.png', exact: true }).isChecked(), true);
  assert.equal(await file('Customer hero.png').evaluate(row => row.classList.contains('is-selected')), true);
  await page.getByRole('checkbox', { name: 'Select hero.png', exact: true }).uncheck();
  assert.equal(await page.locator('#ihSelection').isVisible(), false, 'unchecking is not undone by the row click handler');
  await page.getByRole('button', { name: 'Customer hero.png', exact: true }).press('Enter');
  await settled(page);
  assert.equal(await page.getByRole('checkbox', { name: 'Select hero.png', exact: true }).isChecked(), true, 'keyboard opening selects the file too');
  for (const name of ['Rename', 'Download', 'Duplicate']) assert.ok(await details.getByRole('button', { name, exact: true }).isEnabled());
  page.once('dialog', dialog => {
    assert.match(dialog.message(), /changes the CDN URL; existing links will stop working/);
    return dialog.accept('Customer hero.png');
  });
  await details.getByRole('button', { name: 'Rename', exact: true }).click();
  await settled(page);
  assert.equal(await details.locator('h3').innerText(), 'Customer hero.png');
  assert.match(await details.innerText(), /\/cdn\/demo\/Customer%20hero.png/);
  assert.ok(calls.some(call => call.path.endsWith('/library/rename') && call.body.relPath === 'hero.png' &&
    call.body.newRelPath === 'Customer hero.png' && call.body.onConflict === 'error'), 'rename changes the stored path even when it already matches the display name');
  assert.ok(!calls.some(call => call.path.endsWith('/library/display-name')), 'renaming to a new stored filename is not a metadata-only update');
  assert.deepEqual(await page.evaluate(async () => [
    (await fetch('/cdn/demo/hero.png')).status, (await fetch('/cdn/demo/Customer%20hero.png')).status
  ]), [404, 200], 'rename changes the actual CDN path');
  await assertDownload(page, details.getByRole('button', { name: 'Download', exact: true }), 'Customer hero.png');
  await page.reload();
  await ready(page);
  await page.getByRole('button', { name: 'Customer hero.png', exact: true }).click();
  page.once('dialog', dialog => dialog.accept('Customer hero-copy.png'));
  await details.getByRole('button', { name: 'Duplicate', exact: true }).click();
  await settled(page);
  assert.equal(await details.locator('h3').innerText(), 'Customer hero-copy.png');
  assert.match(await details.innerText(), /\/cdn\/demo\/Customer%20hero-copy.png/);
  assert.equal(await page.getByRole('button', { name: 'Customer hero.png', exact: true }).count(), 1, 'source remains visible');
  await assertDownload(page, page.locator('#ihDownload'), 'Customer hero-copy.png');
  page.once('dialog', dialog => dialog.accept('Copy renamed.png'));
  await page.locator('#ihRename').click();
  await settled(page);
  assert.equal(await details.locator('h3').innerText(), 'Copy renamed.png', 'toolbar uses the same path-based rename');
  assert.match(await details.innerText(), /\/cdn\/demo\/Copy%20renamed.png/);
  await page.getByRole('button', { name: 'Customer hero.png', exact: true }).click();
  assert.equal(await page.getByRole('checkbox', { name: 'Select Copy renamed.png', exact: true }).isChecked(), false, 'opening another file replaces the selection');
  await page.getByRole('checkbox', { name: 'Select Copy renamed.png', exact: true }).check();
  assert.equal(await page.locator('#ihSelectionCount').innerText(), '2 selected', 'checkboxes still support multiselect');
  assert.equal(await page.locator('#ihRename').isEnabled(), false);
  await page.getByRole('checkbox', { name: 'Select Copy renamed.png', exact: true }).uncheck();
  assert.equal(await page.locator('#ihSelectionCount').innerText(), '1 selected');
  await file('Customer hero.png').locator('.ih-thumbnail').click();
  page.once('dialog', dialog => dialog.accept('Copy renamed.png'));
  await details.getByRole('button', { name: 'Rename', exact: true }).click();
  await settled(page);
  assert.match(await page.locator('#imageHostingStatus').innerText(), /already exists/);
  assert.equal(await file('Customer hero.png').count(), 1, 'a rename conflict keeps the source file');
  assert.match(await details.innerText(), /\/cdn\/demo\/Customer%20hero.png/);
  page.once('dialog', dialog => dialog.accept('Copy renamed.png'));
  await details.getByRole('button', { name: 'Duplicate', exact: true }).click();
  await settled(page);
  assert.match(await page.locator('#imageHostingStatus').innerText(), /already exists/);
  const beforeCancel = calls.filter(call => call.path.endsWith('/library/rename')).length;
  page.once('dialog', dialog => dialog.dismiss());
  await details.getByRole('button', { name: 'Rename', exact: true }).click();
  await settled(page);
  assert.equal(calls.filter(call => call.path.endsWith('/library/rename')).length, beforeCancel);
  for (const mode of ['List', 'Waterfall', 'Grid']) {
    await page.locator('#ih' + mode + 'View').click();
    await page.getByRole('checkbox', { name: 'Select Customer hero.png', exact: true }).uncheck();
    await file('Customer hero.png').locator('.ih-thumbnail').click();
    assert.equal(await page.getByRole('checkbox', { name: 'Select Customer hero.png', exact: true }).isChecked(), true, `${mode} image clicks select the file`);
    if (mode === 'List') {
      await page.getByRole('checkbox', { name: 'Select Customer hero.png', exact: true }).uncheck();
      await file('Customer hero.png').locator('.ih-file-date').click();
      assert.equal(await page.getByRole('checkbox', { name: 'Select Customer hero.png', exact: true }).isChecked(), true, 'clicking the rest of the row selects the file');
    }
  }
  setDownloadFailure(true);
  await details.getByRole('button', { name: 'Download', exact: true }).click();
  await settled(page);
  assert.match(await page.locator('#imageHostingStatus').innerText(), /Download failed \(HTTP 503\)/);
  setDownloadFailure(false);
  await page.locator('#ihSearch').fill('Customer hero');
  assert.equal(await page.locator('#ihItems .ih-item').count(), 1, 'search follows the renamed file');
  await page.locator('#ihTree').getByRole('button', { name: 'My drive', exact: true }).click();
  await settled(page);
  await page.getByRole('button', { name: 'logo.png', exact: true }).click();
  assert.equal(await page.locator('#ihSelection').isVisible(), true);
  assert.equal(await page.getByRole('checkbox', { name: 'Select logo.png', exact: true }).isChecked(), true, 'private files are selected when opened');
  page.once('dialog', dialog => dialog.accept('Private logo.png'));
  await details.getByRole('button', { name: 'Rename', exact: true }).click();
  await settled(page);
  assert.equal(await details.locator('h3').innerText(), 'Private logo.png');
  await assertDownload(page, details.getByRole('button', { name: 'Download', exact: true }), 'Private logo.png');
  page.once('dialog', dialog => dialog.accept('Private logo-copy.png'));
  await page.locator('#ihDuplicate').click();
  await settled(page);
  assert.equal(await details.locator('h3').innerText(), 'Private logo-copy.png');
  assert.ok(calls.some(call => call.path.endsWith('/drive/duplicate') && call.body.path === 'Private logo.png'));
  await assertDownload(page, details.getByRole('button', { name: 'Download', exact: true }), 'Private logo-copy.png');
  await page.reload();
  await ready(page);
  await page.locator('#ihTree').getByRole('button', { name: 'My drive', exact: true }).click();
  await settled(page);
  assert.equal(await page.getByRole('button', { name: 'Private logo-copy.png', exact: true }).count(), 1);
  await page.getByRole('checkbox', { name: 'Select Campaigns', exact: true }).check();
  assert.equal(await page.locator('#ihDuplicate').isEnabled(), false, 'folders cannot be duplicated');
  await page.locator('#ihTree').getByRole('button', { name: 'Backups', exact: true }).click();
  await settled(page);
  await page.locator('.ih-backup-title').click();
  await settled(page);
  await page.locator('#ihItems').getByRole('button', { name: 'demo', exact: true }).click();
  await settled(page);
  await page.locator('#ihItems').getByRole('button', { name: 'logo', exact: true }).click();
  await settled(page);
  await page.locator('#ihItems').getByRole('button', { name: 'logo.png', exact: true }).click();
  assert.equal(await details.getByRole('button', { name: 'Rename', exact: true }).count(), 0);
  assert.equal(await details.getByRole('button', { name: 'Duplicate', exact: true }).count(), 0);
  await page.locator('#ihRestore').click();
  await page.locator('#ihRestoreDialog').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#ihRestoreTitle').innerText(), 'Restore selected images');
  assert.match(await page.locator('#ihRestoreDescription').innerText(), /will not be deleted/);
  assert.equal(await page.locator('#ihRestoreAll').isVisible(), true);
  await page.locator('#ihRestoreAll').uncheck();
  await page.locator('#ihRestoreDiff input').nth(1).uncheck();
  await page.locator('#ihRestoreConfirm').check();
  await page.locator('#ihRestoreApply').click();
  await page.locator('#ihRestoreDialog').waitFor({ state: 'hidden' });
  assert.deepEqual(calls.find(call => call.path.endsWith('/restore')).body, { mode: 'selected', paths: ['demo/logo/logo.png'] });
  assert.deepEqual(errors, []);
  await page.close();
}
async function folderDragChecks(browser, theme) {
  const { page, calls, errors, setMoveConflict } = await fixture(browser, { theme, fileActions: true, legacyDisplayName: 'Display hero.png' });
  const details = page.locator('#ihDetails');
  const file = name => page.locator('#ihItems .ih-item').filter({ has: page.getByRole('button', { name, exact: true }) });
  await ready(page);
  await file('Display hero.png').dragTo(file('logo'));
  await settled(page);
  assert.equal(await details.locator('h3').innerText(), 'Display hero.png');
  assert.match(await details.innerText(), /\/cdn\/demo\/logo\/hero.png/);
  assert.ok(calls.some(call => call.path.endsWith('/library/rename') && call.body.relPath === 'hero.png' &&
    call.body.newRelPath === 'logo/hero.png' && call.body.onConflict === 'error'), 'folder tile move keeps the stored filename, not the display name');
  assert.deepEqual(await page.evaluate(async () => [
    (await fetch('/cdn/demo/hero.png')).status, (await fetch('/cdn/demo/logo/hero.png')).status
  ]), [404, 200], 'moving changes the actual CDN path');
  const replacementCalls = calls.filter(call => call.path.endsWith('/library/replace')).length;
  await file('Display hero.png').dragTo(page.locator('#ihTree').getByRole('button', { name: 'My drive', exact: true }));
  await settled(page);
  assert.equal(calls.filter(call => call.path.endsWith('/drive/move')).length, 0, 'cross-library dragging cannot move public files into private storage');
  assert.equal(calls.filter(call => call.path.endsWith('/library/replace')).length, replacementCalls, 'internal drags never replace image bytes');
  await file('Display hero.png').dragTo(page.locator('#ihBreadcrumb').getByRole('button', { name: 'Published library', exact: true }));
  await settled(page);
  assert.match(await details.innerText(), /\/cdn\/demo\/hero.png/);
  assert.match(await page.locator('#imageHostingStatus').innerText(), /CDN path changed/);
  setMoveConflict(true);
  await file('Display hero.png').dragTo(page.locator('#ihTree').getByRole('button', { name: 'logo', exact: true }));
  await settled(page);
  assert.match(await page.locator('#imageHostingStatus').innerText(), /already exists/);
  assert.equal(await file('Display hero.png').count(), 1, 'failed move leaves the image in its original folder');
  setMoveConflict(false);
  await file('Display hero.png').dragTo(page.locator('#ihTree').getByRole('button', { name: 'logo', exact: true }));
  await settled(page);
  assert.match(await details.innerText(), /\/cdn\/demo\/logo\/hero.png/);
  const count = calls.filter(call => call.path.endsWith('/library/rename')).length;
  await file('Display hero.png').dragTo(page.locator('#ihTree').getByRole('button', { name: 'logo', exact: true }));
  await settled(page);
  assert.equal(calls.filter(call => call.path.endsWith('/library/rename')).length, count, 'dropping into the same folder is a no-op');
  await page.locator('#ihTree').getByRole('button', { name: 'My drive', exact: true }).click();
  await settled(page);
  await file('logo.png').dragTo(file('Campaigns'));
  await settled(page);
  assert.ok(calls.some(call => call.path.endsWith('/drive/move') && call.body.from === 'logo.png' && call.body.to === 'Campaigns/logo.png'));
  assert.equal(await details.locator('h3').innerText(), 'logo.png');
  assert.ok(!(await details.innerText()).includes('CDN URL'));
  assert.equal(await page.locator('#ihTree').getByRole('button', { name: 'Campaigns', exact: true }).count(), 1, 'destination stays available in the private folder tree');
  await file('logo.png').dragTo(page.locator('#ihTree').getByRole('button', { name: 'My drive', exact: true }));
  await settled(page);
  assert.ok(calls.some(call => call.path.endsWith('/drive/move') && call.body.from === 'Campaigns/logo.png' && call.body.to === 'logo.png'));
  assert.deepEqual(errors, []);
  await page.close();
}
async function backupProgressChecks(browser, theme) {
  const clockTime = new Date('2026-11-30T12:00:00Z');
  const initial = {
    name: 'Progress backup', status: 'queued', phase: 'queued', sandboxes: ['demo'], fileCount: 0, bytes: 0,
    progress: { done: 0, total: 0 }, createdAt: new Date(clockTime.getTime() - 480000).toISOString(),
    updatedAt: new Date(clockTime.getTime() - 480000).toISOString()
  };
  const f = await fixture(browser, { theme, width: theme === 'dark' ? 390 : 1280, clockTime, backupState: initial });
  const { page, calls } = f;
  await ready(page);
  await page.locator('#ihTree').getByRole('button', { name: 'Backups', exact: true }).click();
  await settled(page);
  assert.match(await page.locator('.ih-backup-summary').innerText(), /Queued - waiting/);
  assert.match(await page.locator('.ih-backup-row .ih-backup-warning').innerText(), /Still waiting to start/);
  await (theme === 'light' ? page.getByRole('button', { name: 'Check progress', exact: true }) : page.locator('.ih-backup-title')).click();
  await settled(page);
  assert.equal(await page.locator('#ihBackupDialog').isVisible(), true);
  assert.match(await page.locator('#ihBackupResult').innerText(), /Queued - waiting/);
  assert.equal(await page.locator('#ihBackupElapsed').innerText(), '8 min 0 sec');
  assert.equal(await page.locator('#ihBackupRemaining').innerText(), 'Cannot estimate queue wait');
  assert.equal(await page.locator('#ihBackupUpdated').innerText(), 'Not started');
  assert.equal(await page.locator('#ihBackupProgress').isVisible(), false, 'queued work must not imply copying progress');
  assert.equal(calls.filter(call => call.method === 'POST' && call.path.endsWith('/backups')).length, 0, 'inspecting a queued job does not create another backup');

  f.setBackupState({ ...initial, status: 'running', phase: 'inventory', currentSandbox: 'demo',
    scannedSandboxes: 0, startedAt: clockTime.toISOString(), updatedAt: clockTime.toISOString(),
    progress: { done: 0, total: 10 }, totalBytes: 10000 });
  await page.locator('#ihBackupCheck').click();
  await settled(page);
  assert.match(await page.locator('#ihBackupResult').innerText(), /Scanning libraries - 10 files found/);
  assert.equal(await page.locator('#ihBackupWarning').isVisible(), false);
  assert.equal(await page.locator('#ihBackupProgress').isVisible(), false);
  const copying = { ...initial, status: 'running', phase: 'copying', fileCount: 4, bytes: 4000, totalBytes: 10000,
    copyStartedAt: new Date(clockTime.getTime() + 1000).toISOString(),
    updatedAt: new Date(clockTime.getTime() + 6000).toISOString(), progress: { done: 4, total: 10 } };
  f.setBackupState(copying);
  await page.clock.runFor(6000);
  await settled(page);
  assert.match(await page.locator('#ihBackupResult').innerText(), /4 \/ 10 files \(40%\)/, 'automatic polling updates real progress');
  assert.equal(await page.locator('#ihBackupRemaining').innerText(), 'About 8 sec', 'ETA uses measured copy throughput, not queue time');
  assert.equal(await page.locator('#ihBackupProgress').getAttribute('value'), '4');
  assert.equal(await page.locator('#ihBackupProgress').getAttribute('max'), '10');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${theme} progress fits viewport`);
  if (screenshotDir) {
    await fs.mkdir(screenshotDir, { recursive: true });
    await page.screenshot({ path: path.join(screenshotDir, `backup-progress-${theme}.png`) });
  }

  f.setBackupPollFailure(true);
  await page.clock.runFor(2000);
  await settled(page);
  assert.match(await page.locator('#ihBackupWarning').innerText(), /Unable to refresh.*Worker status unavailable.*Retrying automatically/);
  assert.match(await page.locator('#ihBackupRemaining').innerText(), /status refresh failed/);
  f.setBackupPollFailure(false);
  f.setBackupState({ ...copying, phase: 'finalizing', fileCount: 10, bytes: 10000, progress: { done: 10, total: 10 } });
  await page.clock.runFor(5000);
  await settled(page);
  assert.match(await page.locator('#ihBackupResult').innerText(), /Finalizing backup/);
  assert.equal(await page.locator('#ihBackupWarning').isVisible(), false, 'successful automatic retry clears the refresh error');
  assert.equal(await page.locator('#ihBackupRemaining').innerText(), 'Finishing snapshot');
  assert.equal(await page.locator('#ihBackupProgress').isVisible(), false);
  assert.match(await page.locator('#ihBackupMessage').innerText(), /not ready until.*completion/);

  f.setBackupState({ ...copying, updatedAt: new Date(clockTime.getTime() - 180000).toISOString() });
  await page.locator('#ihBackupCheck').click();
  await settled(page);
  assert.match(await page.locator('#ihBackupWarning').innerText(), /No recent worker progress.*slow or interrupted/);
  assert.equal(await page.locator('#ihBackupRemaining').innerText(), 'Unavailable until progress resumes');

  f.setBackupState({ ...copying, leaseUntil: clockTime.getTime() - 1 });
  await page.locator('#ihBackupCheck').click();
  await settled(page);
  assert.match(await page.locator('#ihBackupWarning').innerText(), /worker lease has expired/);
  assert.equal(await page.locator('#ihBackupRemaining').innerText(), 'Unavailable until progress resumes');

  f.setBackupState({ ...copying, phase: undefined, copyStartedAt: undefined, updatedAt: undefined });
  await page.locator('#ihBackupCheck').click();
  await settled(page);
  assert.equal(await page.locator('#ihBackupRemaining').innerText(), 'Not available for this older backup');
  assert.equal(await page.locator('#ihBackupUpdated').innerText(), 'Not reported by this worker');

  f.setBackupState({ ...copying, status: 'failed', phase: 'failed', completedAt: new Date(clockTime.getTime() + 15000).toISOString(), error: 'Copy permission denied' });
  await page.locator('#ihBackupCheck').click();
  await settled(page);
  assert.match(await page.locator('#ihBackupWarning').innerText(), /Copy permission denied/);
  assert.equal(await page.locator('#ihBackupRemaining').innerText(), 'Stopped');
  assert.equal(await page.locator('#ihBackupElapsed').innerText(), '8 min 15 sec');
  const finalPolls = calls.filter(call => call.path.endsWith('/new-snapshot')).length;
  await page.clock.runFor(10000);
  assert.equal(calls.filter(call => call.path.endsWith('/new-snapshot')).length, finalPolls, 'terminal jobs stop polling');
  assert.deepEqual(f.errors, []);
  await page.close();
}

async function folderHierarchyChecks(browser, theme) {
  const { page, errors } = await fixture(browser, { theme, width: theme === 'dark' ? 390 : 1280, folderHierarchy: true });
  await ready(page);
  const tree = page.locator('#ihTree');
  const indent = name => tree.getByRole('button', { name, exact: true })
    .evaluate(button => parseFloat(getComputedStyle(button).paddingInlineStart));
  const rootIndent = await indent('Published library');
  const workspaceIndent = await indent('demo');
  const folderIndent = await indent('logo');
  assert.ok(workspaceIndent > rootIndent, 'workspace is indented under Published library');
  assert.ok(folderIndent > workspaceIndent, 'published folders are indented under their workspace');
  for (const name of ['loyalty', 'mobile']) {
    assert.equal(await indent(name), folderIndent, 'sibling folders use the same indentation');
  }
  assert.ok(await indent('deep') > folderIndent, 'deeper folders are indented under their parent folder');
  assert.equal(await indent('empty'), folderIndent, 'empty nested folders retain their parent in the tree');
  assert.ok(await indent('nested') > await indent('empty'), 'empty nested folders use their actual hierarchy');
  await tree.getByRole('button', { name: 'deep', exact: true }).click();
  await settled(page);
  assert.equal(await tree.getByRole('button', { name: 'deep', exact: true }).getAttribute('aria-current'), 'location');
  assert.match(await page.locator('#ihBreadcrumb').innerText(), /logo\s*\/\s*deep/);
  assert.equal(await page.locator('#ihItems').getByRole('button', { name: 'banner.png', exact: true }).count(), 1);
  await tree.getByRole('button', { name: 'Backups', exact: true }).click();
  await settled(page);
  assert.ok(await indent('logo') > await indent('demo'), 'published hierarchy remains visible while viewing backups');
  if (screenshotDir) {
    await fs.mkdir(screenshotDir, { recursive: true });
    await page.screenshot({ path: path.join(screenshotDir, `folder-hierarchy-${theme}.png`) });
  }
  assert.deepEqual(errors, []);
  await page.close();
}

async function wholeRestoreChecks(browser, theme) {
  const { page, calls, errors, setRestoreFailure } = await fixture(browser, { theme, width: theme === 'dark' ? 390 : 1280 });
  await ready(page);
  await page.locator('#ihTree').getByRole('button', { name: 'Backups', exact: true }).click();
  await settled(page);
  await page.getByRole('button', { name: 'Restore…', exact: true }).click();
  await page.locator('#ihRestoreDialog').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#ihRestoreTitle').innerText(), 'Replace demo from backup');
  assert.match(await page.locator('#ihRestoreDescription').innerText(), /entire active demo.*will be deleted.*recovery backup/);
  assert.match(await page.locator('#ihRestoreCounts').innerText(), /1 delete/);
  assert.match(await page.locator('#ihRestoreConfirmLabel').innerText(), /replacing all of demo.*deletions/);
  assert.equal(await page.locator('#ihRestoreAll').isVisible(), false, 'exact restore cannot be reduced to an accidental partial replacement');
  assert.equal(await page.locator('#ihRestoreApply').isEnabled(), false);
  assert.equal(calls.filter(call => call.path.endsWith('/restore')).length, 0, 'preview does not mutate active files');
  if (screenshotDir) {
    await fs.mkdir(screenshotDir, { recursive: true });
    await page.screenshot({ path: path.join(screenshotDir, `whole-restore-${theme}.png`) });
  }
  await page.locator('#ihRestoreConfirm').check();
  setRestoreFailure(true);
  await page.locator('#ihRestoreApply').click();
  await page.waitForFunction(() => document.getElementById('imageHostingStatus').textContent.includes('Review a new restore preview'));
  assert.equal(await page.locator('#ihRestoreConfirm').isChecked(), false, 'failed replacement clears destructive confirmation');
  await page.locator('#ihRestoreClose').click();
  setRestoreFailure(false);
  await page.getByRole('button', { name: 'Restore…', exact: true }).click();
  await page.locator('#ihRestoreDialog').waitFor({ state: 'visible' });
  await page.locator('#ihRestoreConfirm').check();
  await page.locator('#ihRestoreApply').click();
  await page.locator('#ihRestoreDialog').waitFor({ state: 'hidden' });
  assert.deepEqual(calls.filter(call => call.path.endsWith('/restore')).at(-1).body, {
    mode: 'replace', confirmedWorkspace: 'demo', previewToken: 'a'.repeat(64),
  });
  assert.match(await page.locator('#imageHostingStatus').innerText(), /Replaced demo.*1 deleted/);
  assert.deepEqual(errors, []);
  await page.close();
}

async function backupFolderChecks(browser, theme, emptyBackup = false) {
  const { page, calls, errors } = await fixture(browser, {
    theme, width: theme === 'dark' ? 390 : 1280, backupHierarchy: true, emptyBackup,
  });
  const items = page.locator('#ihItems');
  const tree = page.locator('#ihTree');
  async function openFolder(name) {
    await items.getByRole('button', { name, exact: true }).click();
    await settled(page);
  }
  await ready(page);
  await tree.getByRole('button', { name: 'Backups', exact: true }).click();
  await settled(page);
  await page.locator('.ih-backup-title').click();
  await settled(page);
  assert.deepEqual(await items.locator('.ih-file-open').allTextContents(), ['demo'], 'snapshot opens at its saved workspace root, not a flat image list');
  assert.equal(await items.getByRole('checkbox', { name: 'Select demo', exact: true }).isEnabled(), false, 'saved folders cannot initiate a selected-image restore');
  assert.equal(await page.locator('#ihUpload').isEnabled(), false);
  assert.equal(await page.locator('#ihNewFolder').isEnabled(), false);
  await openFolder('demo');
  if (emptyBackup) {
    assert.match(await items.innerText(), /saved folder is empty/);
    assert.equal(await tree.locator('[title="demo"]').getAttribute('aria-current'), 'location');
  } else {
    assert.deepEqual(await items.locator('.ih-file-open').allTextContents(), ['empty', 'logo', 'loyalty', 'mobile', 'hero.png']);
    assert.ok(calls.some(call => call.path.endsWith('/files') && call.query.get('cursor') === 'backup-page-two'));
    const indent = path => tree.locator(`[title="${path}"]`).evaluate(button => parseFloat(getComputedStyle(button).paddingInlineStart));
    assert.ok(await indent('demo/logo') > await indent('demo'), 'backup folders are indented under the saved workspace');
    assert.ok(await indent('demo/loyalty/cards') > await indent('demo/loyalty'), 'nested backup folders retain their depth');
    for (const mode of ['Grid', 'List', 'Waterfall']) {
      await page.locator('#ih' + mode + 'View').click();
      assert.equal(await items.getByRole('button', { name: 'mobile', exact: true }).count(), 1);
      assert.equal(await items.getByRole('img', { name: 'Folder' }).count(), 4);
    }
    if (screenshotDir) {
      await fs.mkdir(screenshotDir, { recursive: true });
      await page.screenshot({ path: path.join(screenshotDir, `backup-folders-${theme}.png`) });
    }
    await openFolder('loyalty');
    await openFolder('cards');
    assert.match(await page.locator('#ihBreadcrumb').innerText(), /demo\s*\/\s*loyalty\s*\/\s*cards/);
    assert.deepEqual(await items.locator('.ih-file-open').allTextContents(), ['member.png']);
    await items.getByRole('button', { name: 'member.png', exact: true }).click();
    assert.match(await page.locator('#ihDetails').innerText(), /demo\/loyalty\/cards\/member.png/);
    assert.equal(await page.getByRole('checkbox', { name: 'Select demo/loyalty/cards/member.png', exact: true }).isChecked(), true);
    assert.equal(await page.locator('#ihDetails').getByRole('button', { name: 'Rename', exact: true }).count(), 0);
    await page.locator('#ihDetails').getByRole('button', { name: 'Restore this file…', exact: true }).click();
    await page.locator('#ihRestoreDialog').waitFor({ state: 'visible' });
    assert.deepEqual(calls.filter(call => call.path.endsWith('/restore/preview')).at(-1).body,
      { mode: 'selected', paths: ['demo/loyalty/cards/member.png'] }, 'folder navigation preserves full selected-restore paths');
    await page.locator('#ihRestoreClose').click();
    await tree.locator('[title="demo/empty/nested"]').click();
    await settled(page);
    assert.match(await items.innerText(), /saved folder is empty/);
    assert.equal(await page.locator('#ihSelection').isVisible(), false, 'navigation clears the previous file selection');
    assert.match(await page.locator('#ihBreadcrumb').innerText(), /demo\s*\/\s*empty\s*\/\s*nested/);
    await page.locator('#ihBreadcrumb').getByRole('button', { name: 'demo', exact: true }).click();
    await settled(page);
    assert.equal(await items.getByRole('button', { name: 'hero.png', exact: true }).count(), 1);
    await tree.locator('[title="demo/logo"]').click();
    await settled(page);
    assert.deepEqual(await items.locator('.ih-file-open').allTextContents(), ['logo.png'], 'backup tree navigation does not jump into the live library');
    await page.locator('#ihBreadcrumb button').nth(1).click();
    await settled(page);
    assert.deepEqual(await items.locator('.ih-file-open').allTextContents(), ['demo'], 'backup breadcrumb returns to the snapshot root');
  }
  assert.equal(calls.filter(call => call.method !== 'GET' && !call.path.endsWith('/restore/preview')).length, 0, 'browsing a full snapshot never changes active data or creates another backup');
  assert.deepEqual(errors, []);
  await page.close();
}

async function main() {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_EXECUTABLE_PATH ? { executablePath: process.env.CHROME_EXECUTABLE_PATH } : {}) });
  try {
    for (const theme of ['light', 'dark']) {
      await fileActionChecks(browser, theme);
      await backupProgressChecks(browser, theme);
      await folderDragChecks(browser, theme);
      await folderHierarchyChecks(browser, theme);
      await wholeRestoreChecks(browser, theme);
      await backupFolderChecks(browser, theme);
      await backupFolderChecks(browser, theme, true);
    }
    const { page, calls, errors, setFailure, setFolderEntries, setUploadConflict } = await fixture(browser);
    await ready(page);
    assert.ok(calls.some(call => call.query.get('cursor') === 'page-two'), 'published library fetches every page');
    assert.equal(await page.locator('#ihItems .ih-item').count(), 2, 'root contains one folder and one file');
    assert.equal(await page.locator('#ihItems .ih-item.is-new', { hasText: 'hero.png' }).count(), 1);
    const folder = page.locator('#ihItems .ih-item', { has: page.getByRole('button', { name: 'logo', exact: true }) });
    assert.equal(await folder.getByRole('img', { name: 'Folder' }).locator('svg').count(), 1, 'folder displays an accessible icon');
    assert.equal((await folder.locator('.ih-file-placeholder').innerText()).trim(), '', 'folder preview uses an icon rather than text');
    await page.locator('#ihItems').getByRole('button', { name: 'logo', exact: true }).click();
    await settled(page);
    await page.getByRole('button', { name: 'logo.png', exact: true }).click();
    assert.equal(await page.locator('#ihItems .ih-item.is-updated', { hasText: 'logo.png' }).count(), 1);
    assert.equal(await page.locator('#ihItems .ih-item.is-new', { hasText: 'old.png' }).count(), 0, 'old highlights expire');
    await page.locator('#ihListView').click();
    assert.equal(await page.locator('#ihListHeader').innerText().then(text => text.includes('Updated date/time')), true);
    assert.equal(await page.locator('#ihItems .ih-item', { hasText: 'logo.png' }).locator('.ih-file-date').isVisible(), true);
    assert.ok((await page.locator('#ihDetails').innerText()).includes('/cdn/demo/logo/logo.png'));
    for (const name of ['Grid view', 'Waterfall view', 'List view']) {
      const button = page.getByRole('group', { name: 'File view' }).getByRole('button', { name, exact: true });
      assert.equal(await button.count(), 1, `${name} has an accessible label`);
      assert.equal(await button.locator('svg[aria-hidden="true"]').count(), 1, `${name} has an icon`);
      assert.equal((await button.innerText()).trim(), '', `${name} is icon-only`);
    }
    await page.locator('#ihWaterfallView').click();
    assert.equal(await page.locator('.ih-items--waterfall').count(), 1, 'waterfall view applies masonry layout');
    assert.equal(await page.locator('#ihWaterfallView').getAttribute('aria-pressed'), 'true');
    await page.locator('#ihGridView').click();
    assert.equal(await page.locator('.ih-items--waterfall, .ih-items--list').count(), 0, 'grid view restores square tiles');
    await page.locator('#ihItems .ih-item', { hasText: 'logo.png' }).evaluate(row => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'new-art.png', { type: 'image/png' }));
      row.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true }));
      row.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => !document.querySelector('#ihItems .ih-item.is-busy'));
    await settled(page);
    const replaceCall = calls.find(call => call.path.endsWith('/library/replace'));
    assert.ok(replaceCall && replaceCall.body.relPath === 'logo/logo.png', 'dropping an image on a published file replaces it at the same path');
    assert.equal(await page.locator('#ihItems .ih-item.is-updated', { hasText: 'logo.png' }).count(), 1);
    await page.getByRole('checkbox', { name: 'Select logo/logo.png', exact: true }).check();
    assert.equal(await page.locator('#ihRename').isEnabled(), true, 'replacement keeps the explorer relative path');
    await page.reload();
    await ready(page);
    await page.locator('#ihItems').getByRole('button', { name: 'logo', exact: true }).click();
    await settled(page);
    assert.equal(await page.locator('#ihItems .ih-item.is-updated', { hasText: 'logo.png' }).count(), 1, 'shared markers survive reload');
    await page.locator('#ihPublishedTools summary').click();
    await page.locator('#imageHostingDropZone').evaluate(zone => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array([255, 216, 255])], 'hero.jpg', { type: 'image/jpeg' }));
      zone.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => document.getElementById('imageHostingStatus').textContent.includes('Added 1 file'));
    const dropCall = calls.find(call => call.path.endsWith('/library/upload') && call.body.files[0].name === 'hero.jpg');
    assert.ok(dropCall && !dropCall.body.keepFilename && dropCall.body.convertToPng, 'drop-zone upload requests auto-naming and PNG conversion');
    await page.locator('#ihUploadInput').setInputFiles({ name: 'upload.png', mimeType: 'image/png', buffer: image });
    await settled(page);
    assert.ok(calls.some(call => call.path.endsWith('/library/rename') && call.body.newRelPath === 'logo/upload.png'), 'published folder upload uses upload then rename');
    await page.locator('#ihTree').getByRole('button', { name: 'My drive', exact: true }).click();
    await settled(page);
    await page.getByRole('button', { name: 'logo.png', exact: true }).click();
    assert.ok(!(await page.locator('#ihDetails').innerText()).includes('CDN URL'), 'drive preview has no CDN action');
    await page.getByRole('checkbox', { name: 'Select logo.png', exact: true }).check();
    assert.equal(await page.locator('#ihCopy').isVisible(), false);
    assert.equal(await page.locator('#ihRename').isEnabled(), true);
    await page.locator('#ihListView').click();
    assert.equal(await page.locator('.ih-items--list').count(), 1);
    page.once('dialog', dialog => dialog.accept('Renamed.png'));
    await page.locator('#ihRename').click();
    await settled(page);
    assert.ok(calls.some(call => call.path.endsWith('/drive/rename') && call.body.newName === 'Renamed.png'));
    await page.locator('#ihUploadInput').setInputFiles({ name: 'upload.png', mimeType: 'image/png', buffer: image });
    await settled(page);
    assert.ok(calls.some(call => call.path.endsWith('/drive/upload') && call.body.path === '' && call.body.keepFilename && !call.body.convertToPng), 'private uploads retain original bytes and names');
    const uploadsBeforeLimits = calls.filter(call => call.path.endsWith('/drive/upload')).length;
    await page.locator('#ihUploadInput').setInputFiles(Array.from({ length: 21 }, (_, index) => ({
      name: index + '.png', mimeType: 'image/png', buffer: image
    })));
    await settled(page);
    assert.match(await page.locator('#imageHostingStatus').innerText(), /at most 20/);
    await page.locator('#ihUploadInput').setInputFiles({ name: 'too-large.png', mimeType: 'image/png', buffer: Buffer.alloc(8 * 1024 * 1024 + 1) });
    await settled(page);
    assert.match(await page.locator('#imageHostingStatus').innerText(), /at most 8 MiB/);
    assert.equal(calls.filter(call => call.path.endsWith('/drive/upload')).length, uploadsBeforeLimits, 'invalid batches make no upload request');
    await page.locator('#ihUploadInput').setInputFiles(Array.from({ length: 20 }, (_, index) => ({
      name: index + '.png', mimeType: 'image/png', buffer: image
    })));
    await settled(page);
    assert.equal(calls.filter(call => call.path.endsWith('/drive/upload')).length, uploadsBeforeLimits + 20, '20-file batches are accepted');
    await page.locator('#ihUploadInput').setInputFiles({ name: 'boundary.png', mimeType: 'image/png', buffer: Buffer.alloc(8 * 1024 * 1024) });
    await settled(page);
    assert.equal(calls.filter(call => call.path.endsWith('/drive/upload')).length, uploadsBeforeLimits + 21, 'exactly 8 MiB is accepted');
    setUploadConflict(true);
    await page.locator('#ihUploadInput').setInputFiles({ name: 'upload.png', mimeType: 'image/png', buffer: image });
    await settled(page);
    assert.match(await page.locator('#imageHostingStatus').innerText(), /upload.png: name conflict.*HTTP 409/);
    setUploadConflict(false);
    setFolderEntries(200);
    await page.getByRole('checkbox', { name: 'Select Campaigns', exact: true }).check();
    await page.locator('#ihDelete').click();
    await settled(page);
    assert.match(await page.locator('#imageHostingStatus').innerText(), /limited to 200 entries/);
    assert.ok(!calls.some(call => call.path.endsWith('/drive') && call.method === 'DELETE'), 'oversized folder operation makes no mutation');
    setFolderEntries(199);
    page.once('dialog', dialog => dialog.accept('Archive'));
    await page.locator('#ihMove').click();
    await settled(page);
    assert.ok(calls.some(call => call.path.endsWith('/drive/move') && call.body.from === 'Campaigns'), 'folder plus 199 descendants fits the 200-entry boundary');
    setFolderEntries(0);
    await page.getByRole('checkbox', { name: 'Select logo.png', exact: true }).check();
    page.once('dialog', dialog => dialog.accept('Campaigns'));
    await page.locator('#ihMove').click();
    await settled(page);
    assert.ok(calls.some(call => call.path.endsWith('/drive/move') && call.body.from === 'logo.png' && call.body.to === 'Campaigns/logo.png'));
    await page.getByRole('checkbox', { name: 'Select logo.png', exact: true }).check();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#ihDelete').click();
    await settled(page);
    assert.deepEqual(calls.find(call => call.path.endsWith('/drive') && call.method === 'DELETE').body.paths, ['logo.png']);
    page.once('dialog', dialog => dialog.accept('New folder'));
    await page.locator('#ihNewFolder').click();
    await settled(page);
    assert.ok(calls.some(call => call.path.endsWith('/drive/folder') && call.body.path === 'New folder'));
    await page.locator('#ihBackupNow').click();
    await page.locator('#ihBackupDialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#ihBackupSandboxes input:checked').count(), 1, 'only the owned sandbox is available');
    assert.equal(await page.locator('#ihBackupSandboxes input:checked').inputValue(), 'demo');
    assert.match(await page.locator('#ihBackupName').inputValue(), /^demo-backup-\d{4}-\d{2}-\d{2}$/, 'backup name defaults to sandbox and date');
    await page.locator('#ihBackupName').fill('customer-images-flydubai');
    await page.locator('#ihBackupStart').click();
    await page.waitForFunction(() => document.getElementById('imageHostingStatus').textContent.startsWith('Backup complete'));
    assert.equal(calls.find(call => call.path.endsWith('/backups') && call.method === 'POST').body.name, 'customer-images-flydubai', 'custom backup name is sent');
    assert.ok(calls.filter(call => call.path.endsWith('/new-snapshot')).length >= 2, 'backup document is polled');
    await page.locator('#ihBackupClose').click();
    await page.getByRole('button', { name: 'Restore…', exact: true }).click();
    await page.locator('#ihRestoreDialog').waitFor({ state: 'visible' });
    assert.match(await page.locator('#ihRestoreCounts').innerText(), /1 add · 1 overwrite · 1 delete · 1 unchanged/);
    assert.equal(await page.locator('#ihRestoreApply').isEnabled(), false, 'restore is gated by confirmation');
    await page.locator('#ihRestoreConfirm').check();
    await page.locator('#ihRestoreApply').click();
    await page.locator('#ihRestoreDialog').waitFor({ state: 'hidden' });
    assert.deepEqual(calls.find(call => call.path.endsWith('/restore')).body,
      { mode: 'replace', confirmedWorkspace: 'demo', previewToken: 'a'.repeat(64) });
    await settled(page);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download ZIP', exact: true }).click();
    await downloadPromise;
    await settled(page);
    page.once('dialog', dialog => dialog.dismiss());
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await settled(page);
    assert.ok(!calls.some(call => call.path.endsWith('/snapshot') && call.method === 'DELETE'), 'cancelled deletion makes no request');
    await page.locator('#ihTabScrapes').click();
    await page.getByRole('button', { name: 'Classify images', exact: true }).waitFor();
    await settled(page);
    await page.getByRole('button', { name: 'Classify images', exact: true }).click();
    await settled(page);
    assert.ok(calls.some(call => call.path.endsWith('/scrapes/classify')), 'classification uses authenticated API');
    await page.locator('#ihTabFiles').click();
    await page.locator('#ihTree').getByRole('button', { name: 'My drive', exact: true }).click();
    await settled(page);
    setFailure(true);
    await page.locator('#ihTree').getByRole('button', { name: 'My drive', exact: true }).click();
    await settled(page);
    assert.match(await page.locator('#imageHostingStatus').innerText(), /Storage unavailable/);
    setFailure(false);
    await page.evaluate(() => { window.__fixtureUid = 'owner-two'; window.__fixtureAuthChange({ uid: 'owner-two', isAnonymous: false }); });
    await ready(page);
    assert.ok(!(await page.locator('#ihTree').innerText()).includes('New folder'), 'account changes clear the previous private folder tree');
    assert.ok(!(await page.locator('#ihDetails').innerText()).includes('logo.png'), 'account changes clear previous private preview');
    await page.evaluate(() => { window.__fixtureSignedOut = true; window.__fixtureAuthChange(null); });
    await page.locator('#imageHostingSignIn').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#ihTree').innerText(), '', 'sign-out clears private folder metadata');
    assert.equal(await page.locator('#ihDetails').innerText(), '', 'sign-out clears private preview details');
    assert.deepEqual(errors, []);
    await page.close();

    const expiring = await fixture(browser, { nearExpiry: true });
    await ready(expiring.page);
    assert.equal(await expiring.page.locator('#ihItems .ih-item.is-new', { hasText: 'hero.png' }).count(), 1);
    await expiring.page.clock.fastForward(21000);
    assert.equal(await expiring.page.locator('#ihItems .ih-item.is-new', { hasText: 'hero.png' }).count(), 0, 'highlight expires while the page remains open');
    await expiring.page.close();

    const noWorkspace = await fixture(browser, { noWorkspace: true });
    await ready(noWorkspace.page);
    assert.match(await noWorkspace.page.locator('#ihItems').innerText(), /owned lab workspace/i);
    assert.ok(!(await noWorkspace.page.locator('#ihTree').innerText()).includes('retail'));
    assert.ok(!noWorkspace.calls.some(call => call.path.endsWith('/library')));
    await noWorkspace.page.locator('#ihTree').getByRole('button', { name: 'My drive', exact: true }).click();
    await settled(noWorkspace.page);
    assert.ok(noWorkspace.calls.some(call => call.path.endsWith('/drive')));
    await noWorkspace.page.locator('#ihBackupNow').click();
    await noWorkspace.page.locator('#ihBackupDialog').waitFor({ state: 'visible' });
    assert.equal(await noWorkspace.page.locator('#ihBackupStart').isEnabled(), false);
    await noWorkspace.page.close();

    for (const options of [{ signedOut: true }, { anonymous: true }]) {
      const f = await fixture(browser, options);
      await f.page.locator('#imageHostingSignIn').waitFor({ state: 'visible' });
      assert.equal(f.calls.length, 0, 'anonymous and signed-out users never call private APIs');
      assert.deepEqual(f.errors, []);
      await f.page.close();
    }
    for (const theme of ['light', 'dark']) {
      for (const width of [1600, 1280, 900, 390]) {
        const f = await fixture(browser, { theme, width });
        await ready(f.page);
        await f.page.locator('#ihListView').click();
        assert.equal(await f.page.locator('#ihItems .ih-item', { hasText: 'hero.png' }).locator('.ih-file-date').isVisible(), true);
        assert.equal(await f.page.locator('#ihItems .ih-item.is-new', { hasText: 'hero.png' }).count(), 1);
        if (width === 1280) {
          await f.page.locator('#ihBackupNow').click();
          await f.page.locator('#ihBackupDialog').waitFor({ state: 'visible' });
          const contrast = await f.page.locator('#ihBackupStart').evaluate(button => {
            const style = getComputedStyle(button);
            function luminance(color) {
              const rgb = color.match(/\d+/g).slice(0, 3).map(Number).map(value => {
                value /= 255;
                return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
            }
            const colors = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => b - a);
            return (colors[0] + 0.05) / (colors[1] + 0.05);
          });
          assert.ok(contrast >= 4.5, `${theme} create backup button has readable text (contrast ${contrast})`);
          await f.page.locator('#ihBackupClose').click();
        }
        await f.page.locator('#ihListView').click();
        await f.page.getByRole('button', { name: 'hero.png', exact: true }).click();
        const overflow = await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        assert.equal(overflow, false, `${theme}/${width} fits viewport`);
        assert.ok(await f.page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')].at(-1).href.includes('aep-theme.css')));
        if (screenshotDir && width !== 390) {
          await fs.mkdir(screenshotDir, { recursive: true });
          await f.page.screenshot({ path: path.join(screenshotDir, `image-hosting-${theme}-${width}.png`), fullPage: true });
        }
        assert.deepEqual(f.errors, []);
        await f.page.close();
      }
    }
    console.log('Image hosting explorer browser checks passed');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
