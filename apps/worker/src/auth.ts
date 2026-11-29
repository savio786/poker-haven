/**
 * Minimal HS256 JWTs on WebCrypto (no dependencies).
 * Used for session tokens and for 30-second, single-use socket tickets.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function key(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export interface TokenClaims {
  sub: string;
  name: string;
  /** 'session', 'ws' (table socket), 'tws' (tournament socket) or 'oauth' (Google sign-in state) */
  typ: string;
  exp: number; // seconds
  tableId?: string;
  nonce?: string;
}

export async function signToken(claims: TokenClaims, secret: string): Promise<string> {
  const header = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64url(enc.encode(JSON.stringify(claims)));
  const sig = await crypto.subtle.sign('HMAC', await key(secret), enc.encode(`${header}.${body}`));
  return `${header}.${body}.${b64url(new Uint8Array(sig))}`;
}

/** Returns the claims, or null if the token is malformed, forged, expired or the wrong type. */
export async function verifyToken(token: string, secret: string, typ: string, nowSec = Math.floor(Date.now() / 1000)): Promise<TokenClaims | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts as [string, string, string];
  let ok = false;
  try {
    ok = await crypto.subtle.verify('HMAC', await key(secret), fromB64url(sig), enc.encode(`${header}.${body}`));
  } catch {
    return null;
  }
  if (!ok) return null;
  try {
    const claims = JSON.parse(dec.decode(fromB64url(body))) as TokenClaims;
    if (claims.typ !== typ || typeof claims.exp !== 'number' || claims.exp < nowSec) return null;
    if (typeof claims.sub !== 'string' || typeof claims.name !== 'string') return null;
    return claims;
  } catch {
    return null;
  }
}

/** HMAC of an IP address, so we can spot shared IPs without storing raw addresses. */
export async function hashIp(ip: string, secret: string): Promise<string> {
  const sig = await crypto.subtle.sign('HMAC', await key(secret), enc.encode(ip));
  return b64url(new Uint8Array(sig)).slice(0, 32);
}
