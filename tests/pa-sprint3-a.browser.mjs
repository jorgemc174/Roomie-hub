// PA Sprint 3 (agent A): real client components in Chromium with an in-memory data adapter.
// Covers PA 4277/4278 (notifications), 4359 (header home selector) and 4283/4288 (chat tabs, pins).
// No Supabase, no network: browserClient, Server Actions and the router are replaced by recorders.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('tsx'))('esbuild');
await mkdir('node_modules/.cache', { recursive: true });
const temp = await mkdtemp(path.resolve('node_modules/.cache/pa-s3a-'));
const outfile = path.join(temp, 'fixture.js');
const shots = process.env.PA_UI_SCREENSHOTS_DIR;

const stubs = {
  'next/link': `export default function Link({ children, prefetch, ...props }) { return <a {...props}>{children}</a>; }`,
  'next/navigation': `
    export const usePathname = () => window.fakePath ?? location.pathname;
    export const useSearchParams = () => new URLSearchParams(location.search);
    export const useRouter = () => ({ push: (href) => { window.log.push('push:' + href); window.pushed = href; } });`,
  '@/lib/supabase/browser': `
    function builder(table) {
      const q = { table, head: false, filters: {} };
      const b = {
        select(columns, options) { q.columns = columns; q.head = !!options?.head; return b; },
        order() { return b; }, limit() { return b; }, eq() { return b; }, or() { return b; },
        in(column, values) { q.filters.in = values; return b; },
        is(column, value) { q.filters[column] = value; return b; },
        not(column) { q.filters.not = column; return b; },
        then(resolve, reject) { return Promise.resolve(window.fakeQuery(q)).then(resolve, reject); },
      };
      return b;
    }
    const db = {
      from: builder,
      rpc: async (name, args) => window.fakeRpc(name, args),
      auth: { getSession: async () => ({ data: { session: { access_token: 'fixture', user: { id: 'me' } } } }) },
      // Realtime is inert: subscribing only reports SUBSCRIBED, like a quiet live channel.
      channel() {
        const channel = { on: () => channel, subscribe: (callback) => { setTimeout(() => callback?.('SUBSCRIBED')); return channel; } };
        return channel;
      },
      removeChannel: async () => {},
      realtime: { setAuth: async () => {} },
    };
    export function browserClient() { return db; }`,
  notificationActions: `
    export async function readNotices(id) {
      window.log.push('read:' + (id ?? 'all'));
      await new Promise((r) => setTimeout(r, 60));
      const now = new Date().toISOString();
      for (const n of window.notices) if (!id || [id].flat().includes(n.id)) n.read_at = n.read_at ?? now;
      return true;
    }`,
  chatActions: `
    export async function chatCommand(homeId, operation, form) {
      const values = Object.fromEntries(form.entries());
      window.commands.push([operation, values]);
      if (operation === 'pin') {
        const m = window.chatPage.messages.find((x) => x.id === values.id);
        m.pinned_at = values.pinned === 'true' ? new Date().toISOString() : null;
        m.pinned_by_name = m.pinned_at ? 'Ana' : null;
      }
      return { ok: values.id };
    }`,
};

