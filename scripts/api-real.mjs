import { spawn } from 'node:child_process'
const child = spawn(process.execPath, ['server/node_modules/tsx/dist/cli.mjs', 'server/src/index.ts'], {
  stdio: 'inherit',
  env: { ...process.env, DATA_SOURCE: 'merchant-web' },
})
child.on('exit', (code) => process.exit(code ?? 0))
