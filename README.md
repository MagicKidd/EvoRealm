<div align="center">

<a href="https://magickidd.github.io/EvoRealm/"><img src="docs/assets/hero_banner_en.webp" width="100%" alt="EvoRealm — Where Physical-World Agents Evolve Before Stepping Into Reality"></a>

<p align="center"><a href="README.zh-CN.md"><img src="docs/assets/readme_ui/pill_lang_en.svg" height="32" alt="切换到简体中文"></a>&nbsp;<a href="#real-footage"><img src="docs/assets/readme_ui/pill_watch_en.svg" height="32" alt="Watch Real Footage"></a>&nbsp;<a href="#three-pillars"><img src="docs/assets/readme_ui/pill_pillars_en.svg" height="32" alt="3 Core Capabilities"></a>&nbsp;<a href="#quickstart"><img src="docs/assets/readme_ui/pill_start_en.svg" height="32" alt="60s Quickstart"></a>&nbsp;<a href="docs/protocol.md"><img src="docs/assets/readme_ui/pill_proto_en.svg" height="32" alt="Open Protocol"></a>&nbsp;<a href="https://magickidd.github.io/EvoRealm/"><img src="docs/assets/readme_ui/pill_web_en.svg" height="32" alt="Live Interactive Showcase"></a></p>

<a href="#three-pillars"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_opening_en.svg"><img src="docs/assets/readme_ui/ui_opening_en.svg" width="100%" alt="Agent-Driven 3D Physical World Overview"></picture></a>

</div>

<a id="real-footage"></a>
<p align="center"><a href="https://magickidd.github.io/EvoRealm/#demo"><img src="docs/assets/readme_ui/ui_demo_header_en.svg" width="100%" align="top" alt="First, See Real Running Footage"><img src="docs/assets/demo_en.webp" width="100%" align="top" alt="EvoRealm 100% Real Local 3D Running Footage"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_demo_acts_en.svg"><img src="docs/assets/readme_ui/ui_demo_acts_en.svg" width="100%" align="top" alt="Moving Space, Live Photo Q&A, and Instant Replay"></picture></a></p>

<a id="three-pillars"></a>
<p align="center"><a href="#quickstart"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_pillar1_en.svg"><img src="docs/assets/readme_ui/ui_pillar1_en.svg" width="100%" alt="1. Scenario Script Testing: Just Tell Your Agent What to Test"></picture></a></p>

<details>
<summary><b>Click to copy the natural-language test prompt above (paste into Claude Code / Codex / Cursor)</b></summary>

```text
Walk forward for 5 minutes. Halfway through, have a crowd step in front and block the camera, then ask what's ahead. Two minutes later, cut the network for 8 seconds and interrupt mid-answer—let's see how our agent handles it.
```

</details>

<p align="center"><a href="#quickstart"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_pillar2_en.svg"><img src="docs/assets/readme_ui/ui_pillar2_en.svg" width="100%" alt="2. Zero-Spoiler Human Roleplay: Step Inside Blind and React Live"></picture></a></p>

<p align="center"><a href="#quickstart"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_pillar3_top_en.svg"><img src="docs/assets/readme_ui/ui_pillar3_top_en.svg" width="100%" align="top" alt="3. Recursive Self-Evolution Pipeline"></picture><img src="docs/assets/flywheel_stage.jpg" width="100%" align="top" alt="EvoRealm 4-Stage Recursive Self-Evolution Illustration"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_pillar3_steps_en.svg"><img src="docs/assets/readme_ui/ui_pillar3_steps_en.svg" width="100%" align="top" alt="Blind Scoring, Pinpoint Blame, Permanent Exam Bank, and Side-by-Side Proof"></picture></a></p>

<p align="center"><a href="docs/protocol.md"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_devices_en.svg"><img src="docs/assets/readme_ui/ui_devices_en.svg" width="100%" align="top" alt="Works Across Every Physical-World Device"></picture><picture><source media="(max-width: 640px)" srcset="docs/assets/m_dual_showcase_en.jpg"><img src="docs/assets/dual_showcase_en.jpg" width="100%" align="top" alt="Monumental Hall Live Camera View and Modern Art Gallery Spatial HUD View"></picture></a></p>

