import type net from 'node:net';
import { PassThrough, Duplex } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { decryptMailSecret, encryptMailSecret, sendSmtpRaw } from '../src/services/mailer.js';

function createMockSmtpSocket(): net.Socket {
  const clientToServer = new PassThrough();
  const serverToClient = new PassThrough();

  const duplex = new Duplex({
    read() {},
    write(chunk, encoding, callback) {
      clientToServer.write(chunk, encoding, callback);
    },
    destroy(err, cb) {
      clientToServer.destroy();
      serverToClient.destroy();
      cb(err);
    },
  });

  serverToClient.on('data', (chunk) => duplex.push(chunk));
  serverToClient.on('end', () => duplex.push(null));

  // Add setTimeout stub expected by createLineReader
  const mockSocket = Object.assign(duplex, {
    setTimeout: () => duplex,
    _clientToServer: clientToServer,
    _serverToClient: serverToClient,
  });

  return mockSocket as unknown as net.Socket;
}

describe('SMTP mailer & encryption', () => {
  it('encrypts and decrypts SMTP secrets symmetrically', () => {
    const plain = 'HostingerAppPass!2026';
    const cipher = encryptMailSecret(plain);
    expect(cipher.startsWith('enc:v1:')).toBe(true);
    expect(cipher).not.toContain(plain);
    expect(decryptMailSecret(cipher)).toBe(plain);
    expect(decryptMailSecret('')).toBe('');
  });

  it('rejects control characters in SMTP header fields to prevent injection', async () => {
    await expect(
      sendSmtpRaw({
        host: '127.0.0.1',
        port: 2525,
        encryption: 'none',
        username: 'info@adarsha.jp',
        password: 'secret',
        fromAddress: 'info@adarsha.jp',
        fromName: 'Adarsha',
        to: 'victim@example.com\r\nBcc: evil@example.com',
        subject: 'Hello',
        html: '<p>Test</p>',
      }),
    ).rejects.toThrow(/Invalid control character/);
  });

  it('delivers an authenticated message over SMTP protocol', async () => {
    const transcript: string[] = [];
    let bodyBuf = '';
    const socket = createMockSmtpSocket();
    const { _clientToServer, _serverToClient } = socket as unknown as {
      _clientToServer: PassThrough;
      _serverToClient: PassThrough;
    };

    let inData = false;
    let buf = '';
    _clientToServer.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      while (true) {
        const idx = buf.indexOf('\r\n');
        if (idx === -1) break;
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            _serverToClient.write('250 2.0.0 Ok: queued\r\n');
          } else {
            bodyBuf += (line.startsWith('..') ? line.slice(1) : line) + '\n';
          }
          continue;
        }
        transcript.push(line);
        if (line.startsWith('EHLO ')) _serverToClient.write('250-mock.adarsha.local\r\n250 AUTH LOGIN\r\n');
        else if (line === 'AUTH LOGIN') _serverToClient.write('334 VXNlcm5hbWU6\r\n');
        else if (line === Buffer.from('info@adarsha.jp').toString('base64')) _serverToClient.write('334 UGFzc3dvcmQ6\r\n');
        else if (line === Buffer.from('my-smtp-secret').toString('base64')) _serverToClient.write('235 2.7.0 Authentication successful\r\n');
        else if (line.startsWith('MAIL FROM:')) _serverToClient.write('250 2.1.0 Ok\r\n');
        else if (line.startsWith('RCPT TO:')) _serverToClient.write('250 2.1.5 Ok\r\n');
        else if (line === 'DATA') {
          inData = true;
          _serverToClient.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (line === 'QUIT') {
          _serverToClient.write('221 Bye\r\n');
        }
      }
    });

    queueMicrotask(() => _serverToClient.write('220 mock.adarsha.local ESMTP ready\r\n'));

    await sendSmtpRaw({
      host: 'mock.adarsha.local',
      port: 465,
      encryption: 'none',
      username: 'info@adarsha.jp',
      password: 'my-smtp-secret',
      fromAddress: 'info@adarsha.jp',
      fromName: 'アダルサ (Adarsha)',
      replyTo: 'reply@adarsha.jp',
      to: 'guest@example.com',
      subject: '【アダルサ】テストメール',
      html: '<p>こんにちは</p>\n.dotline',
      socket,
    });

    expect(transcript).toContain('EHLO adarsha.jp');
    expect(transcript).toContain('AUTH LOGIN');
    expect(transcript).toContain('MAIL FROM:<info@adarsha.jp>');
    expect(transcript).toContain('RCPT TO:<guest@example.com>');
    expect(bodyBuf).toContain('To: <guest@example.com>');
    expect(bodyBuf).toContain('Reply-To: <reply@adarsha.jp>');
    expect(bodyBuf).toContain('.dotline');
    expect(bodyBuf).toContain('<p>こんにちは</p>');
  });
});
