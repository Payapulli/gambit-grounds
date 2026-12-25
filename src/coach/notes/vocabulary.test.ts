import { describe, expect, it } from 'vitest'
import { isVocabularyWord, VOCABULARY, VOCABULARY_WORDS } from './vocabulary'
import { classifyWord, isNegationOrHedge } from './words'

/*
 * The closed note vocabulary (T-308, D46 word bands; review 2 of T-308). Every
 * plain word of a note must be in this list unless a band-checked word rule
 * consumed it, so the list itself must hold no word that could state an
 * evaluation, a frequency, a ranking, a negation or a hedge.
 */

/**
 * Known evaluation, ranking, frequency, negation and hedge words, including
 * every word of the phrases that leaked past the attempt-2 rules ("nowhere near
 * equal", "anything but equal", "falls short of equality", "out of reach",
 * "stops Black from equalising", "only looks equal", "isnt equal", "engine's
 * first choice", "the right move", "Black is behind", "hopeless", "in
 * trouble", "Few choose Bc4", "Many choose 3.Nge2", "classical reply",
 * "established choice"). None may ever be added to the vocabulary.
 */
const FORBIDDEN = [
  // attempt-2 leaks, word by word
  'nowhere', 'near', 'anything', 'but', 'falls', 'fall', 'short', 'out', 'reach', 'stops', 'stop', 'only', 'looks', 'look', 'isnt',
  "isn't", 'first', 'choice', 'right', 'behind', 'hopeless', 'trouble', 'few', 'choose', 'chooses', 'many', 'classical', 'established',
  // negation, modals, hedges, conditionals, degree
  'not', 'no', 'never', 'none', 'nothing', 'neither', 'nor', 'cannot', "can't", "doesn't", 'doesnt', 'dont', "don't", 'wont', 'aint',
  'hardly', 'barely', 'scarcely', 'without', 'can', 'could', 'may', 'might', 'would', 'should', 'must', 'will', 'shall', 'if', 'unless',
  'until', 'except', 'perhaps', 'maybe', 'possibly', 'probably', 'likely', 'seems', 'seem', 'appears', 'yet', 'still', 'just', 'even',
  'almost', 'nearly', 'far', 'so', 'too', 'very', 'quite', 'rather', 'somewhat', 'than', 'more', 'less', 'fewer', 'least', 'like',
  'fails', 'struggles', 'tries', 'try', 'manages', 'lacks', 'misses', 'avoids', 'prevents', 'denies', 'escapes', 'hopes',
  // evaluation and quality
  'ahead', 'better', 'worse', 'best', 'worst', 'good', 'bad', 'fine', 'great', 'nice', 'solid', 'sound', 'unsound', 'dubious', 'wrong',
  'correct', 'mistake', 'blunder', 'error', 'strong', 'weak', 'weakness', 'advantage', 'edge', 'plus', 'minus', 'superior', 'inferior',
  'comfortable', 'easy', 'hard', 'difficult', 'dangerous', 'risky', 'safe', 'unsafe', 'active', 'passive', 'sharp', 'initiative',
  'counterplay', 'compensation', 'drawback', 'up', 'down', 'level', 'balanced', 'same', 'top', 'second', 'third', 'last', 'option',
  'options', 'gain', 'gains', 'lead', 'leads', 'under', 'above', 'below', 'over', 'early', 'late', 'winning', 'losing', 'lost', 'won',
  'crushed', 'crushing', 'busted', 'decisive', 'forced', 'forcing', 'trap', 'refuted', 'equal', 'favours', 'prefers', 'likes', 'objectively',
  'clearly', 'slightly', 'big', 'main', 'most',
  // frequency and fashion
  'common', 'popular', 'often', 'usually', 'rarely', 'rare', 'seldom', 'sometimes', 'always', 'mostly', 'all', 'some', 'any', 'every',
  'several', 'most', 'standard', 'normal', 'typical', 'usual', 'regular', 'theory', 'book', 'mainline', 'modern', 'fashionable', 'original',
  'masters', 'players', 'everyone', 'nobody', 'widely', 'favourite', 'famous', 'known', 'well',
]

describe('the closed note vocabulary', () => {
  it('is lowercase ASCII letters only, without duplicates', () => {
    for (const w of VOCABULARY_WORDS) expect(w, w).toMatch(/^[a-z]+$/)
    expect(VOCABULARY.size).toBe(VOCABULARY_WORDS.length)
  })
  it('holds no negator, hedge, modal, comparative or attempt verb (isNegationOrHedge)', () => {
    expect(VOCABULARY_WORDS.filter((w) => isNegationOrHedge(w))).toEqual([])
  })
  it('holds no word the word rules classify (evaluation, absolute, frequency, phrase starter)', () => {
    expect(VOCABULARY_WORDS.filter((w) => classifyWord(w) !== null)).toEqual([])
  })
  it('holds none of the known evaluation, ranking, frequency, negation and hedge words (every attempt-2 leak included)', () => {
    expect(FORBIDDEN.filter((w) => isVocabularyWord(w.toLowerCase()))).toEqual([])
  })
  it('"X\'s" counts as X; other apostrophe forms and negative contractions are not listed', () => {
    expect(isVocabularyWord("black's")).toBe(true)
    expect(isVocabularyWord("opponent's")).toBe(true)
    for (const w of ["isn't", "doesn't", "can't", "won't", "it'd", "you'd"]) expect(isVocabularyWord(w), w).toBe(false)
  })
})
