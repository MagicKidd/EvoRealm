<div align="center">

<a href="https://magickidd.github.io/EvoRealm/?lang=zh"><img src="docs/assets/hero_banner_zh.webp" width="100%" alt="EvoRealm — 在走向真实世界之前，让你的 Agent 先在这里完成自我进化"></a>

<p align="center"><a href="README.md"><img src="docs/assets/readme_ui/pill_lang_zh.svg" height="32" alt="Switch to English"></a>&nbsp;<a href="#real-footage"><img src="docs/assets/readme_ui/pill_watch_zh.svg" height="32" alt="先看真实运行画面"></a>&nbsp;<a href="#three-pillars"><img src="docs/assets/readme_ui/pill_pillars_zh.svg" height="32" alt="三大核心能力"></a>&nbsp;<a href="#quickstart"><img src="docs/assets/readme_ui/pill_start_zh.svg" height="32" alt="60 秒快速开始"></a>&nbsp;<a href="docs/protocol.zh-CN.md"><img src="docs/assets/readme_ui/pill_proto_zh.svg" height="32" alt="开放 WebSocket 协议"></a>&nbsp;<a href="https://magickidd.github.io/EvoRealm/?lang=zh"><img src="docs/assets/readme_ui/pill_web_zh.svg" height="32" alt="打开线上交互版官网"></a></p>

<a href="#three-pillars"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_opening_zh.svg"><img src="docs/assets/readme_ui/ui_opening_zh.svg" width="100%" alt="Agent 驱动的三维现实训练场总览"></picture></a>

</div>

<a id="real-footage"></a>
<p align="center"><a href="https://magickidd.github.io/EvoRealm/?lang=zh#demo"><img src="docs/assets/readme_ui/ui_demo_header_zh.svg" width="100%" align="top" alt="先看真实运行画面"><img src="docs/assets/demo_zh.webp" width="100%" align="top" alt="EvoRealm 100% 本机三维世界真实运行画面"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_demo_acts_zh.svg"><img src="docs/assets/readme_ui/ui_demo_acts_zh.svg" width="100%" align="top" alt="真实走动、随时提问打断与回放抓错"></picture></a></p>

<a id="three-pillars"></a>
<p align="center"><a href="#quickstart"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_pillar1_zh.svg"><img src="docs/assets/readme_ui/ui_pillar1_zh.svg" width="100%" alt="一、仿真剧本测试：直接用自然语言跟 Agent 说想测什么"></picture></a></p>

<details>
<summary><b>点开一键复制上面的自然语言测试指令（直接粘贴给 Claude Code / Codex / Cursor）</b></summary>

```text
帮我跑个测试：往前走 5 分钟，走到一半安排一群人突然挡住镜头，这时候问它眼前是什么；过两分钟再断网 8 秒、并在它说话中途打断追问，看看咱们 Agent 会不会露怯。
```

</details>

<p align="center"><a href="#quickstart"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_pillar2_zh.svg"><img src="docs/assets/readme_ui/ui_pillar2_zh.svg" width="100%" alt="二、零剧透真人代入：不许偷看剧本，像真实用户一样临场反应"></picture></a></p>

<p align="center"><a href="#quickstart"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_pillar3_top_zh.svg"><img src="docs/assets/readme_ui/ui_pillar3_top_zh.svg" width="100%" align="top" alt="三、递归自我进化：剧本、AI 虚拟人与真人亲自操控角色合一的进化闭环"></picture><img src="docs/assets/flywheel_stage.jpg" width="100%" align="top" alt="EvoRealm 四步递归自我进化插画"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_pillar3_steps_zh.svg"><img src="docs/assets/readme_ui/ui_pillar3_steps_zh.svg" width="100%" align="top" alt="盲评打分、定位真因、永久考题库与同场对比升级"></picture></a></p>

<p align="center"><a href="docs/protocol.zh-CN.md"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_devices_zh.svg"><img src="docs/assets/readme_ui/ui_devices_zh.svg" width="100%" align="top" alt="不挑硬件：任何物理世界智能体都能练"></picture><picture><source media="(max-width: 640px)" srcset="docs/assets/m_dual_showcase_zh.jpg"><img src="docs/assets/dual_showcase_zh.jpg" width="100%" align="top" alt="内置世界一宏大展厅与内置世界二现代室内艺术馆实拍对比"></picture></a></p>

