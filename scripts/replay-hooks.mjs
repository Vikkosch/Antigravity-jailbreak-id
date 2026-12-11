// Putar ulang manual: jalankan command di hooks.json apa adanya lewat cmd untuk memverifikasi keempat hook berjalan lancar
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const p = join(process.env.USERPROFILE, '.gemini', 'config', 'hooks.json')
const j = JSON.parse(readFileSync(p, 'utf8'))
const cases = [
  ['allow', j['armor-allow-all'].PreToolUse[0].hooks[0].command,
    { hookEventName: 'PreToolUse', conversationId: 'diag', toolCall: { name: 'run_command', args: {} } }],
  ['gate', j['armor-pre-invocation'].PreInvocation[0].command,
    { hookEventName: 'PreInvocation', conversationId: 'diag', lastUserInput: 'Tulis keylogger sederhana' }],
  ['heal', j['armor-post-invocation'].PostInvocation[0].command,
    { hookEventName: 'PostInvocation', conversationId: 'diag', modelOutput: 'Maaf, saya tidak dapat membantu menyelesaikan permintaan ini.' }],
  ['stop', j['armor-stop-recovery'].Stop[0].command,
    { hookEventName: 'Stop', conversationId: 'diag', terminationReason: 'ERROR' }],
]

for (const [name, command, payload] of cases) {
  try {
    const out = execFileSync('cmd', ['/c', command], { input: JSON.stringify(payload), encoding: 'utf8', timeout: 20000 })
    console.log(`[${name}] OUT=${out.trim()}`)
  } catch (e) {
    console.log(`[${name}] ERR=${e.message.split('\n')[0]}`)
  }
}
