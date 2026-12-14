import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import Pbf from 'pbf'
import { describe, expect, it } from 'vitest'
import { extensionIdFromManifestKey } from './extension-id'
import { verifyWebStoreCrx } from './web-store-crx'

const developer = generateKeyPairSync('rsa', { modulusLength: 2048 })
const publisher = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const developerKey = developer.publicKey.export({ format: 'der', type: 'spki' })
const publisherKey = publisher.publicKey.export({ format: 'der', type: 'spki' })
const extensionId = extensionIdFromManifestKey(developerKey.toString('base64'))
const publisherHash = createHash('sha256').update(publisherKey).digest('hex')
const archive = Buffer.from('synthetic archive bytes')

function fixture({ includePublisher = true, corruptPublisherSignature = false } = {}): Buffer {
  const data = new Pbf()
  data.writeBytesField(1, createHash('sha256').update(developerKey).digest().subarray(0, 16))
  const signedData = data.finish()
  const length = Buffer.alloc(4)
  length.writeUInt32LE(signedData.length)
  const signedBytes = Buffer.concat([Buffer.from('CRX3 SignedData\0'), length, signedData, archive])
  const header = new Pbf()

  function addProof(tag: number, publicKey: Buffer, privateKey: KeyObject, corrupt = false) {
    const proof = new Pbf()
    proof.writeBytesField(1, publicKey)
    const signature = sign('sha256', signedBytes, privateKey)
    if (corrupt) signature[0] ^= 1
    proof.writeBytesField(2, signature)
    header.writeBytesField(tag, proof.finish())
  }

  addProof(2, developerKey, developer.privateKey)
  if (includePublisher) addProof(3, publisherKey, publisher.privateKey, corruptPublisherSignature)
  header.writeBytesField(10000, signedData)
  const headerBytes = header.finish()
  const metadata = Buffer.alloc(12)
  metadata.write('Cr24')
  metadata.writeUInt32LE(3, 4)
  metadata.writeUInt32LE(headerBytes.length, 8)
  return Buffer.concat([metadata, headerBytes, archive])
}

describe('Chrome Web Store CRX3 verification', () => {
  it('authenticates the archive and returns the verified extension key', () => {
    expect(verifyWebStoreCrx(fixture(), extensionId, publisherHash)).toEqual({
      archive,
      manifestKey: developerKey.toString('base64')
    })
  })

  it('rejects a package with a different extension ID', () => {
    expect(() => verifyWebStoreCrx(fixture(), 'a'.repeat(32), publisherHash)).toThrow(
      /extension ID/
    )
  })

  it('requires the trusted publisher proof even with a valid developer signature', () => {
    expect(() =>
      verifyWebStoreCrx(fixture({ includePublisher: false }), extensionId, publisherHash)
    ).toThrow(/publisher/)
    expect(() => verifyWebStoreCrx(fixture(), extensionId)).toThrow(/publisher/)
  })

  it('rejects a corrupt publisher signature and changed archive bytes', () => {
    expect(() =>
      verifyWebStoreCrx(fixture({ corruptPublisherSignature: true }), extensionId, publisherHash)
    ).toThrow(/signature/)
    const modified = fixture()
    modified[modified.length - 1] ^= 1
    expect(() => verifyWebStoreCrx(modified, extensionId, publisherHash)).toThrow(/signature/)
  })

  it('rejects older formats and truncated headers', () => {
    const older = fixture()
    older.writeUInt32LE(2, 4)
    expect(() => verifyWebStoreCrx(older, extensionId, publisherHash)).toThrow(/CRX3/)
    expect(() => verifyWebStoreCrx(fixture().subarray(0, 20), extensionId, publisherHash)).toThrow(
      /header/
    )
  })
})