<a id="quickstart"></a>
<p align="center"><a href="#quickstart"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_quickstart_zh.svg"><img src="docs/assets/readme_ui/ui_quickstart_zh.svg" width="100%" alt="怎么开始用：零硬件、零密钥、60 秒上手"></picture></a></p>

<p align="center"><a href=".agents/skills/"><img src="docs/assets/readme_ui/ui_term1_zh.svg" width="100%" alt="推荐方式：用 Claude Code / Codex / Cursor 打开本仓库直接说话"></a></p>

```text
启动 EvoRealm 并连上我的智能体 ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws。
帮我编一个 5 分钟的测试剧本：走到一半让人群挡住镜头并提问，后面再断网 8 秒；接着派一个零剧透虚拟真人进去实测互动，做完盲评后帮我的智能体自动进化一版。
```

<p align="center"><a href="#quickstart"><img src="docs/assets/readme_ui/ui_term2_zh.svg" width="100%" alt="方式二：60 秒打开本机三维可视化窗口"></a></p>

```bash
git clone https://github.com/MagicKidd/EvoRealm.git
cd EvoRealm
python3 -m venv .venv && source .venv/bin/activate
pip install -e .

# 校验全部 10 套自带测试剧本并启动三维世界（默认直连内置零密钥双语演示脑）
evorealm bootstrap --verify
evorealm studio --port 8780
```

<p align="center"><a href="examples/agents/byok_openai_agent.py"><img src="docs/assets/readme_ui/ui_term3_zh.svg" width="100%" alt="连入你自己的智能体：一根 WebSocket 即可对接"></a></p>

```bash
# 终端 1：启动你的智能体（或使用随附 ~220 行多模态大模型接入样板）
export OPENAI_API_KEY="sk-..."
python examples/agents/byok_openai_agent.py --port 8790

# 终端 2：让三维世界连向你的智能体
evorealm studio --port 8780 --agent-ws ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws
```

<details>
<summary><b>点开查看仓库目录结构、内置 Agent 技能包（[.agents/skills](.agents/skills) · [.claude/skills](.claude/skills)）与开放协议文档（[docs/protocol.zh-CN.md](docs/protocol.zh-CN.md)）</b></summary>

```text
EvoRealm/
├── .agents/skills/ & .claude/     # 内置 Agent 技能包（剧本生成 / 三维地图生成 / 递归自我进化）
├── src/evorealm/
│   ├── cli.py                     # 统一命令行工具（供你的编程 Agent 自动调用）
│   ├── agents/demo_agent.py       # 零密钥离线中英双语演示智能体
│   ├── studio/                    # 本机三维世界渲染与双语可视化窗口（http://127.0.0.1:8780）
│   ├── venues/ & conditions/      # 2 座自带三维世界（宏大展厅 + 现代室内艺术馆）与环境干扰配置
│   └── examples/                  # 10 套现成测试剧本与盲评标准
├── examples/agents/               # 多模态大模型智能体接入样板（byok_openai_agent.py）
├── website/                       # 完整交互版双语介绍页（https://magickidd.github.io/EvoRealm/）
└── tests/                         # Python + Node.js 自动化测试套件
```

</details>

<div align="center">
  <a href="LICENSE"><picture><source media="(max-width: 640px)" srcset="docs/assets/readme_ui/m_license_zh.svg"><img src="docs/assets/readme_ui/ui_license_zh.svg" width="100%" alt="开源许可与企业商业授权说明"></picture></a>
  <p>
    <a href="https://github.com/MagicKidd/EvoRealm/issues/new?template=commercial_license.yml&title=%5BCommercial+License%5D+"><img src="docs/assets/readme_ui/pill_comm_zh.svg" height="36" alt="申请企业试用 / 商业授权"></a>
  </p>
  <sub><a href="LICENSE">PolyForm-Noncommercial-1.0.0</a> · <a href="THIRD_PARTY_NOTICES.md">第三方 MIT &amp; CC0 致谢</a> · <a href="docs/protocol.zh-CN.md">开放 WebSocket 协议</a> · <a href="https://magickidd.github.io/EvoRealm/?lang=zh">线上交互版官网</a> · <a href="README.md">English README</a></sub>
</div>
