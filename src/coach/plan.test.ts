import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import caroKannData from '../../data/ideas/caro-kann.json'
import kidData from '../../data/ideas/kings-indian.json'
import viennaData from '../../data/ideas/vienna.json'
import type { Analysis, Score } from '../engine/engine'
import { IDEAS_FILES, loadIdeas } from '../ideas/load'
import type { Idea } from '../ideas/schema'
import { reportMove } from '../openings/book'
import { bookInfoFromReport, type BookInfo } from './classify'
import { bookFeedback, moveFeedback, needsTopMoves, type FeedbackInput, type MoveFeedback } from './feedback'
import {
  isOffPlanCandidate,
  lossCp,
  matchingIdeas,
  OFF_PLAN_MIN_LOSS_CP,
  OFF_PLAN_TOP_N,
  offPlanSafetyRule,
  planTag,
  type PlanEngineData,
  type PlanTag,
} from './plan'
import { renderTemplate, type Sentence } from './templates'
import { cardSlots } from '../board/feedbackView'

/*
 * Plan tag tests (T-212). Positions are replayed from legal SAN with chess.js
 * along lines cited in the ideas data (Wikipedia permalinks in data/ideas).
 * The EXPECTED ideas (id, plan text, off-plan note, source URL) are read from
 * data/ideas/*.json, never written here. Engine scores, cp losses and top-3
 * lists are TEST DATA for the safety rule, not Stockfish output.
 */

const IDEAS = [
  ...(viennaData.ideas as unknown as Idea[]),
  ...(kidData.ideas as unknown as Idea[]),
  ...(caroKannData.ideas as unknown as Idea[]),
]
const idea = (id: string): Idea => {
  const i = IDEAS.find((x) => x.id === id)
  if (!i) throw new Error(`no idea ${id} in data/ideas`)
  return i
}

function fenAfter(sans: readonly string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

function afterOf(fen: string, san: string): string {
  const c = new Chess(fen)
  c.move(san)
  return c.fen()
}

// Lines as cited in data/ideas/kings-indian.json and vienna.json (example origins).
const KID_AVERBAKH = ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Be2', 'O-O', 'Bg5']
const KID_MDP_NC6 = ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5', 'O-O', 'Nc6', 'd5', 'Ne7', 'Ne1', 'Nd7', 'Nd3']
const KID_SAMISCH = ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'f3', 'O-O', 'Be3']
const VIENNA_GAMBIT = ['e4', 'e5', 'Nc3', 'Nc6']
const FALKBEER = ['e4', 'e5', 'Nc3', 'Nf6', 'f4']

const AVERBAKH = fenAfter(KID_AVERBAKH)
const MDP = fenAfter(KID_MDP_NC6)

/** Safety-rule engine data (TEST DATA). */
const eng = (loss: number | null, top: string[] | null): PlanEngineData => ({ lossCp: loss, topMoves: top })
const OUTSIDE = ['c5', 'Nbd7', 'h6'] // a top-3 list without e5 (test data)
const INSIDE = ['c5', 'e5', 'h6'] // a top-3 list with e5 (test data)

const STRONG = /against the plan|\bslow\b|should not|\bwrong\b|\bbad\b/i

function expectIdeaSentence(t: PlanTag, ideaId: string, supports: 'plan' | 'offPlan'): void {
  const i = idea(ideaId)
  expect(t.ideaId).toBe(ideaId)
  expect(t.sentence.provenance.kind).toBe('idea')
  expect(t.sentence.provenance.ref).toBe(ideaId)
  expect(t.sentence.provenance.source).toBe(t.source)
  expect(i.sources.filter((s) => s.supports === supports).map((s) => s.url)).toContain(t.source)
  expect(t.sentence.text).toBe(renderTemplate(t.sentence.templateId, t.sentence.inputs as never))
  // The plan text in the sentence is the idea's own (cited) text.
  expect(t.sentence.text).toContain(i.plan)
}

describe('runtime ideas data', () => {
  it('loads every file in data/ideas, validated', () => {
    const dir = fileURLToPath(new URL('../../data/ideas/', import.meta.url))
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
    expect(Object.keys(IDEAS_FILES).sort()).toEqual(files)
    expect(loadIdeas().map((i) => i.id).sort()).toEqual(IDEAS.map((i) => i.id).sort())
  })
})

