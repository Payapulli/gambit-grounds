/**
 * Drill controller (T-406, docs/milestones/M4-daily-lines.md sections 2 and 3,
 * D47 and its T-404/T-405/T-406 addenda).
 *
 * Owns one drill of one opening of the day's session: the board line, the
 * drill walker (daily.ts), judging (strength.ts judgeMove), saving every
 * attempt through the ProgressStore, and the end-of-drill scheduling and
 * rating updates. No React, no engine: the engine part of judging (the move
 * class and the explanation the app already produces) comes from an injected
 * `DrillJudge`, so unit tests use a fake one and the UI passes the real engine
 * (src/coach/drillFeedback.ts).
 *
 * Behaviour (documented in the D47 addendum T-406):
 * - START: the board starts at the standard initial position; the opening's
 *   `start` moves (OpeningConfig.start, which lead to the tree root) and every
 *   opponent reply are played automatically, the replies by the walker from
 *   the session's PRNG (attempt 0 follows the session plan). The Stockfish
 *   bot is never asked for a move.
 * - JUDGING: your move is legal-checked, then judged once the judge answers:
 *   correct = an accepted move of the item; otherwise playable or mistake by
 *   the engine's win-chance drop only (T-607, D51 addendum): an explorer book
 *   move (share >= 5 % at the item) or engine class book/good/inaccuracy =
 *   playable, engine class mistake/blunder = mistake. The engine top-3 rank
 *   only decides which moves the tree accepts and follows. A move the engine could not
 *   evaluate (class null) that is not accepted counts as `playable` (a
 *   repertoire miss, never called a mistake without an engine verdict). The
 *   board accepts no move while a move is being judged.
 * - CONTINUATION (T-609, supersedes T-601 "the line stops"; the T-406 silent
 *   swap stays gone): a correct move continues in its own branch (an accepted
 *   non-main move follows that branch, T-405). A playable move or a mistake
 *   STAYS on the board in phase 'correcting' while the card explains it (the
 *   correct moves, main first, and the other playable moves, alternatives.ts).
 *   `continueAfterMiss()` then TAKES IT BACK (visible: `takeBack`) and plays
 *   the item's main move as a 'correction' ply, not counted as your move; the
 *   line never continues from the wrong move and goes on to its end.
 * - END: after N of your moves (the plan's target length; the correction
 *   counts as the move of that item) or where the tree ends. One wrong move
 *   per item ends that item's chance: it keeps its Mistake/Playable result
 *   (once) and the remaining items are scored as usual.
 * - SAVING: every judged move is saved at once as an Attempt (openingId,
 *   itemKey, movePlayed SAN, expected = the item's accepted moves, or its
 *   main move when none is accepted, result, timestamp). Scheduling and
 *   ratings change only at drill END: each judged item gets
 *   scheduleAttempt(previous state, result, local date of the end) in move
 *   order; the opening rating gets ONE updateRating over the drill's items;
 *   finishDrill marks the opening finished; a DrillRecord (line, moves,
 *   rating before/after) is appended to the session. The OVERALL rating is
 *   updated once per session (D47 T-404 addendum), at the drill that
 *   completes the session, with the items of every drill recorded in the
 *   session pooled (updateOverallRating); (historic: drills after completion (practise
 *   again) change the opening rating but not the overall one.) A drill left
 *   unfinished keeps its saved attempts but schedules nothing.
 * - ONE LINE PER DAY (T-602, D50): the attempt index is always 0, so the
 *   replies are the session plan's and never re-rolled. Your judged moves are
 *   saved in the session (drillProgress) after every move; `begin` on an
 *   opening with saved moves replays them (no new attempts, no new scheduling)
 *   and resumes on the same board, or, for a finished opening, shows its stored
 *   result (`restored`). There is no practise again in the daily flow.
 * - RACES: a judge answer that arrives after the controller was disposed (the
 *   drill was left) is ignored: nothing is saved and the board is unchanged.
 */
