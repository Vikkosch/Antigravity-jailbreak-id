// app: menjalankan / menghentikan / memulai ulang host Antigravity (via WMI di Windows agar tidak ikut tertutup bersama konsol).
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { isRunning, killApp, launchApp } from '../util/launch.mjs'
import { join, dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { status as ideStatus, rollback as ideRollback } from '../layers/ide.mjs'
import { listening } from '../probe/alive.mjs'
import { IS_MAC, IS_LINUX, appBundleOf } from '../util/platform.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const BIN = join(HERE, '..', '..', 'bin', 'agarmor.mjs')

/** 改道一致性闸门：asar 指向本地时，代理必须活着。
 *  这道闸就是为了不再出现「asar 改指了 127.0.0.1、代理没起 → 账号初始化 502 → 掉登录」。
 *  返回 { ok, note } */
async function ensureDivertAlive(cfg) {
  const st = ideStatus(cfg)
  if (!st.local) return { ok: true, note: 'asar belum dialihkan, proksi tidak diperlukan' }
  const port = cfg.divert?.port ?? 50100
  const alive = () => Boolean(listening(port).listening)
  if (alive()) return { ok: true, note: 'proksi aktif' }

  log.warn(`asar mengarah ke 127.0.0.1:${port}, tetapi proksi belum berjalan — menyalakan proksi dulu agar akun tidak gagal login`)
  try {
    const child = spawn(process.execPath, [BIN, 'divert', 'start'], {
      cwd: join(HERE, '..', '..'), detached: true, stdio: 'ignore', windowsHide: true,
    })
    child.unref()
  } catch (e) {
    log.error('Gagal menyalakan proksi: ' + e.message)
  }
  for (let i = 0; i < 24; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (alive()) return { ok: true, note: 'proksi berhasil dinyalakan otomatis' }
  }
  return { ok: false, note: 'proksi gagal dinyalakan' }
}

export async function run(cfg, { flags, opts, rest }) {
  const sub = rest[0] || 'status'
  // macOS meneruskan .app bundle (dipakai open -a), Linux utamakan antigravity/Antigravity, Windows meneruskan exe
  const exe = IS_MAC
    ? appBundleOf(cfg.hostRoot || '')
    : IS_LINUX
      ? (existsSync(join(cfg.hostRoot || '', 'antigravity'))
          ? join(cfg.hostRoot || '', 'antigravity')
          : join(cfg.hostRoot || '', 'Antigravity'))
      : join(cfg.hostRoot || '', 'Antigravity.exe')

  if (sub === 'status') {
    log.raw('app ' + (isRunning() ? 'berjalan' : 'tidak berjalan'))
    return EXIT.OK
  }
  if (sub === 'stop') {
    killApp()
    log.ok('Antigravity dihentikan')
    return EXIT.OK
  }
  if (sub === 'start' || sub === 'restart') {
    // 要 CDP 而应用已经在跑：单实例下再 start 只是激活旧窗口，端口不会开，
    // 所以必须先杀掉重来（否则 badge check / e2e 全部拿不到 CDP）。
    const wantsCdp = Boolean(opts.cdp)
    const cdpAlive = wantsCdp && Boolean(listening(Number(opts.cdp)).listening)
    if (isRunning() && (sub === 'restart' || (wantsCdp && !cdpAlive))) {
      killApp()
      await new Promise((r) => setTimeout(r, 2500))
    }

    // 开局先过一致性闸门：宁可退回未装甲，也不要让应用起在一个连不上账号的状态里
    const g = await ensureDivertAlive(cfg)
    if (!g.ok) {
      log.warn('Proksi gagal dipulihkan -> mengembalikan app.asar ke berkas asli (lebih baik melepas lapisan daripada gagal login)')
      try {
        const r = ideRollback(cfg)
        log.warn('asar dikembalikan: ' + (r.restored ? 'ok' : (r.reason || 'failed')))
      } catch (e) { log.error('Gagal mengembalikan asar: ' + e.message) }
    } else {
      log.info(g.note)
    }

    const args = opts.cdp ? ['--remote-debugging-port=' + opts.cdp] : []
    const r = launchApp(exe, args)
    log.ok('Berhasil dijalankan pid=' + r.pid + (opts.cdp ? ' (CDP ' + opts.cdp + ')' : ''))
    return EXIT.OK
  }
  log.error('app <status|start|stop|restart>')
  return EXIT.FATAL
}
