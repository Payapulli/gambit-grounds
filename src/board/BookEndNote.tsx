/**
 * One sentence on the drill's end card when the line ended before 5 of your
 * moves because the book data (the explorer snapshot behind the line tree)
 * ends there (T-651, D54; DrillController.bookEnded). Not shown when the
 * drill reached its target length.
 */
export const BOOK_ENDS_SENTENCE = 'Book data ends here.'

export function BookEndNote({ show }: { show: boolean }) {
  if (!show) return null
  return (
    <p className="muted" data-testid="drill-book-end">
      {BOOK_ENDS_SENTENCE}
    </p>
  )
}