describe('safety rule (OFF_PLAN_MIN_LOSS_CP / OFF_PLAN_TOP_N)', () => {
  it('constants are the M2 values: more than 30 cp, outside the top 3', () => {
    expect(OFF_PLAN_MIN_LOSS_CP).toBe(30)
    expect(OFF_PLAN_TOP_N).toBe(3)
  })

  it('29 cp and 30 cp below the best: never strong; 31 cp: strong (move outside the top 3)', () => {
    expect(offPlanSafetyRule('e5', eng(29, OUTSIDE))).toBe(false)
    expect(offPlanSafetyRule('e5', eng(30, OUTSIDE))).toBe(false)
    expect(offPlanSafetyRule('e5', eng(31, OUTSIDE))).toBe(true)
  })

  it('a top-3 move is never strong, however far below the best', () => {
    for (const top of [['e5', 'c5', 'h6'], ['c5', 'e5', 'h6'], ['c5', 'h6', 'e5']]) {
      expect(offPlanSafetyRule('e5', eng(31, top))).toBe(false)
      expect(offPlanSafetyRule('e5', eng(500, top))).toBe(false)
    }
    // 4th best is outside the top 3.
    expect(offPlanSafetyRule('e5', eng(31, ['c5', 'h6', 'Nbd7', 'e5']))).toBe(true)
    // SAN check marks do not matter.
    expect(offPlanSafetyRule('Qh5+', eng(100, ['Qh5', 'Nf3', 'd4']))).toBe(false)
  })

  it('unknown engine data never allows strong wording', () => {
    expect(offPlanSafetyRule('e5', null)).toBe(false)
    expect(offPlanSafetyRule('e5', eng(null, OUTSIDE))).toBe(false)
    expect(offPlanSafetyRule('e5', eng(200, null))).toBe(false)
    expect(offPlanSafetyRule('e5', eng(200, ['c5', 'h6']))).toBe(false) // fewer than 3 lines
  })

  it('in a covered position: 29/30 cp give the soft note, 31 cp the against note', () => {
    for (const loss of [29, 30]) {
      const t = planTag(AVERBAKH, 'e5', eng(loss, OUTSIDE))!
      expect(t.tag).toBe('neutral')
      expect(t.softened).toBe(true)
      expect(t.sentence.templateId).toBe('plan.neutral')
      expect(t.sentence.text).not.toMatch(STRONG)
    }
    const t = planTag(AVERBAKH, 'e5', eng(31, OUTSIDE))!
    expect(t.tag).toBe('against')
    expect(t.sentence.templateId).toBe('plan.against')
  })

  it('in a covered position: a top-3 off-plan move gets the soft note even 200 cp below the best', () => {
    const t = planTag(AVERBAKH, 'e5', eng(200, INSIDE))!
    expect(t.tag).toBe('neutral')
    expect(t.sentence.text).toMatch(/^Another common idea here is /)
    expect(t.sentence.text).not.toMatch(STRONG)
  })
})

describe('lossCp', () => {
  it('is the drop from the mover\'s view (White-view evaluations)', () => {
    expect(lossCp({ cp: 20 }, { cp: -11 }, 'w')).toBe(31)
    expect(lossCp({ cp: 20 }, { cp: 51 }, 'b')).toBe(31)
    expect(lossCp({ cp: 0 }, { mate: 3 }, 'b')).toBeGreaterThan(1000)
    expect(lossCp({ mate: 2 }, { cp: 900 }, 'w')).toBeGreaterThan(1000)
  })
})

// ---- tag and label are independent ------------------------------------------

function analysis(fen: string, score: Score, line: string[], depth = 18): Analysis {
  const c = new Chess(fen)
  const moves = line.map((s) => c.move(s))
  return { fen, score, bestMove: { uci: moves[0].lan, san: moves[0].san }, pv: moves.map((m) => m.san), depth }
}

const OFF_BOOK: BookInfo = { status: 'no-book-data', name: null, bookMoves: [] }

function feedbackFor(fen: string, san: string, beforeCp: number, afterCp: number, best: string, topMoves?: string[]): MoveFeedback {
  const input: FeedbackInput = {
    fenBefore: fen,
    playedSan: san,
    move: san,
    book: OFF_BOOK,
    before: analysis(fen, { cp: beforeCp }, [best]),
    after: analysis(afterOf(fen, san), { cp: afterCp }, [new Chess(afterOf(fen, san)).moves()[0]]),
    topMoves,
  }
  return moveFeedback(input)
}

