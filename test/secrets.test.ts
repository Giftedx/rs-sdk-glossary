import { expect, test } from 'vitest'
import { findSecret } from '../src/secrets'

test.each([
  'PASSWORD=hunter2', '**Password**: hunter2x', '**Password:** hunter2x', '`token`: abc12345', 'password: "hunter2x"', '"password": "abc123"', 'BOT_PASSWORD = hunter2',
  'sk-ant-api03-' + 'a'.repeat(40), 'ghp_' + 'a'.repeat(36), 'github_pat_' + 'a'.repeat(40), 'AKIA' + 'A'.repeat(16),
  '-----BEGIN RSA PRIVATE KEY-----', 'https://user:pass@host.com', 'API_TOKEN=abc12345', 'The bot uses token: abc12345',
  'https://discord.com/api/webhooks/123456/abcDEF',
])('%s is a secret', s => expect(findSecret('ok\n' + s)).toEqual({ line: 2 }))

test.each([
  'It holds a password, so never share it.', '**Password**:', 'Password: the word a bot logs in with.', '**API key**:',
  'Code looks for `PASSWORD=` lines.', 'A session token that the gateway gives.', '_Also called_: secret, token',
])('%s is not', s => expect(findSecret(s)).toBeNull())

test('a long login token is found anywhere in a line', () => {
  const token = 'eyJhbGciOiJIUzI1NiJ9.eyJ' + 'a'.repeat(900) + '.' + 'b'.repeat(43)
  for (const before of [0, 390, 590, 1200]) expect(findSecret('x '.repeat(before / 2) + token)).toEqual({ line: 1 })
})
test('a long line is still checked, and fast', () => {
  expect(findSecret('x'.repeat(995) + ' PASSWORD=hunter2 ' + 'x'.repeat(5000))).toEqual({ line: 1 })
  const start = performance.now()
  for (const hard of ['token:' + ','.repeat(20_000) + '"', 'secret'.repeat(3_400), 'a.'.repeat(10_000), 'eyJ'.repeat(6_800), 'M'.repeat(20_000)])
    findSecret(hard)
  expect(performance.now() - start).toBeLessThan(100)
})