await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `
      import { createRoot } from 'react-dom/client';
      import { LocaleProvider } from './src/lib/i18n/provider';
      import { NotificationBell, Inbox } from './src/features/notifications/inbox';
      import { HomeSwitcher } from './src/components/home-switcher';
      import { Chat } from './src/features/chat/chat';
      import { es, en } from './src/lib/i18n/dictionaries';
      const params = new URLSearchParams(location.search);
      const locale = params.get('locale') === 'en' ? 'en' : 'es';
      const view = params.get('view');
      const t = locale === 'en' ? en : es;
      window.log = [];
      window.commands = [];
      const minutes = (n) => new Date(Date.now() - n * 60000).toISOString();
      const homeA = '11111111-1111-4111-8111-111111111111';
      const homeB = '22222222-2222-4222-8222-222222222222';
      const notice = (id, title, category, event_type, created_at, read_at, body) => ({
        id, user_id: 'me', home_id: homeA, category, event_type, title, body,
        target_url: '/homes/' + homeA + (category === 'chat' ? '/chat' : '/expenses'),
        source_table: 'x', source_id: id, source_version: '1', event_at: null, reminder_minutes: null,
        visible: true, dedupe_key: id, created_at, read_at, invalidated_at: null,
      });
      window.notices = params.get('case') === 'empty' ? [] : [
        notice('aaaaaaaa-0000-4000-8000-000000000001', 'Gasto actualizado', 'expenses', 'expense_added', minutes(5), null, 'Abre RoomieHub para ver los detalles.'),
        notice('aaaaaaaa-0000-4000-8000-000000000002', 'Nuevo mensaje', 'chat', 'chat_message', minutes(90), null, 'Abre RoomieHub para ver los detalles.'),
        notice('aaaaaaaa-0000-4000-8000-000000000003', 'Asignación de tarea', 'tasks', 'task_assigned', minutes(60 * 24 * 10), minutes(60), 'Limpiar baño'),
      ];
      if (params.get('case') === 'repeated')
        window.notices.push(...[4, 5].map((n) =>
          notice('aaaaaaaa-0000-4000-8000-00000000000' + n, 'Nuevo mensaje', 'chat', 'chat_message', minutes(90 + n), null, 'Abre RoomieHub para ver los detalles.')));
      const message = (id, author_user_id, author_name, body, at, extra = {}) => ({
        id, home_id: homeA, author_user_id, author_name, body, reply_to: null,
        created_at: minutes(at), edited_at: null, deleted_at: null, version: 1, pinned_at: null, pinned_by_name: null, ...extra,
      });
      const pins = params.get('pins') !== 'off';
      window.chatPage = {
        messages: [
          message('cccccccc-0000-4000-8000-000000000001', 'other', 'Ana García', 'Mañana viene el técnico de la caldera a las 10:00. Alguien tiene que estar en casa.', 30, pins ? { pinned_at: minutes(20), pinned_by_name: 'Ana García' } : {}),
          message('cccccccc-0000-4000-8000-000000000002', 'me', 'Yo', 'Yo me quedo, trabajo desde casa.', 25),
          message('cccccccc-0000-4000-8000-000000000003', 'other', 'Pablo', 'Os dejo el contrato y la foto del contador.', 10),
        ],
        replies: [], reactions: [],
        attachments: [],
      };
      const files = params.get('files') === 'none' ? [] : [
        { id: 'ffffffff-0000-4000-8000-000000000001', message_id: 'cccccccc-0000-4000-8000-000000000003', file_name: 'contador.webp', mime: 'image/webp', size: 52000, created_at: minutes(10) },
        { id: 'ffffffff-0000-4000-8000-000000000002', message_id: 'cccccccc-0000-4000-8000-000000000003', file_name: 'contrato-alquiler-2026.pdf', mime: 'application/pdf', size: 380000, created_at: minutes(10) },
      ];
      window.fakeRpc = async (name) => {
        if (name === 'chat_page') return { data: JSON.parse(JSON.stringify(window.chatPage)), error: null };
        return { data: null, error: { message: 'unexpected ' + name } };
      };
      window.fakeQuery = (q) => {
        if (q.table === 'notifications') {
          if (q.head) return { count: window.notices.filter((n) => !n.read_at).length, error: null };
          return { data: window.notices.map((n) => ({ ...n })), error: null };
        }
        if (q.table === 'chat_messages' && q.filters.not === 'pinned_at') {
          if (!pins) return { data: null, error: { code: '42703', message: 'column does not exist' } };
          return { data: window.chatPage.messages.filter((m) => m.pinned_at), error: null };
        }
        if (q.table === 'chat_messages')
          return { data: window.chatPage.messages.filter((m) => q.filters.in?.includes(m.id)), error: null };
        if (q.table === 'chat_attachments') return { data: files, error: null };
        return { data: [], error: null };
      };
      function App() {
        if (view === 'bell')
          return <header className="topbar"><span>RoomieHub</span><nav><NotificationBell /></nav></header>;
        if (view === 'inbox') return <section className="narrow stack"><Inbox initial={window.notices} /></section>;
        if (view === 'switcher') {
          window.fakePath = '/homes/' + homeA + '/expenses';
          // Same structure as Topbar: selector, settings, bell and avatar share the row.
          return <header className="topbar"><HomeSwitcher homeId={homeA} homeName="Piso de Ruzafa con nombre largo"
            homes={[{ id: homeA, name: 'Piso de Ruzafa con nombre largo' }, { id: homeB, name: 'Casa de la playa' }]}
            labels={{ brand: t.brand, switchHome: t.switchHome, currentHome: t.currentHome, manageHomes: t.manageHomes }} />
            <nav aria-label={t.settings}>
              <a className="topbar-action" href="/settings" aria-label={t.homeSettings}><span>{t.homeSettings}</span></a>
              <NotificationBell />
              <a className="topbar-action" href="/profile" aria-label={t.personal}><div className="avatar">MF</div><span className="topbar-profile-name">María</span></a>
            </nav></header>;
        }
        const chatPins = pins ? window.chatPage.messages.filter((m) => m.pinned_at) : [];
        const authors = Object.fromEntries(window.chatPage.messages.map((m) => [m.id, m.author_name]));
        return <section className="stack"><Chat homeId={homeA} userId="me" timezone="Europe/Madrid"
          initial={window.chatPage} initialTab={params.get('tab') ?? 'messages'} initialPins={chatPins} pinsAvailable={pins}
          initialFiles={files.map((f) => ({ ...f, author_name: authors[f.message_id] }))} /></section>;
      }
      createRoot(document.getElementById('root')).render(<LocaleProvider locale={locale}><App /></LocaleProvider>);`,
  },
  outfile,
  bundle: true,
  jsx: 'automatic',
  platform: 'browser',
  plugins: [
    {
      name: 'pa-s3a-stubs',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, (args) => {
          if (Object.hasOwn(stubs, args.path)) return { path: args.path, namespace: 'stub' };
          if (args.path === './actions' && args.importer.includes('features/notifications'))
            return { path: 'notificationActions', namespace: 'stub' };
          if (args.path === './actions' && args.importer.includes('features/chat'))
            return { path: 'chatActions', namespace: 'stub' };
          return undefined;
        });
        builder.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({
          contents: stubs[args.path],
          loader: 'tsx',
          resolveDir: process.cwd(),
        }));
      },
    },
  ],
  define: { 'process.env.NODE_ENV': '"production"' },
});
const js = await readFile(outfile);
const css = (
  await Promise.all(
    ['src/app/globals.css', 'src/styles/system.css'].map((file) => readFile(file, 'utf8')),
  )
)
  .join('\n')
  .replaceAll(/@import[^;]+;/g, '');
