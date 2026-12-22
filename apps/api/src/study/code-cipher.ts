import { KeyManagementServiceClient } from '@google-cloud/kms';

/** Encrypts the recoverable copy of a participant code. Lookups use the HMAC, never this. */
export interface CodeCipher {
  encrypt(plain: string): Promise<{ ciphertext: string; keyVersion: string }>;
  decrypt(ciphertext: string): Promise<string>;
}

/** Cloud KMS with `keyName` = `projects/P/locations/L/keyRings/R/cryptoKeys/K`. Rotated versions still decrypt. */
export function kmsCodeCipher(keyName: string, client = new KeyManagementServiceClient()): CodeCipher {
  return {
    async encrypt(plain) {
      const [res] = await client.encrypt({ name: keyName, plaintext: Buffer.from(plain) });
      return { ciphertext: Buffer.from(res.ciphertext as Uint8Array).toString('base64'), keyVersion: res.name! };
    },
    async decrypt(ciphertext) {
      const [res] = await client.decrypt({ name: keyName, ciphertext: Buffer.from(ciphertext, 'base64') });
      return Buffer.from(res.plaintext as Uint8Array).toString();
    },
  };
}
