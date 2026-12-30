export default defineEventHandler((event) => {
  // The rate limiter counts per address. Use the real one, not a header the caller can invent.
  event.node.req.headers[CLIENT_IP_HEADER] = event.node.req.socket.remoteAddress ?? 'unknown'
  return useAuth().handler(toWebRequest(event))
})
