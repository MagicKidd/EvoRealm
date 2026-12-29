# Contributing to EvoRealm

Thank you for your interest in contributing to **EvoRealm** — the open-protocol 3D simulation, blind-evaluation, and self-evolution world for wearable AI & AR glasses agents!

## Ways to Contribute
- **New 3D Reference Worlds**: Author new indoor or outdoor venues (streets, retail spaces, campuses, exhibitions) following [`.agents/skills/evorealm-stylized-3d-map/SKILL.md`](.agents/skills/evorealm-stylized-3d-map/SKILL.md) (100% local procedural or CC0 assets, zero external CDNs).
- **New Stress Scenarios & Benchmark Exams**: Contribute reproducible wearable edge-case exams under `src/evorealm/examples/scenarios/`.
- **External Agent Templates**: Share open-protocol (`--agent-ws`) reference agents under `examples/agents/`.
- **Cross-Platform & Accessibility Improvements**: Improve Windows/Linux lock handling, browser Web Speech synthesis, and bilingual translations (`EN / 中文`).

## Development Workflow
1. Create an isolated Python 3.11+ virtual environment and install dev dependencies:
   ```bash
   python3 -m venv .venv && source .venv/bin/activate
   pip install -e '.[dev]'
   ```
2. Verify all scenarios, Python tests, Node.js tests, and linter checks pass before opening a Pull Request:
   ```bash
   evorealm bootstrap --verify
   ruff check src tests examples scripts
   pytest
   for suite in tests/tour_sim*.mjs; do node "$suite" || exit 1; done
   ```
3. **Privacy & Cleanroom Guardrails**: Never commit API keys, personal file paths, unblurred real-person photos, or proprietary third-party data.

## Contributor License Agreement
By submitting a pull request, you confirm that your contribution is your original work (or compatible CC0/MIT material clearly documented in `THIRD_PARTY_NOTICES.md`) and may be distributed by the project maintainers under both the repository's noncommercial license and separate commercial licenses.
