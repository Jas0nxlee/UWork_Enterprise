'use strict';

const { createPublicKey } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const OSS = require('ali-oss');
const { encrypt, hash, streamHash } = require('./ticket.cjs');
const { installer, version, repo } = require('./draft.cjs');

async function mirror() {
  const env = process.env;
  const { UWORK_OSS_BUCKET: bucket, UWORK_OSS_ENDPOINT: endpoint, UWORK_OSS_REGION: region, UWORK_OSS_PREFIX: prefix } = env;
  if (env.GITHUB_REPOSITORY !== repo || env.GITHUB_REF !== 'refs/heads/main'
      || bucket !== 'uwork-enterprise-updates-bj' || endpoint !== 'https://oss-cn-beijing.aliyuncs.com'
      || region !== 'cn-beijing' || prefix !== 'uwork-enterprise/test/' || !/^[0-9a-f]{40}$/.test(env.GITHUB_SHA)
      || !/^20\d\d\.\d{1,2}\.\d{1,2}$/.test(version) || !env.ALIYUN_SECURITY_TOKEN) throw new Error('Invalid target');
  const recipient = createPublicKey({ key: Buffer.from(env.UWORK_TEST_RECIPIENT, 'base64'), type: 'spki', format: 'der' });
  if (recipient.asymmetricKeyType !== 'rsa' || recipient.asymmetricKeyDetails.modulusLength !== 3072) throw new Error('Invalid recipient');
  const client = new OSS({
    accessKeyId: env.ALIYUN_ACCESS_KEY_ID, accessKeySecret: env.ALIYUN_ACCESS_KEY_SECRET, stsToken: env.ALIYUN_SECURITY_TOKEN,
    endpoint, region: 'oss-' + region, bucket, authorizationV4: true, secure: true, timeout: 900000,
  });
  const file = path.join(env.RUNNER_TEMP, installer);
  const sha256 = await streamHash(fs.createReadStream(file));
  if (sha256 !== env.EXPECTED_SHA256) throw new Error('Draft hash mismatch');
  const commit = env.GITHUB_SHA;
  const size = fs.statSync(file).size;
  const json = Buffer.from(JSON.stringify({
    channel: 'test', product: 'io.github.jas0nxlee.uwork.enterprise', platform: 'darwin', arch: 'arm64',
    version, sha256, size, commit,
  }));
  const base = prefix + version + '/' + sha256;
  const imageKey = base + '.dmg';
  const manifestKey = base + '.json';
  const options = { headers: { 'Cache-Control': 'private, no-store' } };
  console.log('Copying verified draft', version, sha256, size);
  await client.put(imageKey, file, options);
  const image = await client.getStream(imageKey);
  if (await streamHash(image.stream) !== sha256) throw new Error('Unexpected OSS object digest');
  await client.put(manifestKey, json, { ...options, mime: 'application/json' });
  const manifestSha256 = hash(json);
  if (hash((await client.get(manifestKey)).content) !== manifestSha256) throw new Error('Unexpected OSS manifest digest');
  const expires = 2400;
  const ticket = {
    version, commit, sha256, manifestSha256, expiresAt: Date.now() + expires * 1000,
    manifestUrl: await client.signatureUrlV4('GET', expires, undefined, manifestKey),
    packageUrl: await client.signatureUrlV4('GET', expires, undefined, imageKey),
  };
  const response = await fetch(ticket.manifestUrl, { redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!response.ok || hash(Buffer.from(await response.arrayBuffer())) !== manifestSha256) throw new Error('Invalid ticket');
  fs.writeFileSync(env.INVITE_FILE, encrypt(ticket, recipient), { flag: 'wx', mode: 0o600 });
  console.log('Verified both private OSS objects and encrypted the invitation', manifestSha256);
}

mirror().catch(error => {
  // SDK errors may include signed URLs, HTTP headers and STS credentials.
  const code = /^[A-Za-z]{1,50}$/.test(error?.code) ? error.code : 'Unavailable';
  console.error('OSS copy or verification failed', Number(error?.status) || 0, code);
  process.exitCode = 1;
});
