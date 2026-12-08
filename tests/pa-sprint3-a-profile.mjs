// PA 4280: the real profile page rendered with isolated reads (no Supabase) and checked in Chromium.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { chromium, expect } from '@playwright/test';
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('tsx'))('esbuild');
await mkdir('node_modules/.cache', { recursive: true });
const temp = await mkdtemp(path.resolve('node_modules/.cache/pa-s3a-profile-'));
const shots = process.env.PA_UI_SCREENSHOTS_DIR;
const stubs = {
  '@/lib/data': `export async function getProfile() { return { id: 'self', name: 'María del Mar Fernández', avatar_path: null, locale: globalThis.locale.locale, theme: 'light' }; }
    export async function requireUser() { return { user: { id: 'self', email: 'maria.fernandez@example.test' } }; }
    export async function signedImage() { return null; }`,
  '@/features/profile/memberships': `export async function getMemberships() { return globalThis.memberships; }`,
  '@/lib/i18n/server': `export async function i18n() { return globalThis.locale; }`,
  'next/link': `export default function Link({ children, prefetch, ...props }) { return <a {...props}>{children}</a>; }`,
  '@/components/account-navigation': `export function AccountLink({ children, ...props }) { return <a {...props}>{children}</a>; }`,
  '@/components/logout': `export function Logout({ label }) { return <button className="button secondary" type="button">{label}</button>; }`,
  '@/app/actions': `export async function profileAction() { return {}; }`,
  './actions': `export async function roomAction() { return {}; }`,
};
let browser;
try {
  await build({
    stdin: {
      contents: `export { default as Profile } from './src/app/(account)/profile/page';
        export { es, en } from './src/lib/i18n/dictionaries';`,
      resolveDir: process.cwd(),
    },
    outfile: path.join(temp, 'profile.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    jsx: 'automatic',
    plugins: [
      {
        name: 'isolated-reads',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, (args) =>
            Object.hasOwn(stubs, args.path) &&
            (args.path !== './actions' || args.importer.includes('features/profile'))
              ? { path: args.path, namespace: 'stub' }
              : undefined,
          );
          builder.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({
            contents: stubs[args.path],
            loader: 'tsx',
            resolveDir: process.cwd(),
          }));
        },
      },
    ],
  });
  const { Profile, es, en } = await import(pathToFileURL(path.join(temp, 'profile.mjs')));
  const css = (
    await Promise.all(
      ['src/app/globals.css', 'src/styles/system.css'].map((file) => readFile(file, 'utf8')),
    )
  )
    .join('\n')
    .replaceAll(/@import[^;]+;/g, '');
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '/usr/bin/chromium-browser',
  });
  const homeA = '11111111-1111-4111-8111-111111111111';
  const homeB = '22222222-2222-4222-8222-222222222222';
  let variants = 0;
  for (const locale of ['es', 'en'])
    for (const roomsEnabled of [true, false]) {
      const t = locale === 'en' ? en : es;
      globalThis.locale = { t, locale, theme: 'light' };
      globalThis.memberships = {
        roomsEnabled,
        rows: [
          {
            home_id: homeB,
            home_name: 'Casa de la playa',
            joined_at: '2026-10-01T10:00:00Z',
            room: null,
          },
          {
            home_id: homeA,
            home_name: 'Piso de Ruzafa',
            joined_at: '2026-09-15T10:00:00Z',
            room: roomsEnabled ? 'Habitación del balcón' : null,
          },
        ],
      };
      const html = renderToStaticMarkup(
        await Profile({ searchParams: Promise.resolve({ returnTo: `/homes/${homeA}/chat` }) }),
      );
      for (const width of [320, 390, 1440])
        for (const theme of ['light', 'dark']) {
          const page = await browser.newPage({ viewport: { width, height: 1000 } });
          await page.setContent(
            `<html lang="${locale}" data-theme="${theme}"><head><style>${css}</style></head><body><main class="page">${html}</main></body></html>`,
          );
          const es_ = locale === 'es';
          const card = page.locator('.profile-card');
          await expect(
            card.getByRole('heading', { name: 'María del Mar Fernández' }),
          ).toBeVisible();
          await expect(card.getByText('maria.fernandez@example.test')).toBeVisible();
          // The home the profile was opened from comes first and is marked.
          const first = card.locator('.profile-home').first();
          await expect(first).toContainText('Piso de Ruzafa');
          await expect(first.locator('.badge')).toHaveText(es_ ? 'Piso actual' : 'Current home');
          await expect(first.locator('dt')).toHaveText(
            es_ ? ['Rol', 'Habitación', 'Miembro desde'] : ['Role', 'Room', 'Member since'],
          );
          await expect(first.locator('dd').first()).toContainText(
            es_ ? 'Miembro del piso' : 'Home member',
          );
          if (roomsEnabled) {
            await expect(first.locator('dd').nth(1)).toHaveText('Habitación del balcón');
            await expect(card.locator('.profile-home').nth(1).locator('dd').nth(1)).toHaveText(
              es_ ? 'Sin indicar' : 'Not set',
            );
            await expect(first.locator('input[name="room"]')).toHaveValue('Habitación del balcón');
          } else {
            await expect(first.locator('dd').nth(1)).toContainText(
              es_ ? 'Podrás indicar' : 'You can set',
            );
            await expect(page.locator('input[name="room"]')).toHaveCount(0);
          }
          const settings = page.getByRole('navigation', { name: es_ ? 'Ajustes' : 'Settings' });
          const labels = await settings.locator('li strong').allTextContents();
          assert.deepEqual(
            labels,
            es_
              ? ['Notificaciones', 'Idioma', 'Privacidad', 'Mis pisos']
              : ['Notifications', 'Language', 'Privacy', 'My homes'],
          );
          await expect(settings.getByRole('button', { name: t.logout })).toBeVisible();
          await expect(
            settings.getByRole('link', { name: new RegExp(es_ ? 'Privacidad' : 'Privacy') }),
          ).toHaveAttribute('href', '#privacy');
          await expect(page.locator('#profile-language select[name="locale"]')).toHaveCount(1);
          const privacy = page.locator('#privacy');
          await expect(
            privacy.getByRole('heading', { name: es_ ? 'Privacidad' : 'Privacy' }),
          ).toBeVisible();
          await expect(privacy.locator('li')).toHaveCount(4);
          await expect(
            privacy.getByRole('link', { name: es_ ? 'Descargar mis datos' : 'Download my data' }),
          ).toHaveAttribute('href', '/profile/data');
          assert.ok(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
            `profile overflow at ${width}`,
          );
          if (shots && roomsEnabled && [390, 1440].includes(width)) {
            await mkdir(shots, { recursive: true });
            await page.screenshot({
              path: path.join(shots, `perfil-${width}-${theme}-${locale}.png`),
              fullPage: true,
            });
          }
          await page.close();
          variants++;
        }
    }
  console.log(`Profile PA 4280: ${variants} variants passed`);
} finally {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
}
