/**
 * Review screen (T-407): after the session's last drill (or from the Daily
 * list), every opening drilled with its line, each of your moves marked
 * right / playable / wrong, the expected move(s) and the explanation the app
 * already produces for them (DrillFeedback.judge on the position before your
 * move with the expected SAN; no new chess text), the opening's rating change
 * and the overall change. "Practise again" starts a new drill of the opening.
 */
import { useEffect, useMemo, useState } from 'react'
import { DrillFeedback, type DrillCardDetail } from '../coach/drillFeedback'
import { createBrowserEngine } from '../engine/browser'
import type { DailySession } from '../progress/types'
import { explainTargets, reviewCoachNotes, reviewOpenings, reviewPlies, signedRatingChange, type ReviewJudged } from '../repertoire/review'
import type { LineTree } from '../repertoire/types'
import { moveName } from './feedbackView'
import { FeedbackBody } from './GamePage'
import { RESULT_META } from './resultMeta'
import './drill.css'

type Explanation = { state: 'loading' } | { state: 'ready'; detail: DrillCardDetail } | { state: 'unavailable' }

const explKey = (openingId: string, n: number, san: string) => `${openingId}:${n}:${san}`

export interface ReviewScreenProps {
  session: DailySession
  trees: LineTree[]
  onPractise: (openingIds: string[]) => void
  onBack: () => void
}