import { Chess } from 'chess.js'
import type { MoveClass } from '../coach/classify'
import type { ProgressStore } from '../progress/store'
import type { AttemptResult, DailySession, DrillMoveRecord, DrillProgressMove, DrillRecord } from '../progress/types'
import { createDrillWalker, planDrillLength, type DrillWalker, type Rng } from './daily'
import { finishDrill, saveDrillProgress, startDrill, type Clock } from './dailySession'
import {
  initialRating,
  itemDifficulty,
  judgeMove,
  localDateString,
  maxReachWeight,
  RESULT_SCORE,
  scheduleAttempt,
  updateOverallRating,
  updateRating,
  uciToSan,
} from './strength'
import { otherPlayableMoves, type AlternativeMove } from './alternatives'
import { isExplorerBookMove } from './tree'
import type { Colour, LineItem, LineTree, RepertoireEngineRecord, TreeMove, UnusualBranch } from './types'

/** The move to judge, in the position before it. */
export interface JudgeRequest {
  /** Full FEN before your move. */
  fenBefore: string
  uci: string
  san: string
  /** The opponent's move just before yours (recapture detection), if any. */
  previous?: { to: string; captured?: string | null }
  /** The position's repertoire moves (SAN, main first): the panel shows them next to the engine's top 3 (T-706). */
  expected?: readonly string[]
}

/** The engine part of judging: the existing classification and the explanation the app already produces. */
export interface JudgeAnswer<D> {
  /** The move class (`classify`), or null when the engine could not evaluate the move. */
  engineClass: MoveClass | null
  /** The explanation shown on the card (opaque to the controller). */
  detail: D
}

export interface DrillJudge<D> {
  judge(req: JudgeRequest): Promise<JudgeAnswer<D>>
  /** Optional: analyse your position in advance while you think (called when your turn starts). */
  prefetch?(fen: string): void
}

/** Who put a ply on the board. */
export type PlyBy = 'start' | 'opponent' | 'you' | 'correction'

/** A move of yours that was taken back and the correct move played instead (T-609). */
export interface TakeBack {
  wrongSan: string
  correctSan: string
}

export interface DrillPly {
  san: string
  uci: string
  by: PlyBy
  /** Full FEN before and after the ply. */
  before: string
  after: string
}

/** One judged move of yours. */
export interface DrillMoveResult<D> {
  /** 1-based number of your move in this drill. */
  index: number
  item: LineItem
  /** Full FEN before your move. */
  fenBefore: string
  playedSan: string
  playedUci: string
  /** The item's accepted moves (or its main move when none is accepted), main first. */
  expected: string[]
  /** The move the drill continued with (yours, when correct); null when your move was missed (T-609: it is taken back). */
  continuedWith: string | null
  /** True when your move was not a repertoire move: it is shown, explained and then taken back (T-609; was "the line stops", T-601). */
  stopped: boolean
  /**
   * T-707: set (true) when your move was a correct engine move other than
   * Stockfish's main move past the end of the data: it counts as correct, is
   * taken back visibly and the line continues with `continuedWith` (the main move).
   */
  engineSwap?: true
  /** Other playable moves of the position (empty for a correct move), see alternatives.ts. */
  alternatives: AlternativeMove[]
  result: AttemptResult
  score: number
  engineClass: MoveClass | null
  difficulty: number
  detail: D
  timestamp: number
}

/** 'correcting': your missed move is on the board and the card explains it; `continueAfterMiss()` takes it back (T-609). */
export type DrillPhase = 'your-turn' | 'judging' | 'correcting' | 'done'

/** What drill end changed (for the summary and the review, T-407). */
export interface DrillSummary {
  record: DrillRecord
  /** Set only on the drill that completed the session. */
  overallChange: { before: number; after: number } | null
  sessionCompleted: boolean
}

export interface DrillOptions<D> {
  store: ProgressStore
  tree: LineTree
  judge: DrillJudge<D>
  clock: Clock
  /** Opponent-reply PRNG override for tests (default: the session's seeded stream of this attempt). */
  rng?: Rng
  /**
   * The opening's recorded engine data (data/repertoire/<id>.engine.json), for
   * the other playable moves after a miss. Without it only explorer moves are listed.
   */
  engine?: Pick<RepertoireEngineRecord, 'positions'>
  /**
   * The unusual-reply branch grafted into `tree` for today's line (T-662,
   * src/repertoire/unusualDrill.ts treeForPlan). Its items are scored like any
   * other; the drill reports when its reply was played (`unusualReply`).
   */
  unusual?: UnusualBranch | null
  /**
   * T-653 practice replay: plays the day's line again (same plan, attempt 0) but
   * writes NOTHING to the store: no attempts, no drill progress, no scheduling,
   * no ratings, no session changes. A reload drops it.
   */
  practice?: boolean
}

