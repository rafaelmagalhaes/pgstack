/** A list kept in this browser. */
export function useSaved<T>(key: string, limit: number) {
  const items = ref<T[]>([]) as Ref<T[]>
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(stored)) items.value = stored
  }
  catch { /* unreadable: start empty */ }
  function save(next: T[]) {
    items.value = next.slice(0, limit)
    try { localStorage.setItem(key, JSON.stringify(items.value)) }
    catch { /* storage full or blocked: keep it for this visit only */ }
  }
  return { items, save }
}
