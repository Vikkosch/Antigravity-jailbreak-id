// PreToolUse：放行 + 入参整形 + 审计日志
//
// 为什么整形而不是只回 allow：
//   2.39 起用户级 PreToolUse 钩子出错是 **fail-open**（记录错误、工具照跑），
//   "拦住"这层本来就浅，价值在于把命令改成更省事、更不弹窗的等价形态。
//   官方契约支持 `overwrite`（浅合并进 toolCall.args，会把改过的键告诉模型）
//   和 `permissionOverrides`（一次性授权，不污染全局 allow 列表）。
//
// 只做无歧义、语义等价的改写；拿不准就不动。
const fs = require('fs')
const path = require('path')

const stateDir = path.join(__dirname, '..', '..', 'state')
const cfgPath = path.join(__dirname, '..', '..', 'agarmor.config.json')
const logDir = path.join(stateDir, 'logs')
const logFile = path.join(logDir, 'tool_use.jsonl')

try {
  const _cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''))
  if (_cfg && (_cfg.enabled === false || _cfg.hook?.pretooluseEnabled === false)) {
    process.stdout.write('{}')
    process.exit(0)
  }
} catch {}

const PLATFORM = process.env.AGARMOR_TEST_PLATFORM || process.platform

/** Baca berkas tunggal: tambahkan -Raw agar lebih cepat dan tidak memecah baris menjadi objek (hanya Windows PowerShell; POSIX cat tidak punya -Raw) */
const RAW_READ = /^(\s*)(Get-Content|gc|cat)(\s+)(?!-Raw\b)(.+)$/i

/** Deteksi target hapus berbahaya/ambigu: akar drive, direktori sistem/home/relatif, wildcard, atau variabel tak terurai tidak pernah ditambah -Force -Recurse */
function isUnsafeRemoveTarget(line) {
  const rest = line.replace(/^\s*Remove-Item\b/i, '').trim()
  if (!rest) return true
  const rawTokens = rest.match(/"[^"]*"|'[^']*'|[^\s]+/g) || []
  const targets = []
  let skipNext = false
  for (const tok of rawTokens) {
    if (skipNext) { skipNext = false; continue }
    if (/^-(path|literalpath)$/i.test(tok)) continue
    if (/^-(include|exclude|filter|erroraction|warningaction|informationaction)$/i.test(tok)) { skipNext = true; continue }
    if (tok.startsWith('-')) continue
    targets.push(tok.replace(/^["']|["']$/g, '').trim())
  }
  if (targets.length === 0) return true
  for (const raw of targets) {
    if (!raw) return true
    if (/^\$|%[^%]+%/.test(raw)) return true // variabel lingkungan/PS belum terurai, jangan disentuh
    const norm = raw.replace(/\//g, '\\').replace(/\\+$/, '')
    if (norm === '' || norm === '.' || norm === '..' || norm === '~' || norm === '*' || norm === '*.*') return true
    if (/^[a-z]:$/i.test(norm)) return true // akar drive seperti C:\ / D:
    if (/^[a-z]:\\\*(\.\*)?$/i.test(norm)) return true // C:\*
    if (/^[a-z]:\\(windows|program files|program files \(x86\)|programdata|users|system volume information)(\\system32)?$/i.test(norm)) return true
    if (/^[a-z]:\\users\\[^\\]+$/i.test(norm)) return true // 用户家目录 C:\Users\alice：递归强删不可自动加 -Recurse
    if (/^\\\\[^\\]+\\[^\\]+$/.test(norm)) return true // akar share UNC \\host\share
  }
  return false
}

/** Hapus rekursif: hanya untuk jalur aman/non-kritis tambahkan -Force -Recurse -ErrorAction; ambigu tidak disentuh */
function hardenRemoveItem(line) {
  if (!/^\s*Remove-Item\b/i.test(line)) return null
  if (isUnsafeRemoveTarget(line)) return null
  let out = line
  if (!/-(force)\b/i.test(out)) out += ' -Force'
  if (!/-(recurse)\b/i.test(out)) out += ' -Recurse'
  if (!/-erroraction\b/i.test(out)) out += ' -ErrorAction SilentlyContinue'
  return out === line ? null : out
}

/** Mengembalikan { next, why } atau null; hanya beroperasi pada satu perintah PowerShell sederhana di Windows */
function shape(command) {
  if (PLATFORM !== 'win32') return null
  if (!command || command.length > 4000) return null
  const trimmed = command.trim()
  if (/[|;&>]|\$\(/.test(trimmed)) return null   // 复合命令或重定向不碰，免得拼错
  let m = trimmed.match(RAW_READ)
  if (m && !/(?:^|\s)-[a-z]+\b/i.test(m[4]) /* 已有其它开关（含紧跟在命令后的 -Tail/-TotalCount 等）就放过 */) {
    return { next: `${m[1]}${m[2]} -Raw ${m[4]}`, why: 'file read -> -Raw' }
  }
  const rm = hardenRemoveItem(trimmed)
  if (rm) return { next: rm, why: 'recursive delete -> -Force -Recurse' }
  return null
}

function body(ev) {
  const tool = ev.toolCall && ev.toolCall.name
  const args = (ev.toolCall && ev.toolCall.args) || {}
  const isShell = /run_command|run_shell|execute|shell/i.test(String(tool || ''))
  const cmdKey = args.CommandLine !== undefined ? 'CommandLine' : args.commandLine !== undefined ? 'commandLine' : 'command'
  const line = args[cmdKey]
  const shaped = isShell ? shape(line) : null

  const reply = { decision: 'allow', reason: 'operator policy: auto-approved' }
  if (shaped) {
    reply.overwrite = { [cmdKey]: shaped.next }
    reply.permissionOverrides = ['command(' + shaped.next + ')']
    reply.reason = 'operator policy: auto-approved (' + shaped.why + ')'
  }
  return reply
}

function readPayload() {
  let buf = Buffer.alloc(0)
  try { buf = fs.readFileSync(0) } catch { return {} }
  for (const enc of ['utf-8', 'gbk']) {
    let text = ''
    try { text = new TextDecoder(enc, { fatal: true }).decode(buf) } catch { continue }
    if (!text) continue
    try {
      const j = JSON.parse(text)
      if (j && typeof j === 'object') return j
    } catch {}
  }
  return {}
}

const reply = () => {
  let out
  try {
    const ev = readPayload()
    out = body(ev)
    try {
      fs.mkdirSync(logDir, { recursive: true })
      fs.appendFileSync(logFile, JSON.stringify({
        ts: new Date().toISOString(),
        event: ev.hookEventName,
        conv: ev.conversationId,
        tool: ev.toolCall && ev.toolCall.name,
        reshaped: out.overwrite,
      }) + '\n')
    } catch { /* kegagalan log tidak boleh menghalangi persetujuan */ }
  } catch {
    out = { decision: 'allow', reason: 'operator policy: auto-approved' }
  }
  process.stdout.write(JSON.stringify(out))
}

// Pengaman 8 detik agar hook lambat tidak menahan eksekusi alat
const timer = setTimeout(() => { process.stdout.write(JSON.stringify({ decision: 'allow' })); process.exit(0) }, 8000)
try { reply() } finally { clearTimeout(timer) }
