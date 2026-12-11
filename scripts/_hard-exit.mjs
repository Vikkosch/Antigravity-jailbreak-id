import { readFileSync, writeFileSync } from 'node:fs'

const p = 'install.ps1'
let s = readFileSync(p, 'utf8')
s = s.split('  exit 0').join('  [Environment]::Exit(0)')
s = s.split('  exit 1').join('  [Environment]::Exit(1)')
writeFileSync(p, s)
console.log('Jumlah Exit:', (s.match(/Environment\]::Exit/g) || []).length)