const server = createServer((req, res) => {
  if (req.url === '/fixture.js') {
    res.setHeader('Content-Type', 'application/javascript');
    return res.end(js);
  }
  if (req.url === '/fixture.css') {
    res.setHeader('Content-Type', 'text/css');
    return res.end(css);
  }
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('Content-Type', 'text/html');
  res.end(
    `<!doctype html><html lang="${url.searchParams.get('locale') === 'en' ? 'en' : 'es'}" data-theme="${url.searchParams.get('theme') === 'dark' ? 'dark' : 'light'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div class="workspace"><div id="root"></div></div><script src="/fixture.js"></script></body></html>`,
  );
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const noOverflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
let browser;
let checks = 0;
try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '/usr/bin/chromium-browser',
  });
  const variants = [
    [320, 'light', 'es'],
    [390, 'light', 'es'],
    [390, 'dark', 'en'],
    [1440, 'light', 'es'],
    [1440, 'dark', 'en'],
  ];
  for (const [width, theme, locale] of variants) {
    const es = locale === 'es';
    const open = async (query) => {
      const page = await browser.newPage({
        viewport: { width, height: 900 },
        reducedMotion: 'reduce',
      });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${base}/?theme=${theme}&locale=${locale}&${query}`);
      page.errors = errors;
      return page;
    };
    const shot = async (page, name) => {
      if (!shots || ![390, 1440].includes(width)) return;
      await mkdir(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, `${name}-${width}-${theme}-${locale}.png`) });
    };

    // PA 4277: clicking an unread notice marks it read first, then navigates; badge updates.
    {
      const page = await open('view=bell');
      const bell = page.locator('.notification-bell');
      await expect(bell.locator('.badge')).toHaveText('2');
      await bell.click();
      const panel = page.locator('.notification-popover');
      await expect(panel.locator('.notification-popover-item')).toHaveCount(3);
      await expect(panel.locator('.notification-popover-item.unread')).toHaveCount(2);
      // Relative dates and the event summary instead of the generic stored body.
      await expect(panel.locator('time').first()).toHaveText(
        es ? 'hace 5 minutos' : '5 minutes ago',
      );
      await expect(panel.locator('time').first()).toHaveAttribute('title', /\d/);
      await expect(
        panel.getByText(
          es
            ? 'Se ha registrado o cambiado un gasto en el que participas.'
            : 'An expense you share was added or changed.',
        ),
      ).toBeVisible();
      await expect(
        panel.getByText(
          es ? 'Abre RoomieHub para ver los detalles.' : 'Open RoomieHub to view the details.',
        ),
      ).toHaveCount(0);
      await expect(panel.locator('.notification-category .sr-only').first()).toHaveText(
        es ? 'Gastos' : 'Expenses',
      );
      assert.ok(await noOverflow(page), `bell overflow ${width}`);
      await shot(page, 'notificaciones-panel');
      await panel.getByRole('link', { name: 'Gasto actualizado' }).click();
      await expect(panel).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => window.log))
        .toEqual([
          'read:aaaaaaaa-0000-4000-8000-000000000001',
          'push:/homes/11111111-1111-4111-8111-111111111111/expenses',
        ]);
      await expect(bell.locator('.badge')).toHaveText('1');
      // Mark all as read removes the highlight and the indicator.
      await bell.click();
      await expect(panel.locator('.notification-popover-item.unread')).toHaveCount(1);
      await panel
        .getByRole('button', { name: es ? 'Marcar todas como leídas' : 'Mark all as read' })
        .click();
      await expect(panel.locator('.notification-popover-item.unread')).toHaveCount(0);
      await expect(bell.locator('.badge')).toHaveCount(0);
      assert.deepEqual(page.errors, []);
      await page.close();
      checks++;
    }
    // PA 4278: a user without notifications gets a clear empty state in the panel and the page.
    {
      const page = await open('view=bell&case=empty');
      const bell = page.locator('.notification-bell');
      await expect(bell.locator('.badge')).toHaveCount(0);
      await bell.click();
      const empty = page.locator('.notification-popover .ui-empty-state');
      await expect(
        empty.getByRole('heading', {
          name: es ? 'No tienes notificaciones.' : 'You have no notifications.',
        }),
      ).toBeVisible();
      await expect(empty.locator('.ui-state-icon svg')).toBeVisible();
      await expect(
        page.getByRole('button', { name: es ? 'Marcar todas como leídas' : 'Mark all as read' }),
      ).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
      const box = await page.locator('.notification-popover').boundingBox();
      assert.ok(
        box && box.x >= 0 && box.x + box.width <= width + 1,
        `empty panel inside viewport ${width}`,
      );
      assert.ok(await noOverflow(page));
      await shot(page, 'notificaciones-vacio-panel');
      await page.close();
      const inbox = await open('view=inbox&case=empty');
      await expect(
        inbox.locator('.ui-empty-state').getByRole('heading', {
          name: es ? 'No tienes notificaciones.' : 'You have no notifications.',
        }),
      ).toBeVisible();
      await expect(inbox.getByRole('button', { name: es ? 'Anteriores' : 'Older' })).toHaveCount(0);
      await expect(
        inbox.getByRole('link', {
          name: es ? 'Preferencias de notificaciones' : 'Notification preferences',
        }),
      ).toBeVisible();
      assert.ok(await noOverflow(inbox));
      await shot(inbox, 'notificaciones-vacio-pagina');
      assert.deepEqual(inbox.errors, []);
      await inbox.close();
      checks++;
    }
    // PA 4277 on the full page as well.
    {
      const page = await open('view=inbox');
      await expect(page.locator('.notification-card.unread')).toHaveCount(2);
      await page.getByRole('link', { name: 'Nuevo mensaje' }).click();
      await expect
        .poll(() => page.evaluate(() => window.log))
        .toEqual([
          'read:aaaaaaaa-0000-4000-8000-000000000002',
          'push:/homes/11111111-1111-4111-8111-111111111111/chat',
        ]);
      await expect(page.locator('.notification-card.unread')).toHaveCount(1);
      await page.close();
      checks++;
    }
    // Repeated notices share one card; opening it reads all of them at once.
    {
      const page = await open('view=inbox&case=repeated');
      await expect(page.locator('.notification-card.unread')).toHaveCount(2);
      await page
        .getByRole('link', {
          name: es ? '3 mensajes nuevos en el chat' : '3 new messages in the chat',
        })
        .click();
      const chat = [2, 4, 5].map((n) => `aaaaaaaa-0000-4000-8000-00000000000${n}`);
      await expect
        .poll(() => page.evaluate(() => window.log))
        .toEqual([`read:${chat}`, 'push:/homes/11111111-1111-4111-8111-111111111111/chat']);
      await expect(page.locator('.notification-card.unread')).toHaveCount(1);
      assert.ok(await noOverflow(page));
      await page.close();
      checks++;
    }
    // PA 4359: header home selector, current home marked, switching keeps the section.
    {
      const page = await open('view=switcher');
      const trigger = page.locator('.home-switcher-trigger');
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(trigger).toContainText('Piso de Ruzafa');
      // Selector, notifications and avatar visible together on one header row.
      for (const item of [
        trigger,
        page.locator('.notification-bell'),
        page.locator('.topbar .avatar'),
      ]) {
        await expect(item).toBeVisible();
        await expect(item).toBeInViewport({ ratio: 1 });
      }
      const rows = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.home-switcher-trigger, .notification-bell, .topbar .avatar',
          ),
        ].map((el) => Math.round(el.getBoundingClientRect().top / 30)),
      );
      assert.equal(new Set(rows).size, 1, `header on one row at ${width}: ${rows}`);
      assert.ok(await noOverflow(page));
      await shot(page, 'cabecera');
      await trigger.click();
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      const panel = page.locator('.home-switcher-panel');
      await expect(panel.locator('.home-switcher-option')).toHaveCount(2);
      const current = panel.locator('[aria-current="page"]');
      await expect(current).toContainText('Piso de Ruzafa');
      await expect(current).toBeFocused();
      await expect(panel.getByRole('link', { name: 'Casa de la playa' })).toHaveAttribute(
        'href',
        '/homes/22222222-2222-4222-8222-222222222222/expenses',
      );
      await expect(
        panel.getByRole('link', {
          name: es ? 'Ver y gestionar mis pisos' : 'View and manage my homes',
        }),
      ).toHaveAttribute('href', '/homes');
      await page.keyboard.press('ArrowDown');
      await expect(panel.getByRole('link', { name: 'Casa de la playa' })).toBeFocused();
      const box = await panel.boundingBox();
      assert.ok(
        box && box.x >= 0 && box.x + box.width <= width + 1,
        `switcher inside viewport ${width}`,
      );
      assert.ok(await noOverflow(page));
      await shot(page, 'selector-piso');
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await expect(trigger).toBeFocused();
      assert.deepEqual(page.errors, []);
      await page.close();
      checks++;
    }
    // PA 4283 + 4288: tabs with the active one highlighted, pinned banner and pin option.
    {
      const page = await open('view=chat');
      const tabs = page.getByRole('tablist', { name: es ? 'Secciones del chat' : 'Chat sections' });
      await expect(tabs.getByRole('tab')).toHaveCount(3);
      const messagesTab = tabs.getByRole('tab', { name: es ? 'Mensajes' : 'Messages' });
      await expect(messagesTab).toHaveAttribute('aria-selected', 'true');
      const banner = page.locator('.chat-pinned');
      await expect(banner).toBeVisible();
      await expect(banner).toContainText('técnico de la caldera');
      const bannerBox = await banner.boundingBox();
      const logBox = await page.locator('.chat-log').boundingBox();
      assert.ok(bannerBox.y < logBox.y, 'pinned banner above the conversation');
      await expect(page.locator('.chat-message.pinned')).toHaveCount(1);
      const border = await messagesTab.evaluate((el) => getComputedStyle(el).borderBottomColor);
      const idle = await tabs
        .getByRole('tab', { name: es ? 'Archivos' : 'Files' })
        .evaluate((el) => getComputedStyle(el).borderBottomColor);
      assert.notEqual(border, idle, 'active tab highlighted');
      assert.ok(await noOverflow(page));
      await shot(page, 'chat-mensajes-fijado');
      const pinnedTab = tabs.getByRole('tab', { name: new RegExp(es ? 'Fijados' : 'Pinned') });
      await pinnedTab.click();
      await expect(pinnedTab).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('tabpanel')).toHaveCount(1);
      await expect(page.locator('.chat-pin-card')).toHaveCount(1);
      await expect(page.locator('.chat-composer')).toBeHidden();
      expect(new URL(page.url()).searchParams.get('tab')).toBe('pinned');
      await shot(page, 'chat-fijados');
      await page.keyboard.press('ArrowRight');
      const filesTab = tabs.getByRole('tab', { name: new RegExp(es ? 'Archivos' : 'Files') });
      await expect(filesTab).toBeFocused();
      await expect(filesTab).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('.chat-files-grid img')).toHaveCount(1);
      await expect(page.locator('.chat-files-list a')).toContainText('contrato-alquiler-2026.pdf');
      assert.ok(await noOverflow(page));
      await shot(page, 'chat-archivos');
      // "Show in chat" from the pinned tab returns to the message.
      await pinnedTab.click();
      await page.getByRole('button', { name: es ? 'Ver en el chat' : 'Show in chat' }).click();
      await expect(messagesTab).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('.chat-message.highlighted')).toHaveCount(1);
      // Pin another message from "Message options".
      const third = page.locator('[data-message-id="cccccccc-0000-4000-8000-000000000003"]');
      await third.locator('summary').click();
      await third.getByRole('button', { name: es ? 'Fijar mensaje' : 'Pin message' }).click();
      await expect
        .poll(() =>
          page.evaluate(() => window.commands.map(([op, v]) => `${op}:${v.id}:${v.pinned}`)),
        )
        .toEqual(['pin:cccccccc-0000-4000-8000-000000000003:true']);
      await expect(page.locator('.chat-message.pinned')).toHaveCount(2);
      await expect(pinnedTab).toContainText('2');
      assert.deepEqual(page.errors, []);
      await page.close();
      checks++;
    }
    // Without the pins migration: no pinned tab, no pin option, chat keeps working.
    {
      const page = await open('view=chat&pins=off&files=none');
      await expect(page.getByRole('tab')).toHaveCount(2);
      await expect(page.locator('.chat-pinned')).toHaveCount(0);
      const first = page.locator('.chat-message').first();
      await first.locator('summary').click();
      await expect(
        first.getByRole('button', { name: es ? 'Fijar mensaje' : 'Pin message' }),
      ).toHaveCount(0);
      await page.getByRole('tab', { name: es ? 'Archivos' : 'Files' }).click();
      await expect(page.locator('.chat-panel-files .ui-empty-state')).toBeVisible();
      assert.deepEqual(page.errors, []);
      await page.close();
      checks++;
    }
  }
  console.log(`PA S3 A browser checks: ${checks} scenarios passed`);
} finally {
  await browser?.close();
  server.close();
  await rm(temp, { recursive: true, force: true });
}
