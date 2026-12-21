import { generateKeyPairSync, sign, X509Certificate } from 'node:crypto'

function derLen(length) {
  if (length < 0x80) return Buffer.from([length])
  const bytes = []
  let v = length
  while (v > 0) {
    bytes.unshift(v & 0xff)
    v >>= 8
  }
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

function derTag(tag, ...parts) {
  const body = Buffer.concat(parts)
  return Buffer.concat([Buffer.from([tag]), derLen(body.length), body])
}

const seq = (...parts) => derTag(0x30, ...parts)
const set = (...parts) => derTag(0x31, ...parts)
const ctx = (num, ...parts) => derTag(0xa0 | num, ...parts)
const int = (bytes) => {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  const needsZero = (buf[0] & 0x80) !== 0
  return derTag(0x02, needsZero ? Buffer.concat([Buffer.from([0]), buf]) : buf)
}
const oid = (dotted) => {
  const nums = dotted.split('.').map(Number)
  const out = [nums[0] * 40 + nums[1]]
  for (let i = 2; i < nums.length; i += 1) {
    let v = nums[i]
    const enc = [v & 0x7f]
    v >>= 7
    while (v > 0) {
      enc.unshift((v & 0x7f) | 0x80)
      v >>= 7
    }
    out.push(...enc)
  }
  return derTag(0x06, Buffer.from(out))
}
const utf8 = (text) => derTag(0x0c, Buffer.from(text, 'utf8'))
const octet = (buf) => derTag(0x04, buf)
const bitString = (buf) => derTag(0x03, Buffer.concat([Buffer.from([0]), buf]))
const bool = (value) => derTag(0x01, Buffer.from([value ? 0xff : 0x00]))
const genTime = (date) => {
  const pad = (n) => String(n).padStart(2, '0')
  const s = `${String(date.getUTCFullYear())}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  return derTag(0x18, Buffer.from(s, 'ascii'))
}
const rdn = (cn) => seq(set(seq(oid('2.5.4.3'), utf8(cn))))
const algEd25519 = () => seq(oid('1.3.101.112'))

function encodeSanExtension({ dns = [], ips = [] }) {
  const names = []
  for (const host of dns) {
    names.push(derTag(0x82, Buffer.from(host, 'ascii')))
  }
  for (const ip of ips) {
    const octets = ip.split('.').map(Number)
    names.push(derTag(0x87, Buffer.from(octets)))
  }
  return seq(oid('2.5.29.17'), octet(seq(...names)))
}

function encodeBasicConstraints(isCa) {
  return seq(oid('2.5.29.19'), bool(true), octet(seq(...(isCa ? [bool(true)] : []))))
}

function derToPem(der, label = 'CERTIFICATE') {
  const b64 = der.toString('base64')
  const lines = b64.match(/.{1,64}/g) ?? [b64]
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`
}

function buildCert({ subjectCn, issuerCn, publicKey, signerPrivateKey, serial, notBefore, notAfter, isCa, san }) {
  const spki = publicKey.export({ type: 'spki', format: 'der' })
  const extensions = [encodeBasicConstraints(isCa)]
  if (san) extensions.push(encodeSanExtension(san))
  const tbs = seq(
    ctx(0, int([2])), // v3
    int(Buffer.from([serial])),
    algEd25519(),
    rdn(issuerCn),
    seq(genTime(notBefore), genTime(notAfter)),
    rdn(subjectCn),
    spki,
    ctx(3, seq(...extensions)),
  )
  const signature = sign(null, tbs, signerPrivateKey)
  const certDer = seq(tbs, algEd25519(), bitString(signature))
  return derToPem(certDer)
}

export function generateTestCaAndLeaf({
  caCn = 'DSMatrix Test Root CA',
  leafCn = '127.0.0.1',
  dns = ['localhost'],
  ips = ['127.0.0.1'],
  notBefore = new Date(Date.now() - 3600_000),
  notAfter = new Date(Date.now() + 24 * 3600_000),
} = {}) {
  const caKeys = generateKeyPairSync('ed25519')
  const caCertPem = buildCert({
    subjectCn: caCn,
    issuerCn: caCn,
    publicKey: caKeys.publicKey,
    signerPrivateKey: caKeys.privateKey,
    serial: 1,
    notBefore: new Date(Date.now() - 3600_000),
    notAfter: new Date(Date.now() + 365 * 24 * 3600_000),
    isCa: true,
  })
  const leafKeys = generateKeyPairSync('ed25519')
  const leafCertPem = buildCert({
    subjectCn: leafCn,
    issuerCn: caCn,
    publicKey: leafKeys.publicKey,
    signerPrivateKey: caKeys.privateKey,
    serial: 2,
    notBefore,
    notAfter,
    isCa: false,
    san: { dns, ips },
  })
  return {
    caCertPem,
    caCert: new X509Certificate(caCertPem),
    caPrivateKey: caKeys.privateKey,
    leafCertPem,
    leafKeyPem: leafKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    leafCert: new X509Certificate(leafCertPem),
  }
}

export function generateTestThreeTierChain({
  caCn = 'DSMatrix Test Root CA',
  intermediateCn = 'DSMatrix Test Intermediate CA',
  leafCn = '127.0.0.1',
  dns = ['localhost'],
  ips = ['127.0.0.1'],
  intermediateIsCa = true,
  intermediateNotBefore = new Date(Date.now() - 3600_000),
  intermediateNotAfter = new Date(Date.now() + 30 * 24 * 3600_000),
  leafNotBefore = new Date(Date.now() - 3600_000),
  leafNotAfter = new Date(Date.now() + 24 * 3600_000),
} = {}) {
  const rootKeys = generateKeyPairSync('ed25519')
  const rootCertPem = buildCert({
    subjectCn: caCn,
    issuerCn: caCn,
    publicKey: rootKeys.publicKey,
    signerPrivateKey: rootKeys.privateKey,
    serial: 1,
    notBefore: new Date(Date.now() - 3600_000),
    notAfter: new Date(Date.now() + 365 * 24 * 3600_000),
    isCa: true,
  })
  const interKeys = generateKeyPairSync('ed25519')
  const intermediateCertPem = buildCert({
    subjectCn: intermediateCn,
    issuerCn: caCn,
    publicKey: interKeys.publicKey,
    signerPrivateKey: rootKeys.privateKey,
    serial: 2,
    notBefore: intermediateNotBefore,
    notAfter: intermediateNotAfter,
    isCa: intermediateIsCa,
  })
  const leafKeys = generateKeyPairSync('ed25519')
  const leafCertPem = buildCert({
    subjectCn: leafCn,
    issuerCn: intermediateCn,
    publicKey: leafKeys.publicKey,
    signerPrivateKey: interKeys.privateKey,
    serial: 3,
    notBefore: leafNotBefore,
    notAfter: leafNotAfter,
    isCa: false,
    san: { dns, ips },
  })
  return {
    rootCertPem,
    rootCert: new X509Certificate(rootCertPem),
    intermediateCertPem,
    intermediateCert: new X509Certificate(intermediateCertPem),
    leafCertPem,
    leafCert: new X509Certificate(leafCertPem),
    leafKeyPem: leafKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
}
