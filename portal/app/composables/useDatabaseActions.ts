/** Start with an "are you sure" step when the server is short on memory. */
export function useDatabaseActions(refresh: () => Promise<unknown>) {
  const toast = useToast()

  async function act(title: string, request: () => Promise<unknown>): Promise<boolean> {
    try {
      await request()
      return true
    }
    catch (err) {
      toast.add({ title, description: apiError(err).message, color: 'error' })
      return false
    }
    finally { await refresh() }
  }

  async function start(id: string, allowOvercommit = false) {
    try { await $fetch(`/api/databases/${id}/start`, { method: 'POST', body: { allowOvercommit } }) }
    catch (err) {
      const { message, code } = apiError(err)
      toast.add({
        title: 'Could not start',
        description: message,
        color: code === 'overcommit' ? 'warning' : 'error',
        actions: code === 'overcommit' ? [{ label: 'Start anyway', color: 'neutral', variant: 'outline', onClick: () => { void start(id, true) } }] : [],
      })
    }
    await refresh()
  }

  const stop = (id: string) => act('Could not stop', () => $fetch(`/api/databases/${id}/stop`, { method: 'POST' }))

  return { act, start, stop }
}
