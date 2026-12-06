import { describe, expect, test } from 'vitest';
import { certAccepted, navigationAllowed, requestAllowed } from './guards';

const HOST = '192.168.88.5';

describe('navigationAllowed', () => {
  test.each([
    `http://${HOST}/`,
    `https://${HOST}/`,
    `https://${HOST}:8443/login?x=1`,
    `http://${HOST}/a#b`,
  ])('host sama diizinkan: %s', (url) => {
    expect(navigationAllowed(url, HOST)).toBe(true);
  });

  test.each([
    'https://8.8.8.8/',
    `https://${HOST}.evil.com/`,
    'https://192.168.88.50/',
    'https://192.168.88.51/',
    `https://evil.com/?h=${HOST}`,
    `https://user@${HOST}.evil.com/`,
    `https://${HOST}@evil.com/`,
    'file:///C:/Windows/win.ini',
    'javascript:alert(1)',
    'app://qc/index.html',
    'ftp://192.168.88.5/',
    'data:text/html,<b>x</b>',
    'about:blank',
    'tidak sah',
    '',
  ])('selain itu ditolak: %s', (url) => {
    expect(navigationAllowed(url, HOST)).toBe(false);
  });
});

describe('requestAllowed', () => {
  test.each(['data:image/png;base64,AAAA', 'blob:https://192.168.88.5/abc', 'about:blank'])(
    'tanpa jaringan diizinkan: %s',
    (url) => {
      expect(requestAllowed(url, HOST)).toBe(true);
    },
  );

  test.each([`ws://${HOST}/socket`, `wss://${HOST}:8443/ws`, 'about:srcdoc'])(
    'WebSocket host sama dan srcdoc diizinkan: %s',
    (url) => {
      expect(requestAllowed(url, HOST)).toBe(true);
    },
  );

  test('host sama diizinkan, host lain ditolak', () => {
    expect(requestAllowed(`https://${HOST}/app.js`, HOST)).toBe(true);
    expect(requestAllowed(`http://${HOST}/img.png`, HOST)).toBe(true);
    expect(requestAllowed('https://8.8.8.8/', HOST)).toBe(false);
    expect(requestAllowed(`https://${HOST}.evil.com/x.js`, HOST)).toBe(false);
    expect(requestAllowed('wss://example.com/', HOST)).toBe(false);
    expect(requestAllowed('ws://8.8.8.8/socket', HOST)).toBe(false);
    expect(requestAllowed(`wss://${HOST}.evil.com/`, HOST)).toBe(false);
    expect(requestAllowed('file:///etc/passwd', HOST)).toBe(false);
    expect(requestAllowed('about:config', HOST)).toBe(false);
    expect(requestAllowed('', HOST)).toBe(false);
  });
});

describe('certAccepted', () => {
  test('hanya kesamaan persis', () => {
    expect(certAccepted(HOST, HOST)).toBe(true);
    expect(certAccepted('192.168.88.50', HOST)).toBe(false);
    expect(certAccepted(`${HOST}.evil.com`, HOST)).toBe(false);
    expect(certAccepted('', HOST)).toBe(false);
  });
});