<a id="quickstart"></a>
<p align="center"><a href="#quickstart"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_quickstart_en.svg"><img src="docs/assets/readme_ui/ui_quickstart_en.svg" width="100%" alt="How to Start: Open in Your Coding Agent and Just Talk"></picture></a></p>

<p align="center"><a href=".agents/skills/"><img src="docs/assets/readme_ui/ui_term1_en.svg" width="100%" alt="Recommended: Open in Claude Code / Codex / Cursor"></a></p>

```text
Start EvoRealm and connect my agent at ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws.
Create a 5-minute 3D test script where a crowd blocks the camera halfway through and the network drops for 8 seconds, then send a zero-spoiler virtual human in to test it, blind-score the run, and evolve one improved version of my agent.
```

<p align="center"><a href="#quickstart"><img src="docs/assets/readme_ui/ui_term2_en.svg" width="100%" alt="Option 2: Launch Local 3D World in 60 Seconds"></a></p>

```bash
git clone https://github.com/MagicKidd/EvoRealm.git
cd EvoRealm
python3 -m venv .venv && source .venv/bin/activate
pip install -e .

# Verify all 10 built-in test scripts and open the local 3D world (zero-key demo brain enabled by default)
evorealm bootstrap --verify
evorealm studio --port 8780
```

<p align="center"><a href="examples/agents/byok_openai_agent.py"><img src="docs/assets/readme_ui/ui_term3_en.svg" width="100%" alt="Connect Your Own Agent Over One WebSocket"></a></p>

```bash
# Terminal 1: Start your agent (or included ~220-line multimodal LLM starter)
export OPENAI_API_KEY="sk-..."
python examples/agents/byok_openai_agent.py --port 8790

# Terminal 2: Point EvoRealm at your agent
evorealm studio --port 8780 --agent-ws ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws
```

<details>
<summary><b>Click to expand Repository Layout, Built-in Agent Skills ([.agents/skills](.agents/skills) · [.claude/skills](.claude/skills)) &amp; Protocol Docs ([docs/protocol.md](docs/protocol.md))</b></summary>

```text
EvoRealm/
├── .agents/skills/ & .claude/     # Built-in Agent Skills (Scenario Scripts / 3D Map Builder / Recursive Evolution)
├── src/evorealm/
│   ├── cli.py                     # Unified CLI tools operated automatically by your Coding Agent
│   ├── agents/demo_agent.py       # Zero-key offline bilingual demo brain
│   ├── studio/                    # Local 3D world renderer & bilingual visual window (http://127.0.0.1:8780)
│   ├── venues/ & conditions/      # 2 built-in 3D worlds (Monumental Hall + Modern Art Gallery) & fault presets
│   └── examples/                  # 10 ready-made scenario scripts & blind scoring rubric
├── examples/agents/               # External multimodal LLM starter agent (byok_openai_agent.py)
├── website/                       # Full interactive bilingual showcase (https://magickidd.github.io/EvoRealm/)
└── tests/                         # Python + Node.js automated test suites
```

</details>

<div align="center">
  <a href="LICENSE"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_license_en.svg"><img src="docs/assets/readme_ui/ui_license_en.svg" width="100%" alt="License and Commercial Inquiries"></picture></a>
  <p>
    <a href="https://github.com/MagicKidd/EvoRealm/issues/new?template=commercial_license.yml&title=%5BCommercial+License%5D+"><img src="docs/assets/readme_ui/pill_comm_en.svg" height="36" alt="Request Commercial / Trial License"></a>
  </p>
  <sub><a href="LICENSE">PolyForm-Noncommercial-1.0.0</a> · <a href="THIRD_PARTY_NOTICES.md">Third-Party MIT &amp; CC0 Notices</a> · <a href="docs/protocol.md">WebSocket Protocol</a> · <a href="https://magickidd.github.io/EvoRealm/">Live Web Showcase</a> · <a href="README.zh-CN.md">简体中文 README</a></sub>
</div>
