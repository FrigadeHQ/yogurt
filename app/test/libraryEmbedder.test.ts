import { describe, expect, it } from 'vitest'
import { createEmbedder, estimateEmbedTokens } from '../src/main/library/embedder'

describe('embedding oversized CJK text safely', () => {
  it('splits oversized Chinese text recursively and mean-pools into a unit vector without dropping tail text', async () => {
    const seen: string[] = []
    const embedder = createEmbedder({
      engine: {
        embed: async (_path, texts) => {
          for (const t of texts) {
            seen.push(t)
            if (estimateEmbedTokens(t) > 1600) throw new Error('Input exceeds context token limit')
          }
          return texts.map((t) => [t.includes('尾段验收') ? 1 : 0.2, 0.8, 0.3, 0.1])
        },
        unloadEmbed: async () => {},
      },
      modelPath: () => '/fake/embed.gguf',
      id: 'embed-test',
      dims: 4,
    })

    const hugeChinese = `${'青瓷杯包装抽检记录与仓库发运排期确认。'.repeat(120)}最后补充尾段验收结论。`
    const vectors = await embedder.docs([{ title: '季度包装复盘', text: hugeChinese }])
    expect(vectors).toBeDefined()
    expect(vectors!).toHaveLength(1)
    expect(seen.length).toBeGreaterThanOrEqual(2)
    expect(seen.some((t) => t.includes('尾段验收'))).toBe(true)

    const norm = Math.hypot(...vectors![0])
    expect(norm).toBeCloseTo(1, 3)
  })

  it('retries by splitting in half when the embedding backend rejects a chunk as too long', async () => {
    const calls: number[] = []
    const embedder = createEmbedder({
      engine: {
        embed: async (_path, texts) => {
          for (const t of texts) {
            calls.push(t.length)
            if (t.length > 300) throw new Error('input token length overflow')
          }
          return texts.map(() => [1, 0, 0, 0])
        },
        unloadEmbed: async () => {},
      },
      modelPath: () => '/fake/embed.gguf',
      id: 'embed-test',
      dims: 4,
    })

    const text = '这是一段用于触发后端长度报错后二分重试的中文测试文本。'.repeat(20)
    const vectors = await embedder.docs([{ title: '溢出测试', text }])
    expect(vectors).toHaveLength(1)
    expect(calls.some((n) => n > 300)).toBe(true)
    expect(calls.some((n) => n <= 300)).toBe(true)
  })
})
