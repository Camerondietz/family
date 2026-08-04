/*
 * crypto.js — Browser-side decryption. Must stay in sync with encrypt.py.
 *
 *   PBKDF2-HMAC-SHA256, 250,000 iterations, 32-byte key
 *   AES-256-GCM, 12-byte IV, 16-byte tag (appended to ciphertext)
 *
 * Everything happens locally via the Web Crypto API. The password is never
 * sent anywhere and is not stored.
 */
(function () {
  "use strict";

  const b64ToBytes = (b64) =>
    Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  async function deriveKey(password, salt, iterations) {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      "raw",
      enc.encode(password),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
  }

  /**
   * Decrypt a blob produced by encrypt.py.
   * @param {object} blob  { iter, salt, iv, ct } (all base64)
   * @param {string} password
   * @returns {Promise<any>} the parsed JSON data
   * @throws if the password is wrong or data is corrupt
   */
  async function decryptData(blob, password) {
    if (!blob || !blob.ct) throw new Error("No encrypted data provided.");
    const salt = b64ToBytes(blob.salt);
    const iv = b64ToBytes(blob.iv);
    const ct = b64ToBytes(blob.ct);
    const key = await deriveKey(password, salt, blob.iter || 250000);

    let plainBuf;
    try {
      plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
    } catch (e) {
      // GCM tag mismatch => wrong password (or tampered data)
      const err = new Error("Incorrect password.");
      err.code = "BAD_PASSWORD";
      throw err;
    }
    const text = new TextDecoder().decode(plainBuf);
    return JSON.parse(text);
  }

  window.FamilyCrypto = { decryptData };
})();
