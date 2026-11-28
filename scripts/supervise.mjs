// Keeps a child process running: restarts it (with a short, growing back-off)
// whenever it exits unexpectedly. Used by `npm run worker:keepalive` and
// `npm run dev:all` so the background worker never silently stays down.
//   node scripts/supervise.mjs <name> <command...>
import { spawn } from 'node:child_process'

const [name, ...cmd] = process.argv.slice(2)
if (!name || !cmd.length) {
  console.error('usage: node scripts/supervise.mjs <name> <command...>')
  process.exit(2)
}
let child
let stopping = false
let restarts = 0
let startedAt = 0

function start() {
  startedAt = Date.now()
  child = spawn(cmd[0], cmd.slice(1), { stdio: 'inherit', env: process.env })
  child.on('exit', (code, signal) => {
    if (stopping) return process.exit(code ?? 0)
    // Reset the back-off after a minute of healthy running.
    if (Date.now() - startedAt > 60_000) restarts = 0
    const wait = Math.min(30_000, 1000 * 2 ** restarts++)
    console.error(`[supervise] ${name} exited (${signal ?? `code ${code}`}); restarting in ${Math.round(wait / 1000)} s`)
    setTimeout(start, wait)
  })
}
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopping = true
    if (child && child.exitCode === null) child.kill(sig)
    else process.exit(0)
  })
}
start()