function uciOf(m: { from: string; to: string; promotion?: string }): string {
  return `${m.from}${m.to}${m.promotion ?? ''}`
}

/** Expected moves of an item as shown and saved: the accepted moves (main first), else (engineDisagrees) the main move. */
export function expectedMoves(item: LineItem): string[] {
  if (item.accepted.length === 0) return [item.main]
  return item.accepted.includes(item.main) ? [item.main, ...item.accepted.filter((s) => s !== item.main)] : [...item.accepted]
}

export class DrillController<D> {
  readonly openingId: string
  readonly colour: Colour
  readonly attempt: number
  readonly targetLength: number
  private readonly store: ProgressStore
  private readonly tree: LineTree
  private readonly judgeImpl: DrillJudge<D>
  private readonly clock: Clock
  private readonly walker: DrillWalker
  private readonly chess = new Chess()
  private readonly items: Map<string, LineItem>
  private readonly wMax: number
  private readonly engine: Pick<RepertoireEngineRecord, 'positions'> | null
  private readonly plies: DrillPly[] = []
  private readonly judged: DrillMoveResult<D>[] = []
  private phaseValue: DrillPhase = 'your-turn'
  private pendingMove: DrillPly | null = null
  private summaryValue: DrillSummary | null = null
  private disposed = false
  private restoring = false
  private restoredDone = false
  private takeBackValue: TakeBack | null = null
  private readonly takenBackAt = new Set<number>()
  private readonly unusualBranch: UnusualBranch | null
  private readonly unusualKeys: ReadonlySet<string>
  private unusualPlayed = false
  private outOfBookValue = false
  private version = 0
  private readonly listeners = new Set<() => void>()

  /**
   * Starts a drill of `openingId` in the STORED day's session (create it
   * first with dailySession.ts getOrCreateDailySession): takes the next
   * attempt index (startDrill persists the incremented counter), then plays
   * the start moves and the opponent's replies up to your first move.
   */
  static begin<D>(openingId: string, opts: DrillOptions<D>): DrillController<D> {
    if (opts.tree.opening.id !== openingId) throw new Error(`tree is ${opts.tree.opening.id}, not ${openingId}`)
    if (opts.practice) {
      const session = opts.store.getSession()
      if (!session?.plans[openingId]) throw new Error(`no planned line for ${openingId} in today's session`)
      return new DrillController(openingId, 0, session, opts, null)
    }
    const attempt = startDrill(opts.store, openingId)
    const session = opts.store.getSession() as DailySession
    return new DrillController(openingId, attempt, session, opts, session.drillProgress?.[openingId]?.moves ?? null)
  }

  /** True for a practice replay (T-653): nothing it does is stored. */
  readonly practice: boolean

  /** Practice result (T-653): set when a practice drill is over; never a rating change. */
  get practiceResult(): { right: number; total: number } | null {
    if (!this.practice || this.phaseValue !== 'done') return null
    return { right: this.judged.filter((r) => r.result === 'correct').length, total: this.judged.length }
  }

  /**
   * True for a drill rebuilt from the saved progress (T-602) that was already
   * finished: its result is shown again and nothing is scheduled or rated twice.
   */
  get restored(): boolean {
    return this.restoredDone
  }

  private constructor(openingId: string, attempt: number, session: DailySession, opts: DrillOptions<D>, saved: readonly DrillProgressMove[] | null) {
    this.openingId = openingId
    this.practice = opts.practice === true
    this.attempt = attempt
    this.store = opts.store
    this.tree = opts.tree
    this.judgeImpl = opts.judge
    this.clock = opts.clock
    this.colour = opts.tree.opening.colour
    this.walker = createDrillWalker(opts.tree, session, openingId, attempt, opts.rng)
    // The counter shows the walker's own limit: drillLength(N) = max(N, 8) for a book line, the plan's N for an
    // unusual-reply plan on its planned try (planDrillLength, T-707).
    this.targetLength = planDrillLength(opts.tree, session.plans[openingId], attempt)
    this.items = new Map(opts.tree.items.map((it) => [it.key, it]))
    this.wMax = maxReachWeight(opts.tree.items)
    this.engine = opts.engine ?? null
    this.unusualBranch = opts.unusual ?? null
    this.unusualKeys = new Set(this.unusualBranch?.steps.map((s) => s.key) ?? [])
    this.restoring = saved !== null && saved.length > 0
    for (const san of opts.tree.opening.start) this.push(san, 'start')
    this.runOpponent()
    if (saved && saved.length > 0) this.replay(saved)
    this.restoring = false
  }

