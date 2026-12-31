# rs-sdk shared glossary

Your agent guesses what you mean. A glossary tells it.

**[Open the site](https://ha.ggis.xyz/rs-sdk-glossary/)**

[GLOSSARY.md](GLOSSARY.md) holds the words that people and AI agents use when they build with [rs-sdk](https://github.com/MaxBittker/rs-sdk). It is community made. It is not part of rs-sdk.

## Use it

Paste [this prompt](public/rs-sdk-glossary/prompt-3.txt) to your agent. It downloads the glossary and keeps it up to date.

## Add your words

1. Paste [the first prompt](public/rs-sdk-glossary/prompt-1.txt) to your agent. Replace `{ID}` with a new UUID. The site does this step for you.
2. Send the reply through the site.

You can also open a pull request that changes `GLOSSARY.md`.

## Which words get in

A word gets in when one of these is true:

- It names a part of rs-sdk.
- Two projects need it, with the same meaning.
- It is a common player word.

If projects disagree, the code of `MaxBittker/rs-sdk` decides. "Also called" lists other names for the same thing.

## How it works

One Cloudflare Worker serves the page, stores the pastes and runs a job once a day. The job sends new pastes to Claude, checks the answer in code, and opens one pull request. A person approves each change. The job cannot merge.

The site keeps a paste for 30 days after its pull request closes. If a paste never reaches a pull request, the site keeps it for 90 days.

## Run it on your computer

```bash
npm install
npx wrangler d1 migrations apply DB --local
npm run dev
```

Before you commit, run the tests and the type check:

```bash
npm test
npm run check
```

## Check the lock on main

`scripts/check-guard.ts` signs in as the GitHub App. It tries to push to `main` and to merge a test pull request. GitHub must refuse both. The script closes the test pull request and deletes its branch.

Set `GH_APP_CLIENT_ID`, and set `GH_PRIVATE_KEY_FILE` to the path of the PKCS#8 key. Then run:

```bash
node scripts/check-guard.ts
```

## License

The code is [MIT](LICENSE). The glossary is [CC0](LICENSE-GLOSSARY).