export function ReviewScreen({ session, trees, onPractise, onBack }: ReviewScreenProps) {
  const rows = useMemo(() => reviewOpenings(session.openings, session.drills ?? []), [session])
  const names = useMemo(() => new Map(trees.map((t) => [t.opening.id, t.opening.name])), [trees])
  const [explained, setExplained] = useState<Record<string, Explanation>>({})

  // The non-correct moves of the latest drills, each with the position before it and its first expected move.
  const tasks = useMemo(
    () =>
      rows.flatMap((r) =>
        reviewPlies(r.latest).flatMap((p) => (p.judged && p.judged.result !== 'correct' ? [{ openingId: r.openingId, j: p.judged }] : [])),
      ),
    [rows],
  )

  useEffect(() => {
    if (tasks.length === 0) return
    let live = true
    const judge = new DrillFeedback({ createEngine: () => createBrowserEngine() })
    void (async () => {
      for (const t of tasks) {
        const noted = reviewCoachNotes(t.j)
        for (const { san, uci } of explainTargets(t.j)) {
          if (noted.has(san)) continue // the coach note is shown instead
          let next: Explanation = { state: 'unavailable' }
          if (uci) {
            try {
              const a = await judge.judge({ fenBefore: t.j.fenBefore, uci, san, previous: t.j.previous })
              next = { state: 'ready', detail: a.detail }
            } catch {
              /* shown as unavailable */
            }
          }
          if (!live) return
          setExplained((e) => ({ ...e, [explKey(t.openingId, t.j.n, san)]: next }))
        }
      }
    })()
    return () => {
      live = false
      judge.dispose() // leaving the review releases the engine
    }
  }, [tasks])

  const missed = rows.filter((r) => r.needsPractice).map((r) => r.openingId)

  return (
    <section className="review" aria-labelledby="review-heading" data-testid="review">
      <h2 id="review-heading">Review of today&apos;s session</h2>
      {session.overallChange && (
        <p data-testid="review-overall-change">
          Overall rating change:{' '}
          <strong>{signedRatingChange(session.overallChange.before, session.overallChange.after)}</strong>
        </p>
      )}
      {rows.length === 0 && <p className="muted">No drills to review yet.</p>}
      {missed.length > 0 && (
        <p>
          <button type="button" data-testid="review-practise-again" onClick={() => onPractise(missed)}>
            Practise again: all {missed.length} opening{missed.length === 1 ? '' : 's'} with a missed move
          </button>
        </p>
      )}
      <ul className="review-list">
        {rows.map((r) => {
          const name = names.get(r.openingId) ?? r.openingId
          const plies = reviewPlies(r.latest)
          const wrong = plies.flatMap((p) => (p.judged && p.judged.result !== 'correct' ? [p.judged] : []))
          return (
            <li key={r.openingId} className="review-opening" data-testid={`review-opening-${r.openingId}`} data-attempts={r.attempts}>
              <h3>{name}</h3>
              <p data-testid="review-opening-change">
                Opening rating change: <strong>{signedRatingChange(r.latest.ratingBefore, r.latest.ratingAfter)}</strong>
                {r.attempts > 1 && <span className="muted"> (latest of {r.attempts} attempts)</span>}
              </p>
              <ol className="drill-moves review-moves" aria-label={`${name} line`}>
                {plies.map((p) =>
                  p.judged ? (
                    <li key={p.ply} data-testid={`review-move-${p.judged.n}`} data-result={p.judged.result}>
                      <span className="review-yours">{moveName(p.ply, p.san)}</span>{' '}
                      <span className={`label-badge ${RESULT_META[p.judged.result].className}`} aria-hidden="true">
                        {RESULT_META[p.judged.result].symbol}
                      </span>{' '}
                      <span className="review-result-word">{RESULT_META[p.judged.result].name}</span>
                    </li>
                  ) : (
                    <li key={p.ply} className="muted">
                      {moveName(p.ply, p.san)}
                    </li>
                  ),
                )}
              </ol>
              {wrong.map((j) => (
                <MissedMove key={j.n} j={j} ply={plies.find((p) => p.judged === j)!.ply} explained={explained} rowId={r.openingId} />
              ))}
              {r.needsPractice && (
                <button type="button" data-testid={`review-practise-${r.openingId}`} onClick={() => onPractise([r.openingId])}>
                  Practise again
                  <span className="visually-hidden"> {name}</span>
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <p>
        <button type="button" data-testid="review-back" onClick={onBack}>
          Back to Daily Lines
        </button>
      </p>
    </section>
  )
}

/** Overall state of a set of explanations: loading while any is loading, ready if any is ready, else unavailable. */
function overallState(list: Explanation[]): Explanation['state'] {
  if (list.some((e) => e.state === 'loading')) return 'loading'
  return list.some((e) => e.state === 'ready') ? 'ready' : 'unavailable'
}

function MissedMove({ j, ply, explained, rowId }: { j: ReviewJudged; ply: number; explained: Record<string, Explanation>; rowId: string }) {
  const meta = RESULT_META[j.result]
  const targets = explainTargets(j)
  const notes = reviewCoachNotes(j)
  const list = targets.map((t) => explained[explKey(rowId, j.n, t.san)] ?? ({ state: 'loading' } as Explanation))
  const engineList = targets.flatMap((t, i) => (notes.has(t.san) ? [] : [list[i]]))
  const state = engineList.length === 0 ? 'ready' : overallState(engineList)
  return (
    <div className="review-missed" data-testid={`review-missed-${j.n}`}>
      <p data-testid="review-expected" data-expected={j.expected.join(' ')}>
        {meta.name}: you played <strong>{moveName(ply, j.played)}</strong>. Expected: <strong>{j.expected.join(' or ')}</strong>
      </p>
      <div data-testid="review-explanation" aria-live="polite" aria-busy={state === 'loading'} data-state={state}>
        {targets.map((t, i) => {
          const e = list[i]
          const note = notes.get(t.san)
          if (note) {
            return (
              <div key={t.san} data-testid={`review-coach-note-${t.san}`} data-state="ready">
                {targets.length > 1 && <p className="muted">If you play <strong>{t.san}</strong>:</p>}
                <p data-testid={`review-coach-why-${t.san}`}>{note.why}</p>
                <p data-testid={`review-coach-watch-${t.san}`}>
                  <strong>Watch for:</strong> {note.watchFor}
                </p>
              </div>
            )
          }
          return (
            <div key={t.san} data-testid={`review-explanation-${t.san}`} data-state={e.state}>
              {targets.length > 1 && <p className="muted">If you play <strong>{t.san}</strong>:</p>}
              {e.state === 'loading' && <p className="muted">Loading the explanation for {t.san}&hellip;</p>}
              {e.state === 'unavailable' && <p className="muted">No explanation available for {t.san}.</p>}
              {e.state === 'ready' && <FeedbackBody sentences={e.detail.feedback.sentences} engineDetails={e.detail.feedback.engineDetails} />}
            </div>
          )
        })}
      </div>
    </div>
  )
}
