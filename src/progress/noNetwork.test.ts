import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = import.meta.dirname

describe('src/progress has no network code', () => {
  it('non-test sources never mention fetch, XMLHttpRequest, WebSocket, sendBeacon or EventSource', () => {
    // Test files and the test-only helper are skipped so this file does not match itself.
    const files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && f !== 'testSupport.ts')
    expect(files.length).toBeGreaterThan(5)
    const pattern = /\bfetch\b|XMLHttpRequest|WebSocket|sendBeacon|EventSource/
    for (const f of files) {
      expect(pattern.test(readFileSync(join(dir, f), 'utf8')), f).toBe(false)
    }
  })
})