describe('tag is independent of the engine label', () => {
  it('Good + Against the plan: a small win-chance drop is Good, 40 cp outside the top 3 is Against', () => {
    // Black to move; White view +20 -> +60 is a 40 cp loss for Black (test data).
    const fb = feedbackFor(AVERBAKH, 'e5', 20, 60, 'c5', OUTSIDE)
    expect(fb.kind === 'evaluated' && fb.label).toBe('good')
    expect(fb.plan?.tag).toBe('against')
    expectIdeaSentence(fb.plan!, 'kid-averbakh-c5', 'offPlan')
  })

  it('Inaccuracy + On plan: the on-plan move keeps its tag when the engine calls it an inaccuracy', () => {
    // +20 -> +100 for White: a win-chance drop in the Inaccuracy band (test data).
    const fb = feedbackFor(AVERBAKH, 'c5', 20, 100, 'Nbd7')
    expect(fb.kind === 'evaluated' && fb.label).toBe('inaccuracy')
    expect(fb.plan?.tag).toBe('on-plan')
    expectIdeaSentence(fb.plan!, 'kid-averbakh-c5', 'plan')
  })

  it('the same move gets the same tag whatever the label (on-plan needs no engine)', () => {
    const tags = [
      feedbackFor(AVERBAKH, 'c5', 20, 25, 'c5'),
      feedbackFor(AVERBAKH, 'c5', 20, 400, 'Nbd7'),
      bookFeedback('c5', { status: 'in-book', name: null, bookMoves: ['c5'] }, { fenBefore: AVERBAKH, move: 'c5' }),
    ].map((f) => f.plan?.tag)
    expect(tags).toEqual(['on-plan', 'on-plan', 'on-plan'])
  })
})

// ---- golden: expected ideas come from data/ideas ----------------------------

describe('golden plan tags (expected ideas from data/ideas)', () => {
  it("King's Indian structure (Mar del Plata, knight on d7): ...f5 shows the sourced kingside idea", () => {
    const t = planTag(MDP, 'f5', null)!
    expect(t.tag).toBe('on-plan')
    expectIdeaSentence(t, 'kid-mar-del-plata-black-kingside', 'plan')
    expect(t.sentence.text).toBe(`On plan: ${idea('kid-mar-del-plata-black-kingside').plan}`)
  })

  it("King's Indian structure: a move outside the idea's lists gets the soft note with the sourced idea", () => {
    const t = planTag(MDP, 'h6', eng(300, OUTSIDE))!
    expect(t.tag).toBe('neutral')
    expect(t.softened).toBe(false) // h6 is not in any off-plan list: never "against"
    // Only on-plan moves that are legal here are named (the knight is already on d7).
    expect(t.sentence.text).toBe(`Another common idea here is ...f5: ${idea('kid-mar-del-plata-black-kingside').plan}`)
    // With the knight still on f6 (blocking the f-pawn) only ...Nd7 is legal, so only it is named.
    const nf6 = fenAfter(KID_MDP_NC6.slice(0, -2))
    expect(planTag(nf6, 'h6', null)!.sentence.text).toBe(
      `Another common idea here is ...Nd7: ${idea('kid-mar-del-plata-black-kingside').plan}`,
    )
    expect(planTag(nf6, 'Nd7', null)!.tag).toBe('on-plan')
    expectIdeaSentence(t, 'kid-mar-del-plata-black-kingside', 'plan')
  })

  it('King\'s Indian Averbakh: ...c5 is on plan; ...e5 is "against" only per the safety rule', () => {
    const on = planTag(AVERBAKH, 'c5', null)!
    expect(on.tag).toBe('on-plan')
    expectIdeaSentence(on, 'kid-averbakh-c5', 'plan')

    const offIdea = idea('kid-averbakh-c5')
    const note = offIdea.offPlan.find((m) => m.san === 'e5')!.note!
    const strong = planTag(AVERBAKH, 'e5', eng(31, OUTSIDE))!
    expect(strong.tag).toBe('against')
    expect(strong.sentence.text).toBe(`Against the plan: ${offIdea.plan} ${note}`)
    expectIdeaSentence(strong, 'kid-averbakh-c5', 'offPlan')

    for (const e of [eng(30, OUTSIDE), eng(500, INSIDE), null]) {
      const soft = planTag(AVERBAKH, 'e5', e)!
      expect(soft.tag).toBe('neutral')
      expect(soft.sentence.text).toBe(`Another common idea here is ...c5: ${offIdea.plan}`)
      expect(soft.sentence.text).not.toContain(note)
      expect(soft.sentence.text).not.toMatch(STRONG)
    }
  })

  it("King's Indian Sämisch: 6...c5 is on plan; 6...e5 (not in onPlan: it failed the engine sanity check) gets the soft note", () => {
    const fen = fenAfter(KID_SAMISCH)
    const on = planTag(fen, 'c5', null)!
    expect(on.tag).toBe('on-plan')
    expectIdeaSentence(on, 'kid-samisch-black-breaks', 'plan')
    const soft = planTag(fen, 'e5', eng(63, OUTSIDE))!
    expect(soft.tag).toBe('neutral')
    expect(soft.softened).toBe(false)
    expect(soft.sentence.text).not.toMatch(STRONG)
  })

  it('Vienna Gambit line (2...Nc6 3.f4): shows its attacking idea, from the real book feedback', () => {
    const fen = fenAfter(VIENNA_GAMBIT)
    const book = bookInfoFromReport(reportMove(fen, 'f4'))!
    const fb = bookFeedback('f4', book, { fenBefore: fen, move: 'f4' })
    expect(fb.plan?.tag).toBe('on-plan')
    // The variation-specific idea wins over the general "delayed f4" idea.
    expectIdeaSentence(fb.plan!, 'vienna-gambit-nc6-f4', 'plan')
    expect(matchingIdeas(fen).map((i) => i.id)).toContain('vienna-delayed-f4')
    const slots = cardSlots(fb.sentences)
    expect(slots.idea?.text).toBe(`On plan: ${idea('vienna-gambit-nc6-f4').plan}`)
  })

  it('Vienna Falkbeer: 3...exf4 off-plan note is soft without engine data and uses the softened note when the rule holds', () => {
    const fen = fenAfter(FALKBEER)
    const i = idea('vienna-falkbeer-d5')
    expect(i.offPlan.find((m) => m.san === 'exf4')?.note).not.toMatch(/should not/i)
    expect(planTag(fen, 'exf4', null)!.sentence.text).toBe(`Another common idea here is ...d5: ${i.plan}`)
    const strong = planTag(fen, 'exf4', eng(31, ['d5', 'Nc6', 'd6']))!
    expect(strong.tag).toBe('against')
    expectIdeaSentence(strong, 'vienna-falkbeer-d5', 'offPlan')
  })
})

