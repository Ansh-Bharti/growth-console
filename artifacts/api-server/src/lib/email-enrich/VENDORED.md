# Vendored: email-enrich

Source: https://github.com/waterdoog/email-enrich
Commit: `8782fb75af2cd0b0e824a36e9ecb193c45b6fa50`
License: MIT (see `LICENSE` in this directory)

Vendored directly rather than installed from npm because the package isn't
actually published to the npm registry despite its README (`npm install
email-enrich` 404s) — the only distribution is the GitHub repo itself, which
is small (~60KB), single-commit, and low-adoption. All files here were read
in full before vendoring; nothing was modified beyond removing the test
suite/fixtures (not needed at runtime) and this note.

Zero-API-key email finding: harvests public company pages for real emails,
infers the domain's naming pattern, generates name-based candidates, and
verifies via raw SMTP `RCPT TO` probing (never sends mail). Used by
`../email-enrich-client.ts` as a free pre-check before spending a
BetterContact credit on `openoutreach find ... emails`.

To pull an update: diff this directory against the source at a newer commit,
review the diff the same way the original vendoring was reviewed, don't
blindly overwrite.
