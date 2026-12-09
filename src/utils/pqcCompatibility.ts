import { gcm } from '@noble/ciphers/aes';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha256.js';
import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils.js';
import { ml_kem768, ml_kem1024 } from '@noble/post-quantum/ml-kem.js';
import { ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_256f } from '@noble/post-quantum/slh-dsa.js';
import type { PqcAlgorithm, PqcBenchmarkResult, PqcKeypair } from '../types';

const keySchemes = {
  'ML-KEM-768': { primitive: ml_kem768, bits: 192, parameters: 'k = 3, n = 256 (Module-LWE q=3329)' },
  'ML-KEM-1024': { primitive: ml_kem1024, bits: 256, parameters: 'k = 4, n = 256 (Module-LWE q=3329)' },
  'ML-DSA-65': { primitive: ml_dsa65, bits: 192, parameters: '6 x 5 Module-LWE Matrix (q=8380417)' },
  'ML-DSA-87': { primitive: ml_dsa87, bits: 256, parameters: '8 x 7 Module-LWE Matrix (q=8380417)' },
  'SPHINCS+-SHA256': { primitive: slh_dsa_sha2_256f, bits: 256, parameters: 'SLH-DSA-SHA2-256f (FIPS 205)' },
} as const;

const signatureSchemes = {
  'ML-DSA-65': ml_dsa65,
  'ML-DSA-87': ml_dsa87,
  'SPHINCS+-SHA256': slh_dsa_sha2_256f,
} as const;

function decodeHex(value: string): Uint8Array {
  if (!/^(?:[0-9a-fA-F]{2})+$/.test(value)) {
    throw new Error('Expected a non-empty, even-length hexadecimal value.');
  }
  return hexToBytes(value);
}

function getKem(algorithm: PqcAlgorithm) {
  if (algorithm === 'ML-KEM-768') return ml_kem768;
  if (algorithm === 'ML-KEM-1024') return ml_kem1024;
  throw new Error('Payload encryption requires an ML-KEM keypair.');
}

function sessionKey(sharedSecret: Uint8Array, algorithm: string): Uint8Array {
  const encoder = new TextEncoder();
  return hkdf(sha256, sharedSecret, encoder.encode('qain-pqc-payload-v1'), encoder.encode(algorithm), 32);
}

export function generatePqcKeypair(algorithm: PqcAlgorithm = 'ML-KEM-768'): PqcKeypair {
  if (!Object.hasOwn(keySchemes, algorithm)) throw new Error(`Unsupported PQC algorithm: ${algorithm}`);
  const scheme = keySchemes[algorithm];
  const pair = scheme.primitive.keygen();
  const fingerprint = bytesToHex(sha256(pair.publicKey)).slice(0, 16).toUpperCase();
  return {
    id: `pqc-${algorithm.toLowerCase()}-${fingerprint.toLowerCase()}`,
    algorithm,
    publicKey: bytesToHex(pair.publicKey),
    privateKey: bytesToHex(pair.secretKey),
    fingerprint: `FIPS:${fingerprint}`,
    bitSecurity: scheme.bits,
    matrixDimensions: scheme.parameters,
    createdAt: new Date().toISOString(),
  };
}

export function encapsAndEncryptPayload(payload: string, publicKeyHex: string, algorithm: PqcAlgorithm = 'ML-KEM-768') {
  const kem = getKem(algorithm);
  const logs: string[] = [];
  // The edge-mesh demo has no recipient key. Keep that explicit demo mode
  // separate from malformed or mismatched caller-supplied keys.
  const publicKey = publicKeyHex === '' ? kem.keygen().publicKey : decodeHex(publicKeyHex);
  if (publicKeyHex === '') logs.push('[DEMO] Generated an ephemeral recipient key for the edge-mesh demonstration.');
  const encapsulated = kem.encapsulate(publicKey);
  const nonce = randomBytes(12);
  const encrypted = gcm(sessionKey(encapsulated.sharedSecret, algorithm), nonce, encapsulated.cipherText)
    .encrypt(new TextEncoder().encode(payload));
  const envelope = new Uint8Array(nonce.length + encrypted.length);
  envelope.set(nonce);
  envelope.set(encrypted, nonce.length);
  logs.push(`[${algorithm}] Encapsulated shared secret; encrypted payload with AES-256-GCM.`);
  return {
    ciphertext: bytesToHex(envelope),
    sharedSecretHash: bytesToHex(sha256(encapsulated.sharedSecret)).slice(0, 32),
    kemCiphertext: bytesToHex(encapsulated.cipherText),
    logs,
  };
}

