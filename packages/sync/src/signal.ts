import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import { sha256Hex } from '@shiori/core';

/**
 * Pairing codes carry a complete SDP (ICE gathering already finished), so no
 * signaling server is involved. They are secrets: never log them.
 */
export interface Signal {
  type: 'offer' | 'answer';
  sdp: string;
  /** Creation time in ms; codes expire after PAIRING_TTL_MS (SYNC-03). */
  at: number;
}

export const PAIRING_TTL_MS = 10 * 60 * 1000;
const PREFIX = 'SO1.';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export function encodeSignal(signal: Signal): string {
  return PREFIX + toBase64Url(deflateSync(strToU8(JSON.stringify(signal)), { level: 9 }));
}

export function decodeSignal(code: string, now = Date.now()): Signal {
  const trimmed = code.trim().replace(/\s+/g, '');
  const at = trimmed.indexOf(PREFIX);
  if (at < 0) throw new Error('ShiOriの接続コードではありません。');
  let signal: Signal;
  try {
    signal = JSON.parse(strFromU8(inflateSync(fromBase64Url(trimmed.slice(at + PREFIX.length))))) as Signal;
  } catch {
    throw new Error('接続コードを読み取れませんでした。コピー漏れがないか確認してください。');
  }
  if ((signal.type !== 'offer' && signal.type !== 'answer') || typeof signal.sdp !== 'string') {
    throw new Error('接続コードの形式が正しくありません。');
  }
  if (now - signal.at > PAIRING_TTL_MS) throw new Error('接続コードの有効期限（10分）が切れています。もう一度作成してください。');
  return signal;
}

export function fingerprints(sdp: string): string[] {
  return [...sdp.matchAll(/a=fingerprint:(\S+ \S+)/g)].map((m) => m[1].toUpperCase());
}

/**
 * Short code shown on both devices. It is derived from both DTLS certificate
 * fingerprints, so a matching code means each side is talking to the device
 * whose screen the user is looking at.
 */
export async function verificationCode(offerSdp: string, answerSdp: string): Promise<string> {
  const all = [...new Set([...fingerprints(offerSdp), ...fingerprints(answerSdp)])].sort();
  if (all.length < 2) throw new Error('接続情報に証明書の指紋がありません。');
  const hex = await sha256Hex(new TextEncoder().encode(all.join('|')));
  const digits = (parseInt(hex.slice(0, 12), 16) % 1_000_000).toString().padStart(6, '0');
  return `${digits.slice(0, 3)} ${digits.slice(3)}`;
}