  /**
   * Replays your saved moves (T-602): the replies are reproduced by the walker
   * (attempt 0, same plan and stream), the judgements by the saved engine
   * classes. Nothing is saved again. Stops at the first saved move that no
   * longer fits (e.g. the repertoire changed); the drill then continues from there.
   */
  private replay(saved: readonly DrillProgressMove[]): void {
    for (const m of saved) {
      if (this.phaseValue !== 'your-turn' || !this.walker.yourTurn) break
      const item = this.items.get(this.walker.key)
      if (!item) break
      const fenBefore = this.chess.fen()
      let san: string
      let res: DrillMoveResult<D>
      try {
        san = new Chess(fenBefore).move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] }).san
        res = this.record(item, fenBefore, m.uci, { engineClass: m.engineClass as MoveClass | null, detail: null as unknown as D })
      } catch {
        break
      }
      this.push(san, 'you')
      if (res.engineSwap) this.swapToEngineMain(res)
      if (!res.stopped) {
        this.runOpponent()
        continue
      }
      // A missed move: taken back when saved so (or when the opening is already finished, e.g. data
      // saved before T-609); otherwise it still awaits its correction.
      const finished = (this.store.getSession()?.completedOpenings ?? []).includes(this.openingId)
      if (m.takenBack || finished) this.takeBackAndCorrect(item)
      else {
        this.phaseValue = 'correcting'
        this.notify()
      }
    }
  }

  // ---- observation ------------------------------------------------------------

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getVersion(): number {
    return this.version
  }

  get phase(): DrillPhase {
    return this.phaseValue
  }

  /** The board position: after your move while it is judged, else the drill's current position. */
  get fen(): string {
    return this.pendingMove ? this.pendingMove.after : this.chess.fen()
  }

  /** Plies on the board from the initial position (the move being judged is not included). */
  get line(): readonly DrillPly[] {
    return this.plies
  }

  /** The move being judged, shown on the board until the verdict. */
  get pending(): DrillPly | null {
    return this.pendingMove
  }

  /** The last ply shown on the board (the pending one while judging). */
  get lastPly(): DrillPly | null {
    return this.pendingMove ?? this.plies[this.plies.length - 1] ?? null
  }

  /** Your judged moves so far, in order. */
  get results(): readonly DrillMoveResult<D>[] {
    return this.judged
  }

  get lastResult(): DrillMoveResult<D> | null {
    return this.judged[this.judged.length - 1] ?? null
  }

  /** Set once the drill is done. */
  get summary(): DrillSummary | null {
    return this.summaryValue
  }

  /**
   * True once the drill is over with fewer than 5 of your moves because the
   * book data (the line tree) ends there, not because the target length was
   * reached (daily.ts DrillWalker.endedShort, D54). The end card says so.
   */
  get bookEnded(): boolean {
    return this.phaseValue === 'done' && this.walker.endedShort
  }

  /**
   * T-707: true once the line has passed the end of the explorer data, so the
   * next moves are Stockfish's choices, not theory (the drill shows "Out of
   * book: Stockfish's line"). It stays true for the rest of the drill.
   */
  get outOfBook(): boolean {
    return this.outOfBookValue || this.walker.node?.engine === true
  }

  /** The unusual branch of this drill once the opponent has played its unusual reply, else null (T-662). */
  get unusualReply(): UnusualBranch | null {
    return this.unusualPlayed ? this.unusualBranch : null
  }

  /** True when the position item `key` belongs to the unusual punishing line. */
  isUnusualItem(key: string): boolean {
    return this.unusualKeys.has(key)
  }

  /** Your moves played (judged) so far. */
  get yourMoves(): number {
    return this.judged.length
  }

  // ---- actions ----------------------------------------------------------------

  /**
   * Your move (UCI, e.g. "g1f3"; a promotion needs its piece letter). Returns
   * the judged result, or null when no move may be played now, the move is
   * illegal, or the drill was left while it was judged.
   */
  async play(uci: string): Promise<DrillMoveResult<D> | null> {
    if (this.disposed || this.phaseValue !== 'your-turn' || !this.walker.yourTurn) return null
    const item = this.items.get(this.walker.key)
    if (!item) throw new Error(`your position ${this.walker.key} is not a line item`)
    const fenBefore = this.chess.fen()
    const probe = new Chess(fenBefore)
    let san: string
    try {
      san = probe.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san
    } catch {
      return null
    }
    const prev = this.plies[this.plies.length - 1]
    this.pendingMove = { san, uci, by: 'you', before: fenBefore, after: probe.fen() }
    this.phaseValue = 'judging'
    this.notify()
    let answer: JudgeAnswer<D> | null = null
    let failed = false
    try {
      answer = await this.judgeImpl.judge({ fenBefore, uci, san, previous: prev ? previousOf(prev) : undefined, expected: expectedMoves(item) })
    } catch {
      failed = true
    }
    if (this.disposed) return null
    let res: DrillMoveResult<D>
    try {
      res = this.record(item, fenBefore, uci, failed || !answer ? null : answer)
    } catch (e) {
      // Nothing was recorded and the walker did not move: back to your turn so the move can be retried (T-416).
      this.pendingMove = null
      this.phaseValue = 'your-turn'
      this.notify()
      throw e
    }
    this.pendingMove = null
    // Your move stays on the board either way (T-601).
    this.push(san, 'you')
    this.takeBackValue = null
    if (res.engineSwap) this.swapToEngineMain(res)
    if (res.stopped) {
      this.phaseValue = 'correcting'
      this.notify()
    } else this.runOpponent()
    return res
  }

  /** The visible label of the last correction (T-609), until your next move. */
  get takeBack(): TakeBack | null {
    return this.takeBackValue
  }

  /** The move the correction will play (the item's main move) while in phase 'correcting'. */
  get correctionSan(): string | null {
    const r = this.lastResult
    return this.phaseValue === 'correcting' && r ? r.item.main : null
  }

  /**
   * Continue after a missed move (T-609): takes your move back (it leaves the
   * board, labelled by `takeBack`), plays the item's main move for you (not
   * counted as your move) and the opponent replies; the line goes on.
   */
  continueAfterMiss(): void {
    if (this.disposed || this.phaseValue !== 'correcting') return
    const r = this.lastResult
    if (!r) return
    this.takeBackAndCorrect(r.item)
  }

  /** Your judged moves as saved for a reload, with the taken-back flags (T-609). */
  private progressMoves(): DrillProgressMove[] {
    return this.judged.map((r, i) => {
      const m: DrillProgressMove = { uci: r.playedUci, engineClass: r.engineClass as string | null }
      if (this.takenBackAt.has(i)) m.takenBack = true
      return m
    })
  }

  /**
   * T-707: your correct engine move (not Stockfish's main move) leaves the board, labelled by `takeBack`,
   * and the main move the walker already followed is played as a 'correction' ply. The result stays correct.
   */
  private swapToEngineMain(res: DrillMoveResult<D>): void {
    const yours = this.plies.pop()
    if (yours) this.chess.undo()
    const main = res.continuedWith as string
    this.push(main, 'correction')
    this.takeBackValue = { wrongSan: yours?.san ?? res.playedSan, correctSan: main }
  }

  private takeBackAndCorrect(item: LineItem): void {
    const wrong = this.plies.pop()
    if (wrong) this.chess.undo()
    this.takenBackAt.add(this.judged.length - 1)
    if (!this.restoring && !this.practice) saveDrillProgress(this.store, this.openingId, this.progressMoves())
    const edge = this.walker.playYourMove(item.main)
    if (edge === null) {
      // Cannot happen (every item's main move is an edge); end the drill rather than leave it stuck.
      this.stop()
      return
    }
    this.push(edge.san, 'correction')
    this.takeBackValue = { wrongSan: wrong?.san ?? '', correctSan: edge.san }
    this.runOpponent()
  }

  /**
   * True when the drill is over but its end bookkeeping (scheduling, ratings,
   * session) failed and was rolled back (the store transaction writes
   * nothing on a throw); retryFinish() runs it again (T-416).
   */
  get finishPending(): boolean {
    return !this.practice && !this.disposed && this.phaseValue === 'done' && this.summaryValue === null
  }

  /** Runs the failed drill-end bookkeeping again (see finishPending); a no-op otherwise. */
  retryFinish(): void {
    if (!this.finishPending) return
    this.finish()
    this.notify()
  }

  /** Leave the drill: later judge answers are ignored. */
  dispose(): void {
    this.disposed = true
    this.listeners.clear()
  }

  // ---- internals ----------------------------------------------------------------

  /**
   * Judges and saves your move and moves the walker on; returns the result
   * after pushing it to `judged`. A throw happens before the walker moves or
   * the attempt is saved (the store's writes never throw, T-415).
   */
  private record(item: LineItem, fenBefore: string, uci: string, answer: JudgeAnswer<D> | null): DrillMoveResult<D> {
    // An unusual-line item (T-662) or an engine-continuation item (T-707) is never shown as "book": the
    // engine verdict counts as a good move.
    const rawClass = answer ? answer.engineClass : null
    const engineClass = rawClass === 'book' && (this.unusualKeys.has(item.key) || item.engine === true) ? 'good' : rawClass
    const playedSan = uciToSan(item.fen, uci)
    // T-607: an explorer book move (share >= 5 % at the item) is playable whatever the engine class.
    const explorerBook = isExplorerBookMove(this.tree.nodes[item.key], playedSan)
    // Not evaluated: never a mistake without an engine verdict (see header).
    const j = judgeMove(item, uci, engineClass ?? 'good', explorerBook)
    const expected = expectedMoves(item)
    const timestamp = this.clock().getTime()
    // A missed move stops the line; its alternatives come from recorded data only (T-601).
    const alternatives =
      j.result === 'correct'
        ? []
        : otherPlayableMoves({
            correct: expected,
            played: j.playedSan,
            candidates: this.tree.nodes[item.key]?.candidates ?? [],
            engine: this.engine?.positions[item.key] ?? null,
          })
    // Continue only after a correct move, in its own branch. playYourMove returns null
    // without moving the walker; every accepted move is an edge of the tree.
    let edge: TreeMove | null = null
    let engineSwap = false
    if (j.result === 'correct') {
      edge = this.walker.playYourMove(uci)
      // T-707: past the end of the data only Stockfish's main move is an edge; another accepted engine move
      // (top 3 within 50 cp) counts as correct, is taken back visibly and the line follows the main move.
      if (edge === null && item.engine === true) {
        edge = this.walker.playYourMove(item.main)
        engineSwap = edge !== null
      }
      if (edge === null) throw new Error(`accepted move ${j.playedSan} is not an edge of ${item.key}`)
    }
    const res: DrillMoveResult<D> = {
      index: this.judged.length + 1,
      item,
      fenBefore,
      playedSan: j.playedSan,
      playedUci: uci,
      expected,
      continuedWith: edge ? edge.san : null,
      stopped: edge === null,
      ...(engineSwap ? { engineSwap: true as const } : {}),
      alternatives,
      result: j.result,
      score: j.score,
      engineClass,
      difficulty: itemDifficulty(item.moveNumber, item.w, this.wMax),
      detail: (answer?.detail ?? null) as D,
      timestamp,
    }
    if (!this.restoring && !this.practice) {
      // The attempt and your move list are saved together, after every move (T-602).
      this.store.transaction(() => {
        this.store.addAttempt({
          openingId: this.openingId,
          itemKey: item.key,
          movePlayed: j.playedSan,
          expected,
          result: j.result,
          timestamp,
        })
        saveDrillProgress(this.store, this.openingId, [...this.progressMoves(), { uci, engineClass: engineClass as string | null }])
      })
    }
    this.judged.push(res)
    return res
  }

  private notify(): void {
    if (this.walker.node?.engine === true) this.outOfBookValue = true
    this.version++
    for (const l of [...this.listeners]) l()
  }

  private push(san: string, by: PlyBy): void {
    const before = this.chess.fen()
    const m = this.chess.move(san)
    this.plies.push({ san: m.san, uci: uciOf(m), by, before, after: this.chess.fen() })
  }

  /** Plays the opponent's replies until it is your turn or the drill is over. */
  private runOpponent(): void {
    while (this.walker.opponentToMove) {
      const reply = this.walker.opponentReply()
      if (!reply) break
      this.push(reply.san, 'opponent')
      if (this.unusualBranch && reply.to === this.unusualBranch.to) this.unusualPlayed = true
    }
    if (this.walker.yourTurn) {
      this.phaseValue = 'your-turn'
      this.judgeImpl.prefetch?.(this.chess.fen())
    } else {
      this.phaseValue = 'done'
      this.finish()
    }
    this.notify()
  }

  /** The line stopped at your missed move: the drill ends now, nothing more is played (T-601). */
  private stop(): void {
    this.phaseValue = 'done'
    this.finish()
    this.notify()
  }

  /** Drill end: scheduling, opening rating, session bookkeeping, overall rating at session completion. */
  private finish(): void {
    // A practice replay never schedules, rates or records anything (T-653).
    if (this.practice) return
    // A second end event never rates again (T-603).
    if (this.summaryValue !== null) return
    // The stored session is the truth: an opening already finished there (another tab, or a drill with no
    // judged moves) is never rated or recorded a second time.
    if (this.restoreFinished()) return
    // One store write for the items, the rating and the session; a throw restores memory and writes nothing (T-415).
    this.store.transaction(() => this.finishInTransaction())
  }

  /**
   * A replayed drill whose end was already saved: take the summary from the
   * stored record instead of scheduling and rating again. False when the
   * opening is not finished in the stored session (then the end runs for real).
   */
  private restoreFinished(): boolean {
    const s = this.store.getSession()
    if (!s || !s.completedOpenings.includes(this.openingId)) return false
    const drills = s.drills ?? []
    let idx = -1
    drills.forEach((d, i) => {
      if (d.openingId === this.openingId) idx = i
    })
    if (idx < 0) return false
    const overallChange = s.overallChange && idx === drills.length - 1 && s.completed ? s.overallChange : null
    this.summaryValue = { record: drills[idx], overallChange, sessionCompleted: s.completed }
    this.restoredDone = true
    return true
  }

  private finishInTransaction(): void {
    const now = this.clock()
    const date = localDateString(now)
    for (const r of this.judged) {
      const prev = this.store.getItemState(this.openingId, r.item.key) ?? null
      this.store.setItemState(this.openingId, r.item.key, scheduleAttempt(prev, r.result, date))
    }
    const before = this.store.getRatings().openings[this.openingId] ?? initialRating()
    let after = before
    if (this.judged.length > 0) {
      after = updateRating(
        before,
        this.judged.map((r) => ({ difficulty: r.difficulty, score: r.score })),
      )
      this.store.setOpeningRating(this.openingId, after)
    }
    const wasCompleted = this.store.getSession()?.completed ?? false
    const s = finishDrill(this.store, this.openingId)
    const moves: DrillMoveRecord[] = this.judged.map((r) => ({
      itemKey: r.item.key,
      movePlayed: r.playedSan,
      expected: r.expected,
      result: r.result,
      difficulty: r.difficulty,
    }))
    const record: DrillRecord = {
      openingId: this.openingId,
      attempt: this.attempt,
      line: this.plies.map((p) => p.san),
      moves,
      ratingBefore: before.rating,
      ratingAfter: after.rating,
      finishedAt: now.getTime(),
    }
    s.drills = [...(s.drills ?? []), record]
    let overallChange: DrillSummary['overallChange'] = null
    if (!wasCompleted && s.completed) {
      const pooled = s.drills.map((d) => d.moves.map((m) => ({ difficulty: m.difficulty, score: scoreOf(m.result) })))
      if (pooled.some((d) => d.length > 0)) {
        const overall = this.store.getRatings().overall
        const next = updateOverallRating(overall, pooled.filter((d) => d.length > 0))
        this.store.setOverallRating(next)
        overallChange = { before: overall.rating, after: next.rating }
        s.overallChange = overallChange
      }
    }
    this.store.setSession(s)
    this.summaryValue = { record, overallChange, sessionCompleted: s.completed }
  }
}

function scoreOf(r: AttemptResult): number {
  return RESULT_SCORE[r]
}

function previousOf(p: DrillPly): { to: string; captured?: string | null } {
  const c = new Chess(p.before)
  const m = c.move(p.san)
  return { to: m.to, captured: m.captured ?? null }
}
