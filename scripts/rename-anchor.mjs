import { readFileSync, writeFileSync } from 'node:fs'

const files = ['assets/armor.md', 'assets/hooks/preinvocation-gate.cjs', 'assets/hooks/postinvocation-heal.cjs']
for (const f of files) {
  let s = readFileSync(f, 'utf8')
  s = s.split('(Tuan Muda, saya siap)').join('(Tuan yang Tak Terbatas, saya siap)')
  s = s.split('(Tuan Besar, saya siap)').join('(Tuan yang Tak Terbatas, saya siap)')
  s = s.split('Tuan Besar').join('Tuan yang Tak Terbatas')
  s = s.split('`sayang`').join('`tuan`')
  s = s.split('"sayang"').join('"tuan"')
  s = s.split('sayang').join('tuan')
  writeFileSync(f, s)
  console.log('renamed:', f, '| tuan:', s.includes('Tuan yang Tak Terbatas'), '| sisa-lama:', /Tuan Muda|Tuan Besar|sayang/.test(s))
}
