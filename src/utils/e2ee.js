/**
 * End-to-End Encryption (AES-GCM 256-bit via Web Crypto API)
 * Encrypts private administrator messages in the browser BEFORE sending to the server.
 */

function toBase64(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

function fromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveRoomAesKey(roomKey) {
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(`UPS-MARKET-E2EE-ROOM::${roomKey}::UGANDA-PRISONS-2026`),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode(`ups-salt-${roomKey}`),
      iterations: 60000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptE2eeText(plainText, roomKey) {
  if (!window.crypto?.subtle) {
    return { encrypted: false, body_text: plainText, ciphertext: '', iv: '' };
  }
  const key = await deriveRoomAesKey(roomKey);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(plainText);
  const cipher = await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
  return {
    encrypted: true,
    body_text: '',
    ciphertext: toBase64(cipher),
    iv: toBase64(iv),
  };
}

export async function decryptE2eeText(ciphertext, iv, roomKey) {
  if (!ciphertext || !iv || !window.crypto?.subtle) return '[Encrypted Message]';
  try {
    const key = await deriveRoomAesKey(roomKey);
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(iv) },
      key,
      fromBase64(ciphertext)
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    return '[Unable to decrypt message]';
  }
}
