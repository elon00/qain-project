import test from 'node:test';
import assert from 'node:assert/strict';
import { ml_kem768, ml_kem1024 } from '@noble/post-quantum/ml-kem.js';
import { ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_256f } from '@noble/post-quantum/slh-dsa.js';
import { generatePqcKeypair, encapsAndEncryptPayload, decapsAndDecryptPayload,
  signWithDilithium, verifyDilithiumSignature, runPqcBenchmarks } from '../src/utils/pqcCrypto';
import { createQainDid, issueVerifiableCredential } from '../src/utils/didAuth';
import type { PqcAlgorithm } from '../src/types';

const flipByte = (hex: string) => (hex.startsWith('00') ? '01' : '00') + hex.slice(2);
for (const [algorithm, primitive] of [['ML-KEM-768', ml_kem768], ['ML-KEM-1024', ml_kem1024]] as const) {
  test(`${algorithm}: compatible key sizes and authenticated payload roundtrip`, () => {
    const pair = generatePqcKeypair(algorithm);
    assert.equal(pair.publicKey.length / 2, primitive.lengths.publicKey);
    assert.equal(pair.privateKey.length / 2, primitive.lengths.secretKey);
    const payload = 'PQC payload: \u03bb\ud83d\udd12';
    const encrypted = encapsAndEncryptPayload(payload, pair.publicKey, algorithm);
    const decrypted = decapsAndDecryptPayload(encrypted.ciphertext, pair.privateKey, encrypted.kemCiphertext);
    assert.equal(decrypted.success, true);
    assert.equal(decrypted.decryptedText, payload);
    assert.equal(decrypted.sharedSecretHash, encrypted.sharedSecretHash);
    const second = encapsAndEncryptPayload(payload, pair.publicKey, algorithm);
    assert.notEqual(second.ciphertext, encrypted.ciphertext);
  });
  test(`${algorithm}: tampered payload, KEM ciphertext and wrong recipient are rejected`, () => {
    const pair = generatePqcKeypair(algorithm);
    const other = generatePqcKeypair(algorithm);
    const encrypted = encapsAndEncryptPayload('private payload', pair.publicKey, algorithm);
    for (const result of [
      decapsAndDecryptPayload(flipByte(encrypted.ciphertext), pair.privateKey, encrypted.kemCiphertext),
      decapsAndDecryptPayload(encrypted.ciphertext, pair.privateKey, flipByte(encrypted.kemCiphertext)),
      decapsAndDecryptPayload(encrypted.ciphertext, other.privateKey, encrypted.kemCiphertext),
    ]) {
      assert.equal(result.success, false);
      assert.equal(result.decryptedText, '');
      assert.match(result.logs[0], /rejected/i);
    }
  });
}

for (const [algorithm, primitive] of [
  ['ML-DSA-65', ml_dsa65], ['ML-DSA-87', ml_dsa87], ['SPHINCS+-SHA256', slh_dsa_sha2_256f],
] as const) {
  test(`${algorithm}: signatures use the requested primitive and reject changed messages/keys`, () => {
    const pair = generatePqcKeypair(algorithm);
    assert.equal(pair.publicKey.length / 2, primitive.lengths.publicKey);
    assert.equal(pair.privateKey.length / 2, primitive.lengths.secretKey);
    const signed = signWithDilithium('signed claim', pair.privateKey, algorithm);
    assert.equal(signed.signature.length / 2, primitive.lengths.signature);
    assert.equal(verifyDilithiumSignature('signed claim', signed.signature, pair.publicKey).valid, true);
    assert.equal(verifyDilithiumSignature('changed claim', signed.signature, pair.publicKey).valid, false);
    assert.equal(verifyDilithiumSignature('signed claim', flipByte(signed.signature), pair.publicKey).valid, false);
    const other = generatePqcKeypair(algorithm);
    assert.equal(verifyDilithiumSignature('signed claim', signed.signature, other.publicKey).valid, false);
  });
}

test('malformed keys, mismatched algorithms and missing signing keys are rejected', () => {
  const kem = generatePqcKeypair('ML-KEM-768');
  const dsa = generatePqcKeypair('ML-DSA-65');
  for (const invalid of ['', '0', 'zz', 'ab00zz']) {
    assert.throws(() => signWithDilithium('claim', invalid));
    assert.equal(verifyDilithiumSignature('claim', '00', invalid).valid, false);
    assert.equal(decapsAndDecryptPayload('00', invalid, '00').success, false);
  }
  assert.throws(() => encapsAndEncryptPayload('payload', 'ab00zz'));
  assert.throws(() => encapsAndEncryptPayload('payload', kem.publicKey, 'ML-KEM-1024'));
  assert.throws(() => encapsAndEncryptPayload('payload', dsa.publicKey, 'ML-DSA-65'));
  assert.throws(() => signWithDilithium('claim', kem.privateKey, 'ML-KEM-768'));
  assert.throws(() => generatePqcKeypair('unknown' as PqcAlgorithm));
});

test('edge demo mode is explicit and cannot turn a malformed supplied key into a recipient', () => {
  assert.match(encapsAndEncryptPayload('demo', '').logs[0], /DEMO/);
  assert.throws(() => encapsAndEncryptPayload('demo', '11'));
});

test('DID callers retain both legacy exports and generate actual ML-DSA signatures', () => {
  const did = createQainDid('regression');
  assert.equal(did.verifiableCredentials[0].pqcProofSignature.length / 2, ml_dsa65.lengths.signature);
  const credential = issueVerifiableCredential('did:qain:issuer', did.id, 'TestCredential', { active: true });
  assert.equal(credential.pqcProofSignature.length / 2, ml_dsa65.lengths.signature);
});

test('benchmarks report measurements from real primitives', () => {
  const results = runPqcBenchmarks();
  assert.equal(results.length, 3);
  for (const result of results) {
    assert.ok(Number.isFinite(result.keyGenTimeMs) && result.keyGenTimeMs >= 0);
    assert.ok(result.publicKeySizeBytes > 0);
    assert.ok(result.cipherOrSigSizeBytes > 0);
  }
});
