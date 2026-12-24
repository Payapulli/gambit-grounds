import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { clampElo, DEFAULT_BOT_ELO, ENGINE_ELO_MAX, ENGINE_ELO_MIN, ENGINE_ELO_STEP } from './strength'
import { parseSpinOption } from './uci'

describe('bot ELO range for the slider', () => {
  it('matches the UCI_Elo range in the recorded engine handshake (fixtures/uci-handshake.txt)', () => {
    const text = readFileSync(fileURLToPath(new URL('./fixtures/uci-handshake.txt', import.meta.url)), 'utf8')
    const line = text.split(/\r?\n/).find((l) => l.startsWith('option name UCI_Elo '))
    expect(line).toBe('option name UCI_Elo type spin default 1320 min 1320 max 3190')
    const opt = parseSpinOption(line!)
    expect({ min: ENGINE_ELO_MIN, max: ENGINE_ELO_MAX }).toEqual({ min: opt?.min, max: opt?.max })
  })

  it('every slider step is a whole number inside the range; the default is inside it', () => {
    expect((ENGINE_ELO_MAX - ENGINE_ELO_MIN) % ENGINE_ELO_STEP).toBe(0)
    expect(clampElo(DEFAULT_BOT_ELO)).toBe(DEFAULT_BOT_ELO)
    expect(clampElo(ENGINE_ELO_MIN - 1)).toBe(ENGINE_ELO_MIN)
    expect(clampElo(ENGINE_ELO_MAX + 1)).toBe(ENGINE_ELO_MAX)
    expect(clampElo(Number.NaN)).toBe(DEFAULT_BOT_ELO)
  })
})
