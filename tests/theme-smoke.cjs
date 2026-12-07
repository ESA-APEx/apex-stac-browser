#!/usr/bin/env node
// Run against two built upstream checkouts with the corresponding overlays applied.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');

const [apex, project] = process.argv.slice(2).map(p => path.resolve(p));
if (!apex || !project) {
  throw new Error('Usage: node tests/theme-smoke.cjs <built-apex-checkout> <built-project-checkout>');
}
const { chromium } = createRequire(path.join(apex, 'package.json'))('playwright');
const catalogUrl = 'https://openeo.dataspace.copernicus.eu/openeo/1.2';
const itemUrl = `${catalogUrl}/item.json`;
const catalog = {
  stac_version: '1.0.0', type: 'Catalog', id: 'test-catalog',
  title: 'Test catalogue', description: 'Test catalogue',
  conformsTo: ['https://api.stacspec.org/v1.0.0/item-search', 'https://api.stacspec.org/v1.0.0/item-search#sort'],
  links: [
    { rel: 'self', href: catalogUrl, type: 'application/json' },
    { rel: 'search', href: `${catalogUrl}/search`, type: 'application/geo+json' },
    { rel: 'related', href: 'https://example.com/documentation', title: 'Test resource', type: 'text/html' },
    { rel: 'item', href: itemUrl, type: 'application/geo+json' }
  ]
};
const item = {
  stac_version: '1.0.0', type: 'Feature', id: 'test-item',
  stac_extensions: ['https://stac-extensions.github.io/raster/v1.1.0/schema.json'],
  geometry: null, properties: { datetime: '2025-01-01T00:00:00Z' },
  links: [
    { rel: 'self', href: itemUrl, type: 'application/geo+json' },
    { rel: 'parent', href: catalogUrl, type: 'application/json' },
    { rel: 'root', href: catalogUrl, type: 'application/json' }
  ],
  assets: {
    data: {
      href: 'https://example.com/data.json', title: 'Test asset', type: 'application/json', roles: ['data'],
      'raster:bands': [
        {
          name: 'band-b', data_type: 'uint8', nodata: 255, offset: 0, scale: 1, sampling: 'area',
          histogram: { max: 254, min: 0, count: 11, buckets: [35858, 0, 0, 0, 0, 0, 0, 0, 0, 159232] },
          statistics: { mean: 207.9, stddev: 97.1, maximum: 254, minimum: 0, valid_percent: 34.8 }
        },
        { name: 'band-a', data_type: 'uint16', nodata: 0, offset: 0, scale: 1, sampling: 'area' }
      ]
    }
  }
};

