import { createHash, createPublicKey, createVerify } from 'node:crypto'
import Pbf from 'pbf'
import { extensionIdFromManifestKey } from './extension-id'

// SHA-256 of Chromium's production Web Store publisher SPKI (crx_file/crx_verifier.cc).
// The store's test publisher key is deliberately excluded.
const STORE_PUBLISHER_KEY_HASH = '61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf'
const SIGNATURE_CONTEXT = Buffer.from('CRX3 SignedData\0')
const MAGIC = Buffer.from('Cr24')
const MAX_HEADER_BYTES = 1024 * 1024
const MAX_PROOFS = 16

interface Proof {
  kind: 'rsa' | 'ec'
  publicKey: Buffer
  signature: Uint8Array
}

function readBytes(pbf: Pbf): Uint8Array {
  if (pbf.type !== 2) throw new Error('Invalid CRX3 header field.')
  return pbf.readBytes()
}

function readMessage<T>(
  bytes: Uint8Array,
  initial: T,
  readField: (tag: number, data: T, pbf: Pbf) => void
): T {
  const reader = new Pbf(bytes)
  const data = reader.readFields(readField, initial, bytes.length)
  if (reader.pos !== bytes.length) throw new Error('Invalid CRX3 header length.')
  return data
}

function readProof(bytes: Uint8Array, kind: Proof['kind']): Proof {
  const fields: { publicKey?: Uint8Array; signature?: Uint8Array } = {}
  readMessage(bytes, fields, (tag, result, pbf) => {
    if (tag === 1) result.publicKey = readBytes(pbf)
    if (tag === 2) result.signature = readBytes(pbf)
  })
  if (!fields.publicKey?.length || !fields.signature?.length) {
    throw new Error('Incomplete CRX3 signature proof.')
  }
  return { kind, publicKey: Buffer.from(fields.publicKey), signature: fields.signature }
}

/** CRX3 proofs cover the exact signed-header and archive bytes. Extract only after both keys verify. */
export function verifyWebStoreCrx(
  crx: Buffer,
  expectedId: string,
  publisherHash = STORE_PUBLISHER_KEY_HASH
): { archive: Buffer; manifestKey: string } {
  if (crx.length < 12 || !crx.subarray(0, 4).equals(MAGIC) || crx.readUInt32LE(4) !== 3) {
    throw new Error('Expected a CRX3 package from the Chrome Web Store.')
  }
  const headerSize = crx.readUInt32LE(8)
  const archiveOffset = 12 + headerSize
  if (headerSize === 0 || headerSize > MAX_HEADER_BYTES || archiveOffset >= crx.length) {
    throw new Error('Invalid CRX3 header size.')
  }

  const header: { proofs: Proof[]; signedData?: Uint8Array } = { proofs: [] }
  readMessage(crx.subarray(12, archiveOffset), header, (tag, fields, pbf) => {
    if (tag === 2 || tag === 3) {
      if (fields.proofs.length === MAX_PROOFS) throw new Error('Too many CRX3 signature proofs.')
      fields.proofs.push(readProof(readBytes(pbf), tag === 2 ? 'rsa' : 'ec'))
    }
    if (tag === 10000) {
      if (fields.signedData) throw new Error('Duplicate CRX3 signed header.')
      fields.signedData = readBytes(pbf)
    }
  })
  const { signedData } = header
  if (!signedData) throw new Error('Missing CRX3 signed header.')

  const signedFields: { id?: Uint8Array } = {}
  readMessage(signedData, signedFields, (tag, fields, pbf) => {
    if (tag === 1) {
      if (fields.id) throw new Error('Duplicate CRX3 extension ID.')
      fields.id = readBytes(pbf)
    }
  })
  const signedId = signedFields.id
  if (signedId?.length !== 16) throw new Error('Invalid CRX3 extension ID.')

  const proofs = header.proofs.map((proof) => ({
    ...proof,
    keyHash: createHash('sha256').update(proof.publicKey).digest()
  }))
  const developer = proofs.find((proof) => proof.keyHash.subarray(0, 16).equals(signedId))
  const manifestKey = developer?.publicKey.toString('base64')
  if (!manifestKey || extensionIdFromManifestKey(manifestKey) !== expectedId) {
    throw new Error('The CRX3 extension ID does not match the requested extension.')
  }
  if (!proofs.some((proof) => proof.keyHash.toString('hex') === publisherHash)) {
    throw new Error('The CRX3 package is missing the Chrome Web Store publisher proof.')
  }

  const archive = crx.subarray(archiveOffset)
  const signedLength = Buffer.alloc(4)
  signedLength.writeUInt32LE(signedData.length)
  for (const proof of proofs) {
    const publicKey = createPublicKey({ key: proof.publicKey, format: 'der', type: 'spki' })
    if (
      publicKey.asymmetricKeyType !== proof.kind ||
      !createVerify('sha256')
        .update(SIGNATURE_CONTEXT)
        .update(signedLength)
        .update(signedData)
        .update(archive)
        .verify(publicKey, proof.signature)
    ) {
      throw new Error('Invalid Chrome Web Store package signature.')
    }
  }
  return { archive, manifestKey }
}
