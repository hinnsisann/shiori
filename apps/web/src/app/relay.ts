import type { Repo } from '@shiori/storage';

/**
 * The relay that lets one QR scan finish pairing and lets paired devices find each other again
 * (SPEC_EASE 01). It only carries connection details, and only encrypted: what it sees is
 * ciphertext and the address a request came from. Notes never pass through it — they still go
 * device to device over the encrypted WebRTC channel.
 */
const RELAY = 'https://ntfy.sh';
/** Messages older than this are ignored (connection details expire, SYNC-03). */
export const RELAY_TTL_MS = 10 * 60 * 1000;

const enc = new TextEncoder();
const dec = new TextDecoder();

export const b64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const fromB64u = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** What goes inside an encrypted relay message. */
export interface Envelope {
  kind: 'offer' | 'answer' | 'hello' | 'revoke';
  /** Sending device. */
  from: string;
  name: string;
  /** This device's public key, so the pair can agree on a secret only the two of them know. */
  pub?: JsonWebKey;
  /** The WebRTC offer or answer (an existing pairing code). */
  code?: string;
  /** Names one offer; its answer repeats it, so an answer to an older offer is never taken for the current one. */
  ref?: string;
  at: number;
}

export interface Channel {
  topic: string;
  key: CryptoKey;
}

async function aesKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function seal(key: CryptoKey, envelope: Envelope): Promise<string> {
  const iv = random(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, enc.encode(JSON.stringify(envelope))));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return b64u(out);
}

/** Anything that does not decrypt with the pair's key — noise, or someone else's — is null. */
async function open(key: CryptoKey, text: string): Promise<Envelope | null> {
  try {
    const bytes = fromB64u(text.trim());
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) as BufferSource }, key, bytes.slice(12) as BufferSource);
    const e = JSON.parse(dec.decode(plain)) as Envelope;
    return typeof e?.kind === 'string' && typeof e.from === 'string' && typeof e.at === 'number' ? e : null;
  } catch {
    return null;
  }
}

/** A fresh channel for one QR: a random topic and key, both only in the QR. */
export async function newQrChannel(): Promise<{ channel: Channel; secret: string }> {
  const topic = `shiori-${b64u(random(16))}`;
  const raw = random(32);
  return { channel: { topic, key: await aesKey(raw) }, secret: `${topic}.${b64u(raw)}` };
}

export async function qrChannel(secret: string): Promise<Channel> {
  const at = secret.lastIndexOf('.');
  if (at < 0) throw new Error('ShiOriの接続QRではありません。');
  const raw = fromB64u(secret.slice(at + 1));
  if (raw.length !== 32) throw new Error('ShiOriの接続QRではありません。');
  return { topic: secret.slice(0, at), key: await aesKey(raw) };
}

export async function publish(channel: Channel, envelope: Envelope): Promise<void> {
  const response = await fetch(`${RELAY}/${channel.topic}`, { method: 'POST', body: await seal(channel.key, envelope) }).catch(() => null);
  if (!response?.ok) throw new Error('接続の中継に届きませんでした。インターネットにつながっているか確認してください。');
}

/**
 * Listens on a channel; recent messages (within the TTL) are delivered too, so a device that
 * arrives a little later still sees the other's offer. Returns a function that stops listening.
 */
export function listen(channel: Channel, onMessage: (e: Envelope) => void, onError?: (message: string) => void): () => void {
  const since = Math.floor((Date.now() - RELAY_TTL_MS) / 1000);
  const source = new EventSource(`${RELAY}/${channel.topic}/sse?since=${since}`);
  const seen = new Set<string>();
  source.onmessage = (event) => {
    let data: { id?: string; event?: string; message?: string };
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }
    if (data.event !== 'message' || !data.message || (data.id && seen.has(data.id))) return;
    if (data.id) seen.add(data.id);
    void open(channel.key, data.message).then((e) => e && Date.now() - e.at < RELAY_TTL_MS && onMessage(e));
  };
  source.onerror = () => onError?.('接続の中継との通信が途切れています。自動で再試行します。');
  return () => source.close();
}

/* ---------- lasting pairings ---------- */

/** A device paired before; enough to find it again without another QR. */
export interface Pairing {
  peerId: string;
  peerName: string;
  peerPub: JsonWebKey;
  /** Whether this device showed the QR; that side makes the offers when reconnecting. */
  host: boolean;
  pairedAt: string;
}

/**
 * This device's ECDH key pair, made once and kept on this device only. A secret shared with a
 * paired device is derived from it, so a QR seen by someone else does not let them in later.
 */
async function deviceKey(repo: Repo): Promise<{ privateKey: CryptoKey; pub: JsonWebKey }> {
  const stored = await repo.getMeta<{ priv: JsonWebKey; pub: JsonWebKey }>('pairKey');
  if (stored) return { privateKey: await crypto.subtle.importKey('jwk', stored.priv, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']), pub: stored.pub };
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
  await repo.setMeta('pairKey', { priv, pub });
  return { privateKey: pair.privateKey, pub };
}

export async function myPublicKey(repo: Repo): Promise<JsonWebKey> {
  return (await deviceKey(repo)).pub;
}

/** The private channel of a pair: topic and key both derived from the shared secret. */
export async function pairChannel(repo: Repo, peerPub: JsonWebKey): Promise<Channel> {
  const { privateKey } = await deviceKey(repo);
  const other = await crypto.subtle.importKey('jwk', peerPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: other }, privateKey, 256));
  const hash = async (label: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...enc.encode(label), ...secret])));
  return { topic: `shiori-${b64u((await hash('topic')).slice(0, 18))}`, key: await aesKey(await hash('key')) };
}

export async function pairings(repo: Repo): Promise<Pairing[]> {
  return (await repo.getMeta<Pairing[]>('pairings')) ?? [];
}

export async function savePairing(repo: Repo, p: Pairing): Promise<void> {
  const list = (await pairings(repo)).filter((x) => x.peerId !== p.peerId);
  await repo.setMeta('pairings', [...list, p]);
}

export async function forgetPairing(repo: Repo, peerId: string): Promise<void> {
  await repo.setMeta('pairings', (await pairings(repo)).filter((x) => x.peerId !== peerId));
}