export function decapsAndDecryptPayload(ciphertextHex: string, privateKeyHex: string, kemCiphertextHex: string) {
  try {
    const secretKey = decodeHex(privateKeyHex);
    const cipherText = decodeHex(kemCiphertextHex);
    const envelope = decodeHex(ciphertextHex);
    const algorithm = secretKey.length === ml_kem768.lengths.secretKey ? 'ML-KEM-768' : 'ML-KEM-1024';
    const kem = getKem(algorithm);
    if (secretKey.length !== kem.lengths.secretKey || cipherText.length !== kem.lengths.cipherText || envelope.length < 28) {
      throw new Error('Invalid ML-KEM key, KEM ciphertext, or encrypted payload size.');
    }
    const sharedSecret = kem.decapsulate(cipherText, secretKey);
    const plaintext = gcm(sessionKey(sharedSecret, algorithm), envelope.subarray(0, 12), cipherText)
      .decrypt(envelope.subarray(12));
    return {
      decryptedText: new TextDecoder().decode(plaintext),
      sharedSecretHash: bytesToHex(sha256(sharedSecret)).slice(0, 32),
      logs: [`[${algorithm}] Decapsulation and AES-256-GCM authentication succeeded.`],
      success: true,
    };
  } catch (error) {
    return {
      decryptedText: '',
      sharedSecretHash: '0'.repeat(32),
      logs: [`Decryption rejected: ${error instanceof Error ? error.message : String(error)}`],
      success: false,
    };
  }
}

// Historical name retained for existing UI and DID callers.
export function signWithDilithium(message: string, privateKeyHex: string, algorithm: PqcAlgorithm = 'ML-DSA-65') {
  if (!Object.hasOwn(signatureSchemes, algorithm)) throw new Error('Signing requires an ML-DSA or SLH-DSA keypair.');
  const signer = signatureSchemes[algorithm as keyof typeof signatureSchemes];
  const secretKey = decodeHex(privateKeyHex);
  const signature = signer.sign(new TextEncoder().encode(message), secretKey);
  return { signature: bytesToHex(signature), verificationHash: bytesToHex(sha256(signature)).slice(0, 32) };
}

export function verifyDilithiumSignature(message: string, signatureHex: string, publicKeyHex: string) {
  try {
    const signature = decodeHex(signatureHex);
    const publicKey = decodeHex(publicKeyHex);
    const match = Object.entries(signatureSchemes).find(([, signer]) =>
      signer.lengths.signature === signature.length && signer.lengths.publicKey === publicKey.length);
    if (!match) return { valid: false, details: 'Invalid signature or public key size.' };
    const [algorithm, signer] = match;
    const valid = signer.verify(signature, new TextEncoder().encode(message), publicKey);
    return { valid, details: valid ? `${algorithm} signature verified.` : `${algorithm} signature mismatch.` };
  } catch (error) {
    return { valid: false, details: `Verification rejected: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export function runPqcBenchmarks(): PqcBenchmarkResult[] {
  const message = new TextEncoder().encode('QAIN-PQC-BENCHMARK');
  const results: PqcBenchmarkResult[] = [];
  for (const algorithm of ['ML-KEM-768', 'ML-KEM-1024'] as const) {
    const kem = getKem(algorithm);
    const start = performance.now();
    const pair = kem.keygen();
    const generated = performance.now();
    const encapsulated = kem.encapsulate(pair.publicKey);
    const encrypted = performance.now();
    kem.decapsulate(encapsulated.cipherText, pair.secretKey);
    const decrypted = performance.now();
    results.push({ algorithm, type: 'KEM', keyGenTimeMs: generated - start,
      encapsulateTimeMs: encrypted - generated, decapsulateTimeMs: decrypted - encrypted,
      publicKeySizeBytes: pair.publicKey.length, cipherOrSigSizeBytes: encapsulated.cipherText.length,
      quantumSecurityBits: keySchemes[algorithm].bits });
  }
  const start = performance.now();
  const pair = ml_dsa65.keygen();
  const generated = performance.now();
  const signature = ml_dsa65.sign(message, pair.secretKey);
  const signed = performance.now();
  if (!ml_dsa65.verify(signature, message, pair.publicKey)) throw new Error('Benchmark signature verification failed.');
  results.push({ algorithm: 'ML-DSA-65', type: 'Signature', keyGenTimeMs: generated - start,
    signTimeMs: signed - generated, verifyTimeMs: performance.now() - signed,
    publicKeySizeBytes: pair.publicKey.length, cipherOrSigSizeBytes: signature.length, quantumSecurityBits: 192 });
  return results;
}
