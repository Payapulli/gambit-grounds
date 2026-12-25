/**
 * Visible storage problems (T-415), shown on Home: saved progress that could
 * not be read (with Export backup and Reset), and a failed write such as a
 * full storage (non-blocking: the session goes on in memory).
 */
import { useSyncExternalStore } from 'react'
import type { ProgressStore } from '../progress/store'

/** Downloads `text` as a file. */
export function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

export function StorageNotices({ store, onReset }: { store: ProgressStore; onReset?: () => void }) {
  // getHealth returns a fresh object each call, so subscribe to a stable string snapshot.
  const snapshot = useSyncExternalStore(
    (cb) => store.subscribeHealth(cb),
    () => {
      const h = store.getHealth()
      return JSON.stringify({ c: h.corruption?.reason ?? null, w: h.writeFailed })
    },
  )
  const { c: reason, w: writeFailed } = JSON.parse(snapshot) as { c: string | null; w: boolean }
  return (
    <>
      {reason !== null && (
        <div className="storage-notice" role="alert" data-testid="corrupt-notice">
          <p>
            Your saved progress could not be read ({reason}). A copy of it was kept in this browser. Nothing new is saved until you export a backup and then reset, or import a progress file in Settings.
          </p>
          <button
            type="button"
            data-testid="corrupt-export"
            onClick={() => downloadText('gambit-grounds-unreadable-progress-backup.json', store.getCorruptRaw() ?? '')}
          >
            Export backup
          </button>{' '}
          <button
            type="button"
            data-testid="corrupt-reset"
            onClick={() => {
              store.clearProgress(true)
              onReset?.()
            }}
          >
            Reset progress
          </button>
        </div>
      )}
      {writeFailed && (
        <p className="storage-notice" role="status" data-testid="storage-full-notice">
          Your progress could not be saved (the browser storage may be full). You can keep practising; this session continues, but it may be lost when you close the page. Export a backup in Settings and free some browser storage.
        </p>
      )}
    </>
  )
}
