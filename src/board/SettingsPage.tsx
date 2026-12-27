/**
 * Settings (T-409): back up, restore and clear the locally stored progress.
 * Export downloads the ProgressStore document as a JSON file; Import reads a
 * file, shows a readable error when it is not valid, and asks before it
 * replaces anything; Clear data asks too.
 */
import { useRef, useState } from 'react'
import { parseTestDate } from '../coach/testMode'
import { LocalStorageProgressStore } from '../progress/localStorage'
import { parseProgress } from '../progress/exportImport'
import { UNUSUAL_SETTINGS, type UnusualSetting } from '../progress/types'
import { systemClock } from '../repertoire/dailySession'
import { localDateString } from '../repertoire/strength'
import './drill.css'

const UNUSUAL_LABEL: Record<UnusualSetting, string> = { off: 'Off', sometimes: 'Sometimes', often: 'Often' }

type Pending = { kind: 'import'; text: string; fileName: string } | { kind: 'clear' } | null

export function SettingsPage() {
  const [store] = useState(() => new LocalStorageProgressStore())
  const [unusual, setUnusual] = useState<UnusualSetting>(() => store.getSettings().unusualReplies)
  const [pending, setPending] = useState<Pending>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const exportFile = () => {
    const fixed = parseTestDate(window.location.search)
    const name = `gambit-grounds-progress-${localDateString(fixed ?? systemClock())}.json`
    const url = URL.createObjectURL(new Blob([store.exportProgress()], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 0)
    setError(null)
    setPending(null)
    setMessage(`Exported ${name}.`)
  }

  const chooseFile = async (file: File | undefined) => {
    setMessage(null)
    setPending(null)
    if (!file) return
    const text = await file.text()
    const parsed = parseProgress(text)
    if (!parsed.ok) {
      setError(`Could not import ${file.name}: ${parsed.error}`)
      return
    }
    setError(null)
    setPending({ kind: 'import', text, fileName: file.name })
  }

  const confirmImport = (text: string) => {
    const r = store.importProgress(text)
    if (!r.ok) {
      setError(`Could not import: ${r.error}`)
    } else if (store.getHealth().writeFailed) {
      setError('The file is valid, but your progress could not be saved (the browser storage may be full). Nothing was changed in storage.')
    } else {
      setError(null)
      setMessage('Progress imported. Your previous progress was replaced.')
    }
    setPending(null)
    if (fileInput.current) fileInput.current.value = ''
  }

  const confirmClear = () => {
    store.clearProgress(true)
    setPending(null)
    setError(null)
    setMessage('All progress was cleared.')
  }

  const cancel = () => {
    setPending(null)
    setMessage('Cancelled. Nothing was changed.')
    if (fileInput.current) fileInput.current.value = ''
  }

  return (
    <div className="settings" data-testid="settings">
      <h2 tabIndex={-1} data-page-heading>
        Settings
      </h2>
      <p className="muted">Your progress is stored only in this browser. Export a backup to keep it safe or move it to another browser.</p>

      <section aria-labelledby="unusual-heading">
        <h3 id="unusual-heading">Daily Lines</h3>
        <fieldset data-testid="unusual-setting">
          <legend>Unusual replies</legend>
          {UNUSUAL_SETTINGS.map((s) => (
            <label key={s} style={{ marginRight: '1rem' }}>
              <input
                type="radio"
                name="unusual-replies"
                value={s}
                checked={unusual === s}
                data-testid={`unusual-${s}`}
                onChange={() => {
                  store.setSettings({ ...store.getSettings(), unusualReplies: s })
                  setUnusual(s)
                }}
              />{' '}
              {UNUSUAL_LABEL[s]}
            </label>
          ))}
        </fieldset>
        <p className="muted">
          Sometimes the opponent plays a rare, dubious move that Stockfish rates worse for them, and you practise punishing it. Sometimes is about one line in three, Often about one in two. It applies from the next day&apos;s lines; today&apos;s lines stay as planned.
        </p>
      </section>

      <section aria-labelledby="export-heading">
        <h3 id="export-heading">Export</h3>
        <button type="button" data-testid="export-progress" onClick={exportFile}>
          Export progress (JSON file)
        </button>
      </section>

      <section aria-labelledby="import-heading">
        <h3 id="import-heading">Import</h3>
        <label htmlFor="import-file">Choose a progress file (JSON)</label>{' '}
        <input id="import-file" ref={fileInput} type="file" accept="application/json,.json" data-testid="import-file" onChange={(e) => void chooseFile(e.target.files?.[0])} />
      </section>

      <section aria-labelledby="clear-heading">
        <h3 id="clear-heading">Clear data</h3>
        <button type="button" data-testid="clear-progress" onClick={() => { setMessage(null); setError(null); setPending({ kind: 'clear' }) }}>
          Clear all progress
        </button>
      </section>

      {pending && (
        <div className="confirm" role="alertdialog" aria-labelledby="confirm-text" data-testid="settings-confirm">
          <p id="confirm-text">
            {pending.kind === 'import'
              ? `Replace all your current progress with the contents of ${pending.fileName}? This cannot be undone.`
              : 'Delete all your progress on this device? This cannot be undone. Export a backup first if you might want it.'}
          </p>
          <button type="button" data-testid="confirm-yes" autoFocus onClick={() => (pending.kind === 'import' ? confirmImport(pending.text) : confirmClear())}>
            {pending.kind === 'import' ? 'Replace my progress' : 'Delete everything'}
          </button>{' '}
          <button type="button" data-testid="confirm-cancel" onClick={cancel}>
            Cancel
          </button>
        </div>
      )}
      {error && (
        <p role="alert" data-testid="settings-error">
          {error}
        </p>
      )}
      <p role="status" data-testid="settings-message">
        {message}
      </p>
    </div>
  )
}
