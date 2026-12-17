// One private deployment per directory. Never print a token or pass it on the command line.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const save = (file, obj) =>
  writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const config = 'deployment.private.json'
const secrets = 'secrets.private.json'
const token = () => randomBytes(32).toString('hex')
function wrangler(...args) {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('./bin/wrangler.js', import.meta.resolve('wrangler/package.json'))), ...args],
    {
      encoding: 'utf8',
      stdio: ['inherit', 'pipe', 'inherit'],
      env: { ...process.env, NO_COLOR: '1' },
    },
  )
  if (result.error) throw result.error
  if (result.status !== 0) throw Error('Wrangler failed. Check the account, R2 access and configuration.')
  return result.stdout
}
if (!existsSync(config)) {
  assert.ok(
    ![secrets, 'writer.private.json', 'reader.private.json'].some(existsSync),
    'Private files exist. Use a fresh directory.',
  )
  const name = 'askem-archive-' + randomBytes(5).toString('hex')
  const settings = read('wrangler.jsonc')
  settings.name = name
  settings.r2_buckets[0].bucket_name = name
  console.log('Creating private R2 bucket', name)
  wrangler('r2', 'bucket', 'create', name)
  save(secrets, { WRITE_TOKEN: token(), READ_TOKEN: token() })
  save(config, settings)
}
const { name } = read(config)
const { WRITE_TOKEN, READ_TOKEN } = read(secrets)
assert.match(name, /^askem-archive-[0-9a-f]{10}$/)
assert.ok(/^[a-f0-9]{64}$/.test(WRITE_TOKEN), 'Invalid write token')
assert.ok(/^[a-f0-9]{64}$/.test(READ_TOKEN), 'Invalid read token')
assert.ok(WRITE_TOKEN !== READ_TOKEN, 'Use different tokens')
console.log('Deploying', name)
const output = wrangler('deploy', '--config', config, '--secrets-file', secrets)
const origin = output.match(new RegExp('https://' + name + '[.][a-z0-9-]+[.]workers[.]dev', 'i'))?.[0]
assert.ok(origin, 'Check workers.dev in your Cloudflare account, then rerun setup.')
for (const [file, value] of [
  ['writer.private.json', WRITE_TOKEN],
  ['reader.private.json', READ_TOKEN],
]) {
  const role = file.startsWith('writer') ? 'write' : 'read'
  if (existsSync(file))
    assert.ok(
      read(file).origin === origin && read(file).token === value,
      'Configuration mismatch. Check your deployment files.',
    )
  else save(file, { origin, token: value, role })
}
console.log(
  'Endpoint:',
  origin,
  '\nImport writer.private.json in the extension. Keep reader.private.json and secrets.private.json private.',
)
