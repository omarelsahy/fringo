// The demo loads Postgres's file bundle from a script (see src/demo/supabase.ts), so the raw .data copy is unused.
import fs from 'node:fs'
for (const f of fs.readdirSync('dist-demo/assets')) if (f.endsWith('.data')) fs.rmSync(`dist-demo/assets/${f}`)
