## Summary
Describe what changed and why.

## Verification Checklist
- [ ] `npm test && npm run build` passes
- [ ] `cargo test --workspace` passes
- [ ] `cargo clippy --workspace --all-targets -- -D warnings` passes (zero warnings, zero `.unwrap()` in `gmx-core` production code)
- [ ] `python -m unittest discover -s tests -p "test_*.py" -v` passes
- [ ] No hardcoded machine paths, credentials, or large binary trajectories committed
