import { describe, expect, it } from 'vitest'
import { buildAcpPrompt } from './acp-content'
import type { ChatAttachmentReader } from '../chat-attachment-reader'

// Minimal valid 1x1 PNG bytes.
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
)

describe('buildAcpPrompt', () => {
  it('converts text, image, text attachment, and file attachment blocks', async () => {
    const reader: ChatAttachmentReader = {
      read: async (ref) => {
        if (ref.artifactId === 'img-1') return PNG
        return Buffer.from('hello world', 'utf8')
      },
      materialize: async (file) => `/tmp/mat/${file.name}`
    }

    const out = await buildAcpPrompt(
      [
        {
          type: 'attachment',
          attachment: {
            artifactId: 'img-1',
            name: 'shot.png',
            kind: 'image',
            mediaType: 'image/png',
            size: PNG.length
          }
        },
        {
          type: 'attachment',
          attachment: {
            artifactId: 'txt-1',
            name: 'notes.txt',
            kind: 'text',
            mediaType: 'text/plain',
            size: 11
          }
        },
        {
          type: 'attachment',
          attachment: {
            artifactId: 'bin-1',
            name: 'data.bin',
            kind: 'file',
            mediaType: 'application/octet-stream',
            size: 4
          }
        },
        { type: 'text', text: 'summarize' }
      ],
      reader
    )

    expect(out[0]).toEqual({
      type: 'image',
      data: PNG.toString('base64'),
      mimeType: 'image/png'
    })
    expect(out[1]).toEqual({
      type: 'resource',
      resource: {
        uri: 'file:///notes.txt',
        mimeType: 'text/plain',
        text: 'hello world'
      }
    })
    expect(out[2]).toEqual({
      type: 'text',
      text: 'Attached file "data.bin" at "/tmp/mat/data.bin"\n'
    })
    expect(out[3]).toEqual({ type: 'text', text: 'summarize' })
  })
})