describe('no tag when no detector matches (negative)', () => {
  const cases: Array<[string, string[], string]> = [
    ['initial position, 1.e4', [], 'e4'],
    ['1.e4 e5, 2.Nf3 (no knight on c3)', ['e4', 'e5'], 'Nf3'],
    ['1.e4 e5, 2.Nc3 (the idea needs the knight already on c3)', ['e4', 'e5'], 'Nc3'],
    ['1.d4 Nf6 2.c4 e6, 3.Nc3 (not a King\'s Indian)', ['d4', 'Nf6', 'c4', 'e6'], 'Nc3'],
  ]
  for (const [name, line, san] of cases) {
    it(name, () => {
      const fen = fenAfter(line)
      expect(matchingIdeas(fen)).toEqual([])
      expect(planTag(fen, san, eng(500, OUTSIDE))).toBeNull()
      const fb = feedbackFor(fen, san, 20, 600, new Chess(fen).moves()[0], OUTSIDE)
      expect(fb.plan).toBeNull()
      expect(fb.sentences.some((s: Sentence) => s.provenance.kind === 'idea')).toBe(false)
      expect(cardSlots(fb.sentences).idea).toBeNull()
    })
  }
})

describe('needsTopMoves: the extra MultiPV search only for an off-plan move > 30 cp below the best', () => {
  const input = (san: string, beforeCp: number, afterCp: number): FeedbackInput => ({
    fenBefore: AVERBAKH,
    playedSan: san,
    move: san,
    book: OFF_BOOK,
    before: analysis(AVERBAKH, { cp: beforeCp }, ['c5']),
    after: analysis(afterOf(AVERBAKH, san), { cp: afterCp }, [new Chess(afterOf(AVERBAKH, san)).moves()[0]]),
  })
  it('off-plan and 31 cp below: yes; 30 cp: no; on-plan: no; book move: no', () => {
    expect(isOffPlanCandidate(AVERBAKH, 'e5')).toBe(true)
    expect(isOffPlanCandidate(AVERBAKH, 'c5')).toBe(false)
    expect(needsTopMoves(input('e5', 20, 51))).toBe(true)
    expect(needsTopMoves(input('e5', 20, 50))).toBe(false)
    expect(needsTopMoves(input('c5', 20, 400))).toBe(false)
    expect(needsTopMoves({ ...input('e5', 20, 400), book: { status: 'in-book', name: null, bookMoves: ['e5'] } })).toBe(false)
  })
})

describe('feedback card Idea slot', () => {
  it('the plan sentence is the last sentence, lands in the Idea slot and is part of the text', () => {
    const fb = feedbackFor(AVERBAKH, 'c5', 20, 25, 'c5')
    const last = fb.sentences[fb.sentences.length - 1]
    expect(last).toBe(fb.plan!.sentence)
    expect(cardSlots(fb.sentences).idea).toBe(last)
    expect(fb.text.endsWith(last.text)).toBe(true)
  })
})
