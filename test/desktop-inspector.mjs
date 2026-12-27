/** Pause the isolated Desktop instance before its packaged entry runs. */
import { once } from 'node:events'

export function timeout(promise, label, milliseconds = 20_000) {
  let timer
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), milliseconds)
  })]).finally(() => clearTimeout(timer))
}


export async function connectInspector(url, prepare) {
  const socket = new WebSocket(url)
  await timeout(once(socket, 'open'), 'inspector connection')
  const requests = new Map()
  const scripts = new Map()
  let requestId = 0
  let pauseAtEntry
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.method === 'Debugger.paused') pauseAtEntry?.(message.params)
    if (message.method === 'Debugger.scriptParsed') scripts.set(message.params.scriptId, message.params.url)
    if (message.id !== undefined) {
      requests.get(message.id)?.(message)
      requests.delete(message.id)
    }
  })
  const send = (method, params = {}) => timeout(new Promise((resolve, reject) => {
    const id = ++requestId
    requests.set(id, reply => reply.error ? reject(new Error(JSON.stringify(reply.error))) : resolve(reply.result))
    socket.send(JSON.stringify({ id, method, params }))
  }), method)
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const continueUntilPause = async (method) => {
    const paused = new Promise((resolve) => { pauseAtEntry = resolve })
    try {
      await send(method)
      const entry = await timeout(paused, 'pause before desktop entry')
      return scripts.get(entry.callFrames[0]?.location.scriptId)
    } finally {
      pauseAtEntry = undefined
    }
  }
  try {
    await send('Runtime.enable')
    await send('Debugger.enable')
    if (prepare) await prepare(evaluate)
    const entryScript = await continueUntilPause('Runtime.runIfWaitingForDebugger')
    return { socket, send, evaluate, entryScript, resumeToPause: () => continueUntilPause('Debugger.resume') }
  } catch (error) {
    socket.close()
    throw error
  }
}
