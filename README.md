<div align="center">

<img src="docs/assets/hero_banner_en.webp" width="100%" alt="EvoRealm — Where Physical-World Agents Evolve Before Stepping Into Reality">

<p align="center"><a href="README.zh-CN.md"><img src="docs/assets/readme_ui/pill_lang_en.svg" height="36" alt="切换到简体中文"></a>&nbsp;&nbsp;<a href="#real-footage"><img src="docs/assets/readme_ui/pill_watch_en.svg" height="36" alt="Watch Real Running Footage"></a>&nbsp;&nbsp;<a href="#three-pillars"><img src="docs/assets/readme_ui/pill_pillars_en.svg" height="36" alt="3 Core Capabilities"></a>&nbsp;&nbsp;<a href="#quickstart"><img src="docs/assets/readme_ui/pill_start_en.svg" height="36" alt="Start in 60 Seconds"></a>&nbsp;&nbsp;<a href="docs/protocol.md"><img src="docs/assets/readme_ui/pill_proto_en.svg" height="36" alt="Open WebSocket Protocol"></a></p>

<img src="docs/assets/readme_ui/ui_opening_en.svg" width="100%" alt="Agent-Driven 3D Physical World Overview">

</div>

<br>

<a id="real-footage"></a>
<div align="center">
  <img src="docs/assets/readme_ui/ui_demo_header_en.svg" width="100%" alt="First, See Real Running Footage">
  <img src="docs/assets/demo_en.webp" width="100%" alt="EvoRealm 100% Real Local 3D Running Footage">
  <img src="docs/assets/readme_ui/ui_demo_acts_en.svg" width="100%" alt="Moving Space, Live Camera Questions, and Instant Replay">
</div>

<br>

<a id="three-pillars"></a>
<div align="center">
  <img src="docs/assets/readme_ui/ui_pillar1_en.svg" width="100%" alt="1. Scenario Script Testing: Skip Complex Menus — Just Tell Your Agent What to Test">
</div>

<details>
<summary><b>📋 Click to copy the natural-language test prompt above (paste into Claude Code / Codex / Cursor)</b></summary>

```text
Walk forward for 5 minutes. Halfway through, have a crowd step in front and block the camera, then ask what's ahead. Two minutes later, cut the network for 8 seconds and interrupt mid-answer—let's see how our agent handles it.
```

</details>

<br>

<div align="center">
  <img src="docs/assets/readme_ui/ui_pillar2_en.svg" width="100%" alt="2. Zero-Spoiler Human Roleplay: Step Inside Blind and React on the Fly">
</div>

<br>

<div align="center">
  <img src="docs/assets/readme_ui/ui_pillar3_top_en.svg" width="100%" alt="3. Recursive Self-Evolution: Scenario Scripts, AI Virtual Humans, or Direct Character Control">
  <img src="docs/assets/flywheel_evorealm.jpg" width="100%" alt="EvoRealm 4-Stage Recursive Self-Evolution Illustration">
  <img src="docs/assets/readme_ui/ui_pillar3_steps_en.svg" width="100%" alt="Blind Scoring, Pinpoint Blame, Permanent Exam Bank, and Side-by-Side Proof">
</div>

<br>

<div align="center">
  <img src="docs/assets/readme_ui/ui_devices_en.svg" width="100%" alt="Works Across Every Physical-World Device">
</div>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/studio_ar_en.jpg" width="100%" alt="Interaction View 1: Live Camera + Voice"><br>
      <b>Interaction View 1 · Live Camera + Voice</b><br>
      <sub>For embodied &amp; patrol robots, mobile live-camera apps, and field voice helpers: train proactive timing, blocked-view honesty, chatter filtering, and mid-sentence cut-in recovery.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/studio_arcui_en.jpg" width="100%" alt="Interaction View 2: Floating Visual Cards + Multi-Angle Look"><br>
      <b>Interaction View 2 · Floating Visual Cards + Multi-Angle Look</b><br>
      <sub>For spatial computing, head-up displays, and AR devices: preview floating info cards, voice-and-visual pacing, and 5-direction looking (Front / Left / Right / Up / Down) in your browser.</sub>
    </td>
  </tr>
