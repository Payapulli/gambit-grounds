/**
 * The closed vocabulary of coach notes (T-308, D46; review attempt 2 of T-308).
 *
 * Why closed: every rule that treats an unknown word as "no claim" leaks,
 * because English has unlimited synonyms for "not", "better", "popular"
 * ("nowhere near equal", "Black is in trouble", "Few choose Bc4"). So every
 * plain word of every note text must be in this list, or the note fails
 * (src/coach/notes/words.ts). Not checked against this list, because other
 * rules own them:
 * - tokens with a digit (squares, SAN moves, move numbers; the lint checks
 *   them) and castling (O-O, O-O-O);
 * - the D46 band-checked words and phrases (equal, slightly better, clearly
 *   better, big advantage, the win/lose/mate/refute words, best, forced,
 *   only (good) move, the frequency allowlist) and the fixed non-claim
 *   phrases "edge of", "top of", "main idea/plan/point/...": words.ts
 *   recognises and checks them; they are deliberately NOT in this list.
 * A word ending in "'s" is checked as its base ("Black's" -> "black"). Every
 * other apostrophe form must be listed whole, and no negative contraction is
 * listed, so "isn't" fails; "isnt" is simply unknown. Hyphens split tokens,
 * so "lo-sing" is checked as "lo" and "sing".
 *
 * RULES FOR THIS LIST (enforced by vocabulary.test.ts): lowercase ASCII
 * letters only; no word that words.ts classifies (evaluation, frequency,
 * absolute, phrase starters); no negator, hedge, modal or comparative; none of
 * the known synonyms in vocabulary.test.ts. Goal words (aim, plan, want) are
 * listed as plan vocabulary, but words.ts still rejects a band-checked word in
 * a sentence that holds one ("Black aims to equalise").
 *
 * Extending it is a reviewed change: add a word only if it carries no
 * evaluation, frequency, quality, negation or hedging meaning in ANY common
 * use; run vocabulary.test.ts.
 */
export const VOCABULARY_WORDS: readonly string[] = [
  // articles, pronouns, determiners
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'it', 'its', 'they', 'them', 'their', 'theirs', 'he', 'his', 'she', 'her',
  'we', 'our', 'us', 'which', 'who', 'whose', 'other', 'another', 'either', 'own',
  // sides and players of this game
  'white', 'black', 'you', 'your', 'yours', 'yourself', 'opponent', 'opponents', 'side', 'sides',
  // prepositions, conjunctions, linking words
  'and', 'or', 'of', 'to', 'in', 'into', 'on', 'onto', 'at', 'by', 'with', 'for', 'from', 'after', 'before', 'then', 'through',
  'along', 'across', 'against', 'around', 'toward', 'towards', 'via', 'between', 'under', 'above', 'below', 'because', 'as',
  'when', 'while', 'where', 'here', 'there', 'now', 'next', 'later', 'soon', 'early', 'again', 'also', 'too', 'together', 'both',
  'each', 'back', 'forward',
  // be / have
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'has', 'have', 'had',
  // counts written as words
  'one', 'two', 'three', 'four', 'five', 'six',
  // pieces
  'king', 'kings', 'queen', 'queens', 'rook', 'rooks', 'bishop', 'bishops', 'knight', 'knights', 'pawn', 'pawns', 'piece', 'pieces',
  'minor', 'major',
  // the board
  'square', 'squares', 'file', 'files', 'rank', 'ranks', 'diagonal', 'diagonals', 'centre', 'center', 'central', 'kingside',
  'queenside', 'wing', 'wings', 'flank', 'flanks', 'board', 'corner', 'long', 'light', 'dark', 'colour', 'color', 'half', 'open',
  'closed', 'doubled', 'isolated', 'passed', 'chain', 'structure', 'tension',
  // the game, the engine, the line
  'game', 'position', 'positions', 'engine', 'line', 'lines', 'variation', 'variations', 'move', 'moves', 'reply', 'replies',
  'continuation', 'gambit', 'opening', 'plan', 'plans', 'idea', 'ideas', 'aim', 'aims', 'goal', 'goals', 'purpose', 'point',
  'pressure', 'attack', 'attacks', 'attacker', 'attackers', 'defence', 'defense', 'defender', 'defenders', 'development',
  'castling', 'check', 'checks', 'threat', 'threats', 'target', 'targets', 'break', 'breaks', 'lever', 'push', 'pushes', 'trade',
  'trades', 'exchange', 'exchanges', 'sacrifice', 'sacrifices', 'fianchetto',
  // actions
  'play', 'plays', 'played', 'playing', 'moved', 'moving', 'develop', 'develops', 'developed', 'developing', 'castle', 'castles',
  'castled', 'attacked', 'attacking', 'defend', 'defends', 'defended', 'defending', 'guard', 'guards', 'guarded', 'guarding',
  'protect', 'protects', 'protected', 'support', 'supports', 'supported', 'supporting', 'pushed', 'pushing', 'take', 'takes',
  'took', 'taken', 'taking', 'capture', 'captures', 'captured', 'capturing', 'recapture', 'recaptures', 'recaptured', 'traded',
  'trading', 'exchanged', 'opens', 'opened', 'block', 'blocks', 'blocked', 'blocking', 'pin', 'pins', 'pinned', 'pinning', 'hit',
  'hits', 'eye', 'eyes', 'eyeing', 'targeted', 'threaten', 'threatens', 'threatened', 'answer', 'answers', 'answered', 'replied',
  'meet', 'meets', 'met', 'respond', 'responds', 'prepare', 'prepares', 'prepared', 'preparing', 'keep', 'keeps', 'kept', 'stay',
  'stays', 'stayed', 'stand', 'stands', 'sit', 'sits', 'go', 'goes', 'went', 'head', 'heads', 'land', 'lands', 'landed', 'come',
  'comes', 'follow', 'follows', 'followed', 'start', 'starts', 'put', 'puts', 'place', 'places', 'placed', 'bring', 'brings', 'get',
  'gets', 'give', 'gives', 'rate', 'rates', 'watch', 'retreat', 'retreats', 'jump', 'jumps', 'use', 'uses', 'control', 'controls',
  'controlled', 'occupy', 'occupies', 'occupied', 'leave', 'leaves', 'allow', 'allows', 'want', 'wants', 'sacrificed',
  'fianchettoes', 'fianchettoed', 'return', 'returns', 'challenge', 'challenges', 'chase', 'chases', 'cover', 'covers', 'reroute',
  'reroutes', 'link', 'links', 'connect', 'connects', 'connected', 'advance', 'advances', 'advanced', 'frees', 'quick',
  'quickly',
]

export const VOCABULARY: ReadonlySet<string> = new Set(VOCABULARY_WORDS)

/** Whether a lowercase word token (straight apostrophe) is in the vocabulary; "X's" counts as X. */
export function isVocabularyWord(lower: string): boolean {
  if (VOCABULARY.has(lower)) return true
  return lower.endsWith("'s") && VOCABULARY.has(lower.slice(0, -2))
}
