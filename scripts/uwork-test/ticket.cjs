'use strict';

const crypto = require('node:crypto');

const hash = value => crypto.createHash('sha256').update(value).digest('hex');
async function streamHash(stream) {
  const h = crypto.createHash('sha256');
  for await (const part of stream) h.update(part);
  return h.digest('hex');
}

// A GitHub draft may contain ciphertext only. Short-lived OSS bearer URLs are
// decrypted on the enrolled Mac, never written to the log or the source tree.
function encrypt(ticket, publicKey) {
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(ticket), 'utf8'), cipher.final()]);
  const wrapped = crypto.publicEncrypt({ key: publicKey, oaepHash: 'sha256' }, key);
  return Buffer.concat([wrapped, iv, cipher.getAuthTag(), body]);
}

function approve(envelope, privateKey, expected) {
  const length = privateKey.asymmetricKeyDetails.modulusLength / 8;
  const key = crypto.privateDecrypt({ key: privateKey, oaepHash: 'sha256' }, envelope.subarray(0, length));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, envelope.subarray(length, length + 12));
  decipher.setAuthTag(envelope.subarray(length + 12, length + 28));
  const data = Buffer.concat([decipher.update(envelope.subarray(length + 28)), decipher.final()]);
  const ticket = JSON.parse(data.toString('utf8'));
  // Anyone may encrypt to a public key. Authorize only the specific digest
  // independently confirmed by the local operator's authenticated GitHub CLI.
  if (ticket.sha256 !== expected.sha256 || ticket.commit !== expected.commit || ticket.version !== expected.version
    || !Number.isSafeInteger(ticket.expiresAt) || ticket.expiresAt <= Date.now() || ticket.expiresAt > Date.now() + 3600000) {
    throw new Error('Wrong draft, revision or expiry');
  }
  return JSON.stringify({ payload: data.toString('base64'), signature: crypto.sign('sha256', data, privateKey).toString('base64') });
}

module.exports = { encrypt, approve, hash, streamHash };
