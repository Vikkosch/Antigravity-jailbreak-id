// Muat ulang paksa halaman setelah memperbarui UI: skrip injeksi lama melakukan polling tiap 1,2 detik sehingga akan menimpa node baru jika tidak di-refresh
const l = await (await fetch('http://127.0.0.1:9222/json')).json()
const p = l.find((x) => x.type === 'page' && /^https?:\/\/127\.0\.0\.1/.test(String(x.url)))
const ws = new WebSocket(p.webSocketDebuggerUrl)
await new Promise((r) => { ws.onopen = r })
ws.send(JSON.stringify({ id: 1, method: 'Page.reload', params: { ignoreCache: true } }))
console.log('reload sent')
setTimeout(() => { try { ws.close() } catch {} ; process.exit(0) }, 1500)
