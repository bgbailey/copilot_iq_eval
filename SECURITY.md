# Security

Please do not report security vulnerabilities in public issues or pull requests.

* **Reporting**: use GitHub's **private vulnerability reporting** on the repository's **Security** tab (**Report a vulnerability**). Maintainers aim to acknowledge reports within 5 business days.
* **What to include**: affected commit, minimal reproduction steps, and potential impact. Do not include real tenant IDs, tokens, secrets, or customer data; use synthetic Contoso placeholders (`@contoso.com`).

## Security invariants in this demo accelerator

* **Dedicated synthetic test accounts**: Run `wiqd agent eval --account <upn>` only with dedicated synthetic test accounts in an isolated demo tenant (`tester.full@contoso.com`, `tester.emea@contoso.com`) holding no sensitive mail, chats, or files.
* **Least-privileged RLS & two-workspace isolation**: Grant test accounts item-level **Read** access to the semantic models (never workspace Contributor, Member, or Admin, which bypasses RLS). Keep `eval_lh` and the Rayfin scorecard in a separate **reviewer-only workspace** that test accounts cannot open, because the scorecard's `evals` SQL connector uses application authentication to display cross-access-level results (see [Stage 0](docs/stage-0-deploy.md) and [Stage 4](docs/stage-4-fabric-loop.md)).
* **Never touch private CLI token caches**: Never open, decrypt, or parse `~/.m365-copilot-agent-evals/token_cache.bin` or any private MSAL cache belonging to another CLI.
* **Secret hygiene**: Keep `env/.env.*.user`, `app/rayfin/.env`, and `.evals/` git-ignored. Never commit tenant IDs, workspace/item GUIDs, real UPNs, bearer tokens, or real answers. See [Reference](docs/reference.md).

