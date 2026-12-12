/// <reference types="vitest" />
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import solidPlugin from 'vite-plugin-solid';
import packageJson from './package.json' with { type: 'json' };

/**
 * Service Worker のバージョン自動同期プラグイン
 * package.json の version を sw.js の CACHE_NAME に自動注入し、バージョンの変更忘れを防止する
 */
function syncSwVersionPlugin() {
  const version = packageJson.version;
  const updateSwContent = (content: string) => {
    return content
      .replace(
        /const SW_VERSION = ['"][^'"]+['"];/,
        `const SW_VERSION = '${version}';`
      )
      .replace(
        /const CACHE_NAME = ['"]mizuna-cache-v[^'"]+['"];/,
        `const CACHE_NAME = 'mizuna-cache-v${version}';`
      );
  };

  const updateVersionJson = (filePath: string) => {
    try {
      const data = { version };
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
    } catch {
      // ignore
    }
  };

  return {
    name: 'mizuna-sync-sw-version',
    buildStart() {
      const rootDir = import.meta.dirname;
      const publicSwPath = path.resolve(rootDir, 'public/sw.js');
      if (fs.existsSync(publicSwPath)) {
        const original = fs.readFileSync(publicSwPath, 'utf-8');
        const updated = updateSwContent(original);
        if (original !== updated) {
          fs.writeFileSync(publicSwPath, updated, 'utf-8');
        }
      }
      const publicVersionPath = path.resolve(rootDir, 'public/version.json');
      updateVersionJson(publicVersionPath);
    },
    configureServer(server: any) {
      server.middlewares.use((req: any, res: any, next: any) => {
        if (req.url === '/sw.js') {
          const publicSwPath = path.resolve(import.meta.dirname, 'public/sw.js');
          if (fs.existsSync(publicSwPath)) {
            const content = fs.readFileSync(publicSwPath, 'utf-8');
            res.setHeader('Content-Type', 'application/javascript');
            res.end(updateSwContent(content));
            return;
          }
        }
        if (req.url === '/version.json') {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ version }, null, 2));
          return;
        }
        next();
      });
    },
    closeBundle() {
      const rootDir = import.meta.dirname;
      const distAssetsDir = path.resolve(rootDir, 'dist/assets');
      let precacheChunks: string[] = [];
      if (fs.existsSync(distAssetsDir)) {
        precacheChunks = fs
          .readdirSync(distAssetsDir)
          .filter((name) => {
            if (!name.endsWith('.js') && !name.endsWith('.css')) return false;
            // 動画圧縮 Worker や巨大なオンデマンド専用チャンクは事前キャッシュから除外
            if (name.startsWith('videoCompressionWorker-')) return false;
            const fullPath = path.join(distAssetsDir, name);
            try {
              const stat = fs.statSync(fullPath);
              return stat.isFile() && stat.size <= 550 * 1024;
            } catch {
              return false;
            }
          })
          .map((name) => `/assets/${name}`);
      }
      const distSwPath = path.resolve(rootDir, 'dist/sw.js');
      if (fs.existsSync(distSwPath)) {
        const original = fs.readFileSync(distSwPath, 'utf-8');
        let updated = updateSwContent(original);
        updated = updated.replace(
          /const PRECACHE_CHUNKS = \[\];/,
          `const PRECACHE_CHUNKS = ${JSON.stringify(precacheChunks)};`
        );
        if (original !== updated) {
          fs.writeFileSync(distSwPath, updated, 'utf-8');
        }
      }
      const distVersionPath = path.resolve(rootDir, 'dist/version.json');
      updateVersionJson(distVersionPath);
    },
  };
}

export default defineConfig(({ mode }) => {
  const isCanary = mode === 'canary';

  return {
    define: {
      __APP_VERSION__: JSON.stringify(packageJson.version),
    },
    plugins: [
      solidPlugin({ refresh: false }),
      syncSwVersionPlugin(),
      {
        name: 'mizuna-pwa-channel',
        transformIndexHtml(html) {
          if (!isCanary) return html;
          return html
            .replace(
              '<title>Mizuna -ノート専用Misskeyクライアント</title>',
              '<title>Mizuna Canary -ノート専用Misskeyクライアント</title>'
            )
            .replace(
              'content="Mizuna"',
              'content="Mizuna Canary"'
            )
            .replace(
              'href="/manifest.json"',
              'href="/manifest-canary.json"'
            );
        },
        closeBundle() {
          if (!isCanary) return;
          const distOAuthPath = path.resolve(import.meta.dirname, 'dist/oauth-client-metadata.json');
          const canaryOrigin = 'https://mizuna-canary.blossomsarchive.com';
          const metadata = {
            client_id: `${canaryOrigin}/oauth-client-metadata.json`,
            client_name: 'Mizuna Canary',
            client_uri: canaryOrigin,
            redirect_uris: [`${canaryOrigin}/`],
            scope: 'atproto transition:generic',
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            token_endpoint_auth_method: 'none',
            application_type: 'web',
            dpop_bound_access_tokens: true,
          };
          fs.writeFileSync(distOAuthPath, JSON.stringify(metadata, null, 2) + '\n', 'utf-8');
        },
      },
    ],
    resolve: {
      conditions: mode === 'test' ? ['development', 'browser'] : [],
      dedupe: ['solid-js', '@solidjs/web', '@solidjs/signals'],
    },
    server: {
      port: 3000,
      host: true,
    },
    build: {
      target: 'esnext',
      cssMinify: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('dexie')) return 'vendor-db';
              if (id.includes('mfm-js')) return 'vendor-mfm';
              if (id.includes('solid-js') || id.includes('@solidjs')) return 'vendor-solid';
            }
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./tests/setupTests.ts'],
      deps: {
        optimizer: {
          client: {
            include: ['solid-js', '@solidjs/web', '@solidjs/testing-library'],
          },
        },
      },
      server: {
        deps: {
          inline: [/solid-js/, /@solidjs/],
        },
      },
    },
  };
});