function contrast(foreground, background) {
  const luminance = color => {
    const srgb = color.startsWith('color(srgb ');
    const values = srgb ? color.slice('color(srgb '.length).match(/[\d.]+/g) : color.match(/[\d.]+/g);
    const components = values.slice(0, 3).map(Number).map(value => {
      if (!srgb) value /= 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * components[0] + 0.7152 * components[1] + 0.0722 * components[2];
  };
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function serve(checkout, config) {
  const dist = path.join(checkout, 'dist');
  const prefix = config.pathPrefix || '/';
  const mime = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.otf': 'font/otf'
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith(prefix)) {
      res.writeHead(404).end();
      return;
    }
    const pathname = url.pathname.slice(prefix.length);
    if (pathname === 'runtime-config.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(`window.STAC_BROWSER_CONFIG = ${JSON.stringify(config)};`);
      return;
    }
    if (pathname === 'apex-config.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end('window.APEX_CONFIG = { portalUrl: "https://portal.example/" };');
      return;
    }
    const relative = decodeURIComponent(pathname);
    let file = path.resolve(dist, relative);
    if (!file.startsWith(`${dist}${path.sep}`) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(dist, 'index.html');
    }
    res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
    let data = fs.readFileSync(file);
    if (path.extname(file) === '.html') {
      // The upstream Dockerfile enables these tags before building.
      data = data.toString().replace('<!--RC', '').replace('RC-->', '')
        .replace(/<base href="[^"]*" id="stac-browser-base">/, `<base href="${prefix}" id="stac-browser-base">`);
    }
    res.end(data);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function checkTheme(browser, theme, checkout, config = {}) {
  const server = await serve(checkout, {
    catalogTitle: `Runtime ${theme}`, authConfig: null, ...config
  });
  const context = await browser.newContext({ colorScheme: 'dark' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://openeo.dataspace.copernicus.eu/**', route =>
    route.fulfill({ json: route.request().url().startsWith(itemUrl) ? item : catalog,
      headers: { 'Access-Control-Allow-Origin': '*' } }));
  await page.route('https://stacindex.org/**', route => route.fulfill({ json: [] }));
  await page.route('https://portal.example/**', route => route.fulfill({
    contentType: 'text/html',
    // Mirrors the portal (Drupal "horizon") markup: Bootstrap 5 dropdowns whose
    // script and hover CSS are not available inside STAC Browser.
    body: '<nav class="navbar"><ul class="navbar-nav">' +
      '<li class="nav-item"><a class="nav-link" href="/about">Portal link</a></li>' +
      '<li class="nav-item dropdown"><a class="nav-link dropdown-toggle" href="/topics" id="dropdownMenuButton" ' +
      'role="button" data-bs-toggle="dropdown" aria-expanded="false">Topics</a>' +
      '<ul class="dropdown-menu" aria-labelledby="dropdownMenuButton">' +
      '<li class="dropdown-item"><a href="/topics/sub">Portal sublink</a></li></ul></li>' +
      '<li class="nav-item"><a class="nav-link" href="/contact">Contact</a></li></ul></nav>'
  }));
  await page.route('https://raw.githubusercontent.com/**', route => route.fulfill({
    contentType: 'text/css',
    body: ':root { --apex-background-color: #f3f7f8; --apex-foreground-color: #003247; ' +
      '--apex-primary-background-color: #003247; --apex-primary-foreground-color: #fff; }'
  }));
  try {
    const base = `http://127.0.0.1:${server.address().port}${config.pathPrefix || '/'}`;
    await page.goto(base);
    await page.locator('#stac-browser').waitFor();
    await page.getByText(`Runtime ${theme}`, { exact: true }).first().waitFor();
    assert.equal(await page.locator('body').getAttribute('data-bs-theme'), 'light');
    if (theme === 'apex') {
      await page.locator('.c-header__top').waitFor();
      await page.locator('.c-footer').waitFor();
      await page.getByText('Copernicus Data Space Ecosystem (openEO)', { exact: true }).click();
      await page.waitForURL(/\/external\//);
      await page.getByText('Test catalogue', { exact: true }).first().waitFor();
      const resource = page.locator('#stac-browser main .stac-link .title', { hasText: 'Test resource' });
      await resource.waitFor();
      assert.equal(await resource.evaluate(el => getComputedStyle(el).fontSize), '16px');
      await page.getByRole('button', { name: 'Browse', exact: true }).click();
      const sidebar = page.locator('#sidebar');
      await sidebar.waitFor({ state: 'visible' });
      const sidebarColors = await sidebar.evaluate(el => ({
        title: getComputedStyle(el.querySelector('.offcanvas-title')).color,
        background: getComputedStyle(el).backgroundColor,
        button: getComputedStyle(el.querySelector('.tree .btn-light')).backgroundColor
      }));
      assert.equal(sidebarColors.title, 'rgb(0, 50, 71)');
      assert.ok(contrast(sidebarColors.title, sidebarColors.background) >= 4.5);
      assert.equal(sidebarColors.button, 'rgba(0, 0, 0, 0)');
      await sidebar.getByRole('button', { name: 'Close' }).click();
      await page.goto(`${base}search/external/openeo.dataspace.copernicus.eu/openeo/1.2`);
      const activeTab = page.locator('#stac-browser .nav-tabs .nav-link.active');
      await activeTab.waitFor();
      assert.equal(await page.locator('#stac-browser .search form.filter > .card').first()
        .evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(6, 68, 85)');
      const tabColors = await activeTab.evaluate(el => ({
        color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor
      }));
      assert.ok(contrast(tabColors.color, tabColors.background) >= 4.5);
      const input = page.locator('#stac-browser main .form-control').first();
      const inputColors = await input.evaluate(el => ({
        color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor
      }));
      assert.equal(inputColors.background, 'rgb(255, 255, 255)');
      assert.ok(contrast(inputColors.color, inputColors.background) >= 4.5);
      const submit = page.getByRole('button', { name: 'Submit', exact: true }).first();
      const submitStyle = await submit.evaluate(el => ({
        color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor,
        radius: getComputedStyle(el).borderTopLeftRadius
      }));
      assert.ok(contrast(submitStyle.color, submitStyle.background) >= 4.5);
      assert.equal(submitStyle.radius, '1600px');
      const dropdown = page.locator('#stac-browser .multiselect').last();
      assert.equal(await dropdown.locator('.multiselect__tags').evaluate(el => getComputedStyle(el).backgroundColor),
        'rgb(255, 255, 255)');
      await dropdown.click();
      const highlighted = dropdown.locator('.multiselect__option--highlight').first();
      await highlighted.waitFor();
      assert.equal(await highlighted.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(0, 111, 96)');
      assert.equal(await dropdown.locator('.multiselect__content-wrapper').evaluate(el => getComputedStyle(el).backgroundColor),
        'rgb(255, 255, 255)');
      await dropdown.click();
      const dateInput = page.locator('#stac-browser .dp__input').first();
      assert.equal(await dateInput.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
      await dateInput.click();
      const calendar = page.locator('#stac-browser .dp__menu').first();
      await calendar.waitFor({ state: 'visible' });
      assert.equal(await calendar.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
      await page.locator('#popover-share-btn').click();
      const popover = page.locator('#popover-share');
      await popover.waitFor({ state: 'visible' });
      const popupColors = await popover.evaluate(el => ({
        background: getComputedStyle(el).backgroundColor,
        header: getComputedStyle(el.querySelector('.popover-header')).color,
        headerBackground: getComputedStyle(el.querySelector('.popover-header')).backgroundColor,
        body: getComputedStyle(el.querySelector('.popover-body')).color
      }));
      assert.equal(popupColors.background, 'rgb(255, 255, 255)');
      assert.ok(contrast(popupColors.body, popupColors.background) >= 4.5);
      assert.ok(contrast(popupColors.header, popupColors.headerBackground) >= 4.5);
      assert.equal(await popover.locator('.form-control').first().evaluate(el => getComputedStyle(el).backgroundColor),
        'rgb(255, 255, 255)');
      await page.goto(`${base}external/openeo.dataspace.copernicus.eu/openeo/1.2/item.json`);
      const asset = page.locator('.accordion-button', { hasText: 'Test asset' });
      await asset.waitFor();
      const assetStyle = await asset.evaluate(el => ({
        color: getComputedStyle(el).color,
        titleSize: getComputedStyle(el.querySelector('.title')).fontSize
      }));
      assert.equal(assetStyle.color, 'rgb(255, 255, 255)');
      assert.equal(assetStyle.titleSize, '16px');
      const buttonColors = await page.locator('#stac-browser .asset .btn-primary').first().evaluate(el => ({
        color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor,
        radius: getComputedStyle(el).borderTopLeftRadius
      }));
      assert.ok(contrast(buttonColors.color, buttonColors.background) >= 4.5);
      assert.equal(buttonColors.radius, '6px');
      const table = page.locator('#stac-browser .asset .metadata-table').first();
      await table.getByText('band-b', { exact: true }).waitFor();
      const cellStyles = await table.locator('tbody tr').evaluateAll(rows => rows.map(row => {
        const style = getComputedStyle(row.querySelector('td'));
        const shadowColor = style.boxShadow.match(/rgba?\([^)]+\)/)?.[0];
        return { color: style.color, background: style.backgroundColor, shadowColor };
      }));
      assert.equal(cellStyles.length, 2);
      for (const style of cellStyles) {
        assert.ok(contrast(style.color, style.background) >= 4.5);
        if (style.shadowColor && !style.shadowColor.endsWith(', 0)')) {
          assert.ok(contrast(style.color, style.shadowColor) >= 4.5);
        }
      }
      const sortHeader = table.locator('th[aria-sort]').first();
      assert.match(await sortHeader.evaluate(el => getComputedStyle(el).backgroundImage), /%23003247/i);
      await sortHeader.click();
      assert.equal(await sortHeader.getAttribute('aria-sort'), 'ascending');
      assert.equal(await table.locator('tbody tr').first().locator('td').first().innerText(), 'band-a');
      assert.match(await sortHeader.evaluate(el => getComputedStyle(el).backgroundImage), /%23003247/i);
      await sortHeader.click();
      assert.equal(await sortHeader.getAttribute('aria-sort'), 'descending');
      assert.equal(await table.locator('tbody tr').first().locator('td').first().innerText(), 'band-b');
      assert.match(await sortHeader.evaluate(el => getComputedStyle(el).backgroundImage), /%23003247/i);
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(await table.evaluate(el => el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight));
      await table.evaluate(el => { el.scrollLeft = el.scrollWidth; el.scrollTop = el.scrollHeight; });
      assert.ok(await table.evaluate(el => el.scrollLeft > 0 && el.scrollTop > 0));
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.getByRole('button', { name: /Language: English/ }).click();
      const menu = page.locator('#stac-browser .dropdown-menu.show').first();
      await menu.waitFor();
      assert.equal(await menu.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
      await page.goto(`${base}favorites`);
      await page.getByText(/favorites are stored only locally/i).waitFor();
      assert.equal(new URL(page.url()).pathname, `${config.pathPrefix || '/'}favorites`);
    } else {
      await page.locator('.top-header').waitFor();
      await page.locator('#project-navigation #apex-main-nav').waitFor();
      await page.getByText('Portal link', { exact: true }).waitFor();
      await checkPortalSubmenu(page);
      if (config.catalogUrl) {
        await page.getByText('Test catalogue', { exact: true }).first().waitFor();
      }
      await page.getByRole('button', { name: 'Favorites', exact: true }).click();
      await page.getByText(/favorites are stored only locally/i).waitFor();
      await page.getByText('Portal link', { exact: true }).waitFor();
      await checkProjectStyles(page, base, config);
    }
    assert.deepEqual(errors, [], `${theme} browser errors`);
    console.log(`${theme}: browser smoke test passed at ${config.pathPrefix || '/'}`);
  } finally {
    await context.close();
    await new Promise(resolve => server.close(resolve));
  }
}

async function checkPortalSubmenu(page) {
  const nav = page.locator('#project-navigation #apex-main-nav');
  const toggle = nav.locator('.dropdown-toggle', { hasText: 'Topics' });
  const sublink = nav.getByText('Portal sublink', { exact: true });
  assert.equal(await toggle.getAttribute('href'), 'https://portal.example/topics');
  assert.equal(await toggle.getAttribute('data-bs-toggle'), null);
  assert.ok(!(await sublink.isVisible()));

  // Wide screens: the submenu opens on hover, above STAC Browser's sticky header.
  await page.setViewportSize({ width: 1280, height: 720 });
  await toggle.hover();
  await sublink.waitFor();
  assert.ok(await sublink.evaluate(el => {
    const box = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  }), 'portal submenu is covered');
  await page.mouse.move(0, 700);
  await sublink.waitFor({ state: 'hidden' });

  // Narrow screens: the parent link toggles the submenu instead of navigating.
  await page.setViewportSize({ width: 390, height: 844 });
  const url = page.url();
  await toggle.click();
  await sublink.waitFor();
  assert.equal(page.url(), url);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  await sublink.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1280, height: 720 });
}

async function checkProjectStyles(page, base, config) {
  await page.goto(`${base}external/openeo.dataspace.copernicus.eu/openeo/1.2`);
  // The browser lines up with the ESA header and portal navigation containers.
  await page.locator('#stac-browser > header').waitFor();
  for (const width of [1280, 2600]) {
    await page.setViewportSize({ width, height: 720 });
    const edges = await page.evaluate(() => ['.top-header .container', '#project-navigation', '#stac-browser']
      .map(selector => {
        const box = document.querySelector(selector).getBoundingClientRect();
        return [Math.round(box.left), Math.round(box.right)];
      }));
    assert.deepEqual(edges[2], edges[0], `browser width at ${width}px`);
    assert.deepEqual(edges[1], edges[0], `navigation width at ${width}px`);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  const header = page.locator('#stac-browser > header .site');
  const headerStyles = await header.evaluate(el => ({
    background: getComputedStyle(el).backgroundColor,
    image: getComputedStyle(el).backgroundImage,
    title: getComputedStyle(el.querySelector('.title')).color,
    titleShadow: getComputedStyle(el.querySelector('.title')).textShadow,
    button: getComputedStyle(el.querySelector('.btn-header')).backgroundColor,
    buttonColor: getComputedStyle(el.querySelector('.btn-header')).color
  }));
  assert.equal(headerStyles.background, 'rgb(243, 247, 248)'); // --apex-background-color
  assert.equal(headerStyles.image, 'none');
  assert.equal(headerStyles.titleShadow, 'none');
  assert.ok(contrast(headerStyles.title, headerStyles.background) >= 4.5);
  assert.equal(headerStyles.button, 'rgb(0, 50, 71)');
  assert.ok(contrast(headerStyles.buttonColor, headerStyles.button) >= 4.5);
  const resource = page.locator('#stac-browser main .stac-link .title', { hasText: 'Test resource' });
  await resource.waitFor();
  assert.equal(await resource.evaluate(el => getComputedStyle(el).fontSize),
    await resource.evaluate(el => getComputedStyle(el.parentElement).fontSize));

  await page.getByRole('button', { name: 'Browse', exact: true }).click();
  const sidebar = page.locator('#sidebar');
  await sidebar.waitFor({ state: 'visible' });
  const sidebarColors = await sidebar.evaluate(el => ({
    background: getComputedStyle(el).backgroundColor,
    title: getComputedStyle(el.querySelector('.offcanvas-title')).color
  }));
  assert.ok(contrast(sidebarColors.title, sidebarColors.background) >= 4.5);
  await sidebar.getByRole('button', { name: 'Close' }).click();

  await page.goto(config.catalogUrl ? `${base}search` :
    `${base}search/external/openeo.dataspace.copernicus.eu/openeo/1.2`);
  const input = page.locator('#stac-browser main .form-control:visible').first();
  await input.waitFor();
  const checkbox = page.locator('#stac-browser .search input[type=checkbox]:visible').first();
  const dimensions = await checkbox.evaluate(el => ({
    width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height,
    padding: getComputedStyle(el).padding
  }));
  assert.ok(dimensions.width <= 24 && dimensions.height <= 24);
  assert.equal(dimensions.padding, '0px');
  const inputColors = await input.evaluate(el => ({
    color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor
  }));
  assert.ok(contrast(inputColors.color, inputColors.background) >= 4.5);
  const submitColors = await page.getByRole('button', { name: 'Submit', exact: true }).first().evaluate(el => ({
    color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor
  }));
  assert.ok(contrast(submitColors.color, submitColors.background) >= 4.5);
  const dropdown = page.locator('#stac-browser .multiselect:visible').last();
  await dropdown.click();
  const highlighted = dropdown.locator('.multiselect__option--highlight').first();
  await highlighted.waitFor();
  const optionColors = await highlighted.evaluate(el => ({
    color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor
  }));
  assert.ok(contrast(optionColors.color, optionColors.background) >= 4.5);
  await dropdown.click();
  const dateInput = page.locator('#stac-browser .dp__input:visible').first();
  const datePadding = await dateInput.evaluate(el => parseFloat(getComputedStyle(el).paddingLeft));
  assert.ok(datePadding >= 30);
  await dateInput.click();
  const calendar = page.locator('#stac-browser .dp__menu').first();
  await calendar.waitFor({ state: 'visible' });
  assert.notEqual(await calendar.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
  await page.locator('#popover-share-btn').click();
  const popover = page.locator('#popover-share');
  await popover.waitFor({ state: 'visible' });
  const popupColors = await popover.evaluate(el => ({
    background: getComputedStyle(el).backgroundColor,
    body: getComputedStyle(el.querySelector('.popover-body')).color,
    header: getComputedStyle(el.querySelector('.popover-header')).color,
    headerBackground: getComputedStyle(el.querySelector('.popover-header')).backgroundColor
  }));
  assert.ok(contrast(popupColors.body, popupColors.background) >= 4.5);
  assert.ok(contrast(popupColors.header, popupColors.headerBackground) >= 4.5);

  await page.goto(`${base}external/openeo.dataspace.copernicus.eu/openeo/1.2/item.json`);
  const table = page.locator('#stac-browser .asset .metadata-table').first();
  await table.getByText('band-b', { exact: true }).waitFor();
  const cellStyles = await table.locator('tbody tr').evaluateAll(rows => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d');
    const rgb = (color, background) => {
      ctx.clearRect(0, 0, 1, 1);
      if (background) {
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, 1, 1);
      }
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return `rgb(${Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3).join(', ')})`;
    };
    return rows.map(row => {
      const style = getComputedStyle(row.querySelector('td'));
      const shadow = style.boxShadow.match(/^(?:rgba?\([^)]+\)|color\([^)]+\))/)?.[0];
      return {
        color: rgb(style.color), background: rgb(style.backgroundColor),
        shadow: shadow && rgb(shadow, style.backgroundColor)
      };
    });
  });
  assert.equal(cellStyles.length, 2);
  for (const style of cellStyles) {
    assert.ok(contrast(style.color, style.background) >= 4.5);
    if (style.shadow) assert.ok(contrast(style.color, style.shadow) >= 4.5);
  }
  const sortHeader = table.locator('th[aria-sort]').first();
  const arrow = await sortHeader.evaluate(el => ({
    color: getComputedStyle(el, '::after').backgroundColor,
    mask: getComputedStyle(el, '::after').maskImage
  }));
  assert.notEqual(arrow.mask, 'none');
  assert.equal(arrow.color, 'rgb(0, 50, 71)');
  await sortHeader.click();
  assert.equal(await sortHeader.getAttribute('aria-sort'), 'ascending');
  assert.equal(await table.locator('tbody tr').first().locator('td').first().innerText(), 'band-a');
  await sortHeader.click();
  assert.equal(await sortHeader.getAttribute('aria-sort'), 'descending');
  assert.equal(await table.locator('tbody tr').first().locator('td').first().innerText(), 'band-b');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await header.evaluate(el => [...el.querySelectorAll('.btn-header')].every(button => {
    const rect = button.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= document.documentElement.clientWidth;
  })));
  assert.ok(await table.evaluate(el => el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight));
  await table.evaluate(el => { el.scrollLeft = el.scrollWidth; el.scrollTop = el.scrollHeight; });
  assert.ok(await table.evaluate(el => el.scrollLeft > 0 && el.scrollTop > 0));
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.locator('#stac-browser .asset .btn-primary').first()
    .evaluate(el => { el.style.transition = 'none'; });
  await page.addStyleTag({ content: ':root { --apex-foreground-color: #552200; ' +
    '--apex-primary-background-color: #552200; --apex-primary-foreground-color: #fff; }' });
  assert.equal(await sortHeader.evaluate(el => getComputedStyle(el, '::after').backgroundColor), 'rgb(85, 34, 0)');
  assert.equal(await table.locator('tbody td').first().evaluate(el => getComputedStyle(el).color), 'rgb(85, 34, 0)');
  assert.equal(await page.locator('#stac-browser .asset .btn-primary').first()
    .evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(85, 34, 0)');
}

async function checkAuthentication(browser, theme, checkout) {
  const server = await serve(checkout, {
    authConfig: { type: 'http', scheme: 'basic' }, catalogTitle: 'Authentication test',
    ...(theme === 'project' ? { catalogUrl } : {})
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route('https://openeo.dataspace.copernicus.eu/**', route =>
    route.fulfill({ json: catalog, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await page.route('https://raw.githubusercontent.com/**', route => route.fulfill({
    contentType: 'text/css',
    body: ':root { --apex-background-color: #f3f7f8; --apex-foreground-color: #003247; }'
  }));
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    if (theme === 'apex') {
      await page.getByText('Copernicus Data Space Ecosystem (openEO)', { exact: true }).click();
    }
    await page.getByText('Test catalogue', { exact: true }).first().waitFor();
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    const form = page.locator('#stac-browser-auth-modal');
    await form.waitFor({ state: 'visible' });
    const colors = await form.locator('.card').evaluate(el => ({
      background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color
    }));
    assert.notEqual(colors.background, 'rgba(0, 0, 0, 0)');
    assert.ok(contrast(colors.color, colors.background) >= 4.5);
    assert.notEqual(await form.locator('input').first().evaluate(el => getComputedStyle(el).backgroundColor),
      'rgba(0, 0, 0, 0)');
    console.log(`${theme}: authentication form styling passed`);
  } finally {
    await context.close();
    await new Promise(resolve => server.close(resolve));
  }
}

async function checkRoutes() {
  const { default: getRoutes } = await import(pathToFileURL(path.join(apex, 'src/router/index.js')));
  const routes = getRoutes({ supportedCatalogues: [{ id: 1 }], allowExternalAccess: true, showFavorites: true });
  const route = name => routes.find(item => item.name === name);
  assert.equal(route('select').props.catalogues.length, 1);
  assert.equal(route('search').path, '/search/external/:pathMatch(.*)*');
  assert.deepEqual(route('search').props({ params: { pathMatch: ['example.com', 'nested', 'catalog'] } }), {
    loadParent: '/external/example.com/nested/catalog'
  });
  assert.deepEqual(route('browse').props({ params: { pathMatch: ['external', 'example.com', 'nested'] } }), {
    path: '/external/example.com/nested'
  });
  assert.ok(route('favorites'));
  assert.ok(route('managementEdit'));
  assert.ok(route('managementCreateItem'));
  assert.ok(route('managementCreateCollection'));
  assert.equal(getRoutes({ catalogUrl: 'https://example.com' }).find(item => item.name === 'search').path, '/search');
  console.log('apex: router compatibility test passed');
}

(async () => {
  await checkRoutes();
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  });
  try {
    await checkTheme(browser, 'apex', apex);
    await checkTheme(browser, 'project', project);
    await checkTheme(browser, 'apex', apex, { pathPrefix: '/browser/' });
    await checkTheme(browser, 'project', project, { pathPrefix: '/browser/', catalogUrl });
    await checkAuthentication(browser, 'apex', apex);
    await checkAuthentication(browser, 'project', project);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
