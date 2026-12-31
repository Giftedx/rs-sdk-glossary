import { expect, test } from 'vitest'
import { findSecret } from '../src/secrets'

test.each([
  'PASSWORD=hunter2', 'password: "hunter2x"', '"password": "abc123"', 'BOT_PASSWORD = hunter2',
  'sk-ant-api03-' + 'a'.repeat(40), 'ghp_' + 'a'.repeat(36), 'github_pat_' + 'a'.repeat(40), 'AKIA' + 'A'.repeat(16),
  '-----BEGIN RSA PRIVATE KEY-----', 'https://user:pass@host.com', 'API_TOKEN=abc12345', 'The bot uses token: abc12345',
  'https://discord.com/api/webhooks/123456/abcDEF',
])('%s is a secret', s => expect(findSecret('ok\n' + s)).toEqual({ line: 2 }))

test.each([
  'It holds a password, so never share it.', '**Password**:', 'Password: the word a bot logs in with.', '**API key**:',
  'Code looks for `PASSWORD=` lines.', 'A session token that the gateway gives.', '_Also called_: secret, token',
])('%s is not', s => expect(findSecret(s)).toBeNull())
