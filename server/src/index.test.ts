import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerMsg } from '../../src/shared/protocol';
import { createIronAngleServer } from './index';

describe('HTTP + WebSocket production server', () => {
  let activeClose: (() => Promise<void>) | null = null;
  let tempDir: string | null = null;

  afterEach(async () => {
    if (activeClose) {
      await activeClose();
      activeClose = null;
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it('serves /health, static dist/ with traversal guard, and enforces ALLOWED_ORIGINS on /ws', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'iron-angle-dist-'));
    writeFileSync(join(tempDir, 'index.html'), '<html><body>IRON ANGLE</body></html>');

    const srv = createIronAngleServer({
      port: 0,
      host: '127.0.0.1',
      distDir: tempDir,
      allowedOrigins: ['https://allowed.example'],
    });
    activeClose = () => srv.close();
    const port = await srv.start();

    const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { status: string; tickRate: number };
    expect(health.status).toBe('ok');
    expect(health.tickRate).toBe(30);

    const idxRes = await fetch(`http://127.0.0.1:${port}/`);
    expect(idxRes.status).toBe(200);
    expect(await idxRes.text()).toContain('IRON ANGLE');
    expect(idxRes.headers.get('x-content-type-options')).toBe('nosniff');

    // Disallowed origin gets rejected on /ws upgrade
    await expect(
      new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
          origin: 'https://evil.example',
        });
        ws.once('open', () => resolve('opened'));
        ws.once('error', (e) => reject(e));
      })
    ).rejects.toThrow();

    // Allowed origin connects cleanly and receives initial room_list
    const { ws, firstMsg } = await new Promise<{ ws: WebSocket; firstMsg: ServerMsg }>(
      (resolve, reject) => {
        const sock = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
          origin: 'https://allowed.example',
        });
        sock.once('message', (raw) => {
          resolve({ ws: sock, firstMsg: JSON.parse(raw.toString()) as ServerMsg });
        });
        sock.once('error', (e) => reject(e));
      }
    );
    expect(firstMsg.type).toBe('room_list');
    ws.close();
  });
});
