## Summary

<!-- Describe what changed and why. -->

## Related Issue

Closes #

## Verification Checklist

- [ ] `node scripts/zero-leak-check.mjs --worktree --history` passed with 0 findings
- [ ] Relevant test suites passed (`test_oneclick_core`, `one-click-builder`, `customer-package`, `client-setup`)
- [ ] No secrets, private/real IPs, personal hostnames, or binaries included
- [ ] Commits signed off with DCO (`git commit -s`)
