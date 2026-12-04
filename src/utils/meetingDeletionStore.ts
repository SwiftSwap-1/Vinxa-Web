const DELETED_MEETINGS_KEY = "vinxa_deleted_meeting_ids";
const MAX_DELETED_HISTORY = 200;

function safeReadDeletedList(): string[] {
  try {
    const raw =
      (typeof localStorage !== "undefined" && localStorage.getItem(DELETED_MEETINGS_KEY)) ||
      (typeof sessionStorage !== "undefined" && sessionStorage.getItem(DELETED_MEETINGS_KEY)) ||
      "";
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.length > 0);
  } catch {
    return [];
  }
}

function safeWriteDeletedList(ids: string[]): void {
  const bounded = Array.from(new Set(ids)).slice(-MAX_DELETED_HISTORY);
  const serialized = JSON.stringify(bounded);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(DELETED_MEETINGS_KEY, serialized);
    }
  } catch {}
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(DELETED_MEETINGS_KEY, serialized);
    }
  } catch {}
}

export function loadDeletedMeetingIds(): Set<string> {
  return new Set(safeReadDeletedList());
}

export function persistDeletedMeetingId(id: string): Set<string> {
  const existing = safeReadDeletedList().filter((item) => item !== id);
  if (id) {
    existing.push(id);
  }
  safeWriteDeletedList(existing);
  return new Set(existing.slice(-MAX_DELETED_HISTORY));
}

export function persistDeletedMeetingIds(ids: string[]): Set<string> {
  const existing = safeReadDeletedList();
  const merged = [...existing, ...ids.filter(Boolean)];
  safeWriteDeletedList(merged);
  return new Set(merged.slice(-MAX_DELETED_HISTORY));
}

export function isMeetingTombstoned(id: string): boolean {
  if (!id) return false;
  return loadDeletedMeetingIds().has(id);
}

export function filterOutDeletedMeetings<T extends { id: string }>(
  items: T[],
  deletedIds: Set<string>
): T[] {
  if (deletedIds.size === 0) return items;
  return items.filter((item) => !deletedIds.has(item.id));
}

export class InflightWriteTracker {
  private pending = new Map<string, Set<Promise<unknown>>>();

  track<T>(id: string, promise: Promise<T>): Promise<T> {
    if (!id) return promise;
    let bucket = this.pending.get(id);
    if (!bucket) {
      bucket = new Set();
      this.pending.set(id, bucket);
    }
    const wrapped = promise.finally(() => {
      const current = this.pending.get(id);
      if (current) {
        current.delete(wrapped);
        if (current.size === 0) {
          this.pending.delete(id);
        }
      }
    });
    bucket.add(wrapped);
    return wrapped;
  }

  async wait(id: string): Promise<void> {
    if (!id) return;
    while (true) {
      const bucket = this.pending.get(id);
      if (!bucket || bucket.size === 0) return;
      await Promise.allSettled(Array.from(bucket));
    }
  }
}
