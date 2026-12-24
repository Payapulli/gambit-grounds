import { describe, expect, it } from 'vitest'
import { parseBotMode, parseEngineFault, TEST_PARAMS_ENABLED } from './testMode'

/*
 * T-203: the test-only URL parameters work in dev/unit tests (import.meta.env.DEV
 * is true under Vitest) and are ignored when disabled, as in a production build.
 * The production build itself is checked by e2e/production.spec.ts.
 */
describe('test-only URL parameters gating', () => {
  it('are enabled in the dev/test environment', () => {
    expect(TEST_PARAMS_ENABLED).toBe(true)
    expect(parseBotMode('?testBot=e5,Nc6')).toEqual({ kind: 'script', moves: ['e5', 'Nc6'], delayMs: 0 })
    expect(parseEngineFault('?testEngineFault=crash')).toEqual({ kind: 'crash', count: 1 })
  })

  it('?testBot is ignored when disabled: the real engine bot', () => {
    expect(parseBotMode('?testBot=e5,Nc6', false)).toEqual({ kind: 'engine' })
    expect(parseBotMode('?testBot=off', false)).toEqual({ kind: 'engine' })
    expect(parseBotMode('?testBot=e5&testBotDelayMs=500', false)).toEqual({ kind: 'engine' })
  })

  it('?testEngineFault is ignored when disabled: no injection', () => {
    expect(parseEngineFault('?testEngineFault=crash', false)).toBeNull()
    expect(parseEngineFault('?testEngineFault=hang&testEngineFaultCount=3', false)).toBeNull()
  })
})
