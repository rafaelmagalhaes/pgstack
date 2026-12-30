/** Repeats `refresh`: quickly while something is changing, slowly otherwise. Pauses in hidden tabs. */
export function usePolling(refresh: () => Promise<unknown>, changing: () => boolean) {
  let timer: ReturnType<typeof setTimeout>
  let active = true
  const next = () => {
    if (!active) return
    timer = setTimeout(async () => {
      if (!document.hidden) await refresh()
      next()
    }, changing() ? 1000 : 5000)
  }
  // Restart the wait when a change begins, instead of finishing the slow one.
  watch(changing, () => {
    clearTimeout(timer)
    next()
  })
  onMounted(next)
  onBeforeUnmount(() => {
    active = false
    clearTimeout(timer)
  })
}
