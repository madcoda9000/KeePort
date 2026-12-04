import type * as KdbxWeb from 'kdbxweb';

/** The part of argon2-browser that KDBX needs. */
export interface Argon2Library {
  hash(options: {
    pass: Uint8Array;
    salt: Uint8Array;
    time: number;
    mem: number;
    hashLen: number;
    parallelism: number;
    type: number;
  }): Promise<{ hash: Uint8Array }>;
}

/** Unlocking KDBX files, shared by the web vault and the browser extension. */
export interface KdbxUnlock {
  /** Registers the browser Argon2 implementation once for KDBX operations. */
  ensureKdbxCrypto(): Promise<void>;
  /**
   * Unlocks KDBX bytes with a master password and an optional key file.
   * @param bytes - The encrypted KDBX bytes.
   * @param password - The master password, or an empty string for a key file only.
   * @param keyFileBytes - The KeePass key file contents, or null without a key file.
   */
  openKdbx(bytes: ArrayBuffer, password: string, keyFileBytes: ArrayBuffer | null): Promise<KdbxWeb.Kdbx>;
  /**
   * Tells whether an unlock failed because of a wrong master password or key file.
   * @param error - The caught error.
   */
  isWrongCredentials(error: unknown): boolean;
}

/**
 * Builds the unlock functions around the app's own copies of kdbxweb and argon2-browser. They are passed in instead of
 * imported, because the shared folder has no packages of its own (and Node tests could not resolve them).
 * @param kdbxweb - The kdbxweb module of the app.
 * @param argon2 - The bundled argon2-browser module of the app.
 */
export function createKdbxUnlock(kdbxweb: typeof KdbxWeb, argon2: Argon2Library): KdbxUnlock {
  let argon2Ready: Promise<void> | null = null;

  /** Registers the browser Argon2 implementation once. */
  function ensureKdbxCrypto(): Promise<void> {
    if (!argon2Ready) {
      argon2Ready = (/** Installs the Argon2 adapter into the KDBX crypto engine. */ async () => {
        /**
         * Maps KDBX Argon2 parameters to the browser library and returns the derived bytes.
         * @param password - The password bytes supplied by KDBX.
         * @param salt - The salt bytes from the KDBX key derivation settings.
         * @param memory - The Argon2 memory cost in KiB.
         * @param iterations - The number of Argon2 passes.
         * @param length - The requested output size in bytes.
         * @param parallelism - The number of Argon2 lanes.
         * @param type - The KDBX Argon2 variant used to select the browser implementation.
         */
        kdbxweb.CryptoEngine.setArgon2Impl(async (password, salt, memory, iterations, length, parallelism, type) => {
          const result = await argon2.hash({
            pass: new Uint8Array(password),
            salt: new Uint8Array(salt),
            time: iterations,
            mem: memory,
            hashLen: length,
            parallelism,
            type
          });
          return result.hash.slice().buffer as ArrayBuffer;
        });
      })();
    }
    return argon2Ready;
  }

  /**
   * Unlocks KDBX bytes; the password is only turned into derived credentials and neither it nor the key file is kept.
   * @param bytes - The encrypted KDBX bytes.
   * @param password - The master password, or an empty string for a key file only.
   * @param keyFileBytes - The KeePass key file contents, or null without a key file.
   */
  async function openKdbx(bytes: ArrayBuffer, password: string, keyFileBytes: ArrayBuffer | null): Promise<KdbxWeb.Kdbx> {
    await ensureKdbxCrypto();
    const credentials = new kdbxweb.KdbxCredentials(
      password ? kdbxweb.ProtectedValue.fromString(password) : null,
      keyFileBytes
    );
    await credentials.ready;
    return kdbxweb.Kdbx.load(bytes, credentials);
  }

  /**
   * Tells whether an unlock failed because of a wrong master password or key file.
   * @param error - The caught error.
   */
  function isWrongCredentials(error: unknown): boolean {
    return error instanceof kdbxweb.KdbxError && error.code === kdbxweb.Consts.ErrorCodes.InvalidKey;
  }

  return { ensureKdbxCrypto, openKdbx, isWrongCredentials };
}