</table>

<br>

<a id="quickstart"></a>
<div align="center">
  <img src="docs/assets/readme_ui/ui_quickstart_en.svg" width="100%" alt="How to Start: No Hardware, No API Keys, 60 Seconds">
</div>

### Option 1 (Recommended): Open in Claude Code / Codex / Cursor and Just Talk

Built-in Agent Skills ([`.agents/skills/`](.agents/skills/) and [`.claude/skills/`](.claude/skills/)) teach your coding agent every workflow out of the box:

```text
Start EvoRealm and connect my agent at ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws.
Create a 5-minute 3D test script where a crowd blocks the camera halfway through and the network drops for 8 seconds, then send a zero-spoiler virtual human in to test it, blind-score the run, and evolve one improved version of my agent.
```

### Option 2: Launch the Live 3D Window in 60 Seconds (Zero Keys · Supports `WASD` Direct Control)

```bash
git clone https://github.com/MagicKidd/EvoRealm.git
cd EvoRealm
python3 -m venv .venv && source .venv/bin/activate
pip install -e .

# Verify all 10 built-in test scripts and open the local 3D world (zero-key demo brain enabled by default)
evorealm bootstrap --verify
evorealm studio --port 8780
```

Open **`http://127.0.0.1:8780`** in Chrome to watch live or control the character yourself with `WASD`, looking around, snapping photos, and interrupting live (flip `EN / 中文` anytime at top-right).

### Connect Your Own Agent (Any Language Over One WebSocket)

Includes a **~220-line Multimodal LLM Starter** ([`examples/agents/byok_openai_agent.py`](examples/agents/byok_openai_agent.py), compatible with OpenAI, Gemini, DeepSeek, Qwen-VL, or local Ollama; wire spec in [`docs/protocol.md`](docs/protocol.md)):

```bash
# Terminal 1: Start your agent
export OPENAI_API_KEY="sk-..."
python examples/agents/byok_openai_agent.py --port 8790

# Terminal 2: Point EvoRealm at your agent
evorealm studio --port 8780 --agent-ws ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws
```

<details>
<summary><b>🗂️ Click to expand Repository Layout &amp; Interactive Web Showcase notes</b></summary>

```text
EvoRealm/
├── .agents/skills/ & .claude/     # Built-in Agent Skills (Scenario Scripts / 3D Map Builder / Recursive Evolution)
├── src/evorealm/
│   ├── cli.py                     # Unified CLI tools operated automatically by your Coding Agent
│   ├── agents/demo_agent.py       # Zero-key offline bilingual demo brain
│   ├── studio/                    # Local 3D world renderer & bilingual visual window
│   ├── venues/ & conditions/      # 2 built-in 3D worlds & real-world disturbance presets
│   └── examples/                  # 10 ready-made scenario scripts & blind scoring rubric
├── examples/agents/               # External multimodal LLM starter agent
├── website/                       # Full interactive bilingual showcase (auto-deployed via GitHub Pages)
└── tests/                         # Python + Node.js automated test suites
```

</details>

<br>

<div align="center">
  <img src="docs/assets/readme_ui/ui_license_en.svg" width="100%" alt="License and Commercial Inquiries">
  <p>
    <a href="https://github.com/MagicKidd/EvoRealm/issues/new?template=commercial_license.yml&title=%5BCommercial+License%5D+"><img src="docs/assets/readme_ui/pill_comm_en.svg" height="38" alt="Request Commercial / Trial License"></a>
  </p>
  <sub><a href="LICENSE">PolyForm-Noncommercial-1.0.0</a> · <a href="THIRD_PARTY_NOTICES.md">Third-Party MIT &amp; CC0 Notices</a> · <a href="README.zh-CN.md">简体中文 README</a> · Runs 100% locally on <code>127.0.0.1</code></sub>
</div>
