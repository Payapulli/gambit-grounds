import { DocumentProgressStore } from './documentStore'
import { emptyDocument } from './types'

/** Non-persistent store for tests; same behaviour as the localStorage one. */
export class InMemoryProgressStore extends DocumentProgressStore {
  constructor() {
    super(emptyDocument())
  }

  protected persist(): void {}
}
