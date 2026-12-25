import type { StorageLike } from './localStorage'

/** In-memory Web Storage stand-in for tests (the node test environment has no localStorage). */
export class FakeStorage implements StorageLike {
  data = new Map<string, string>()
  getItem(key: string): string | null {
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value)
  }
  removeItem(key: string): void {
    this.data.delete(key)
  }
}
