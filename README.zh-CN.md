<div align="center">

<img src="docs/assets/hero_banner_zh.webp" width="100%" alt="EvoRealm — 在走向真实世界之前，让你的 Agent 先在这里完成自我进化">

<p align="center"><a href="README.md"><img src="docs/assets/readme_ui/pill_lang_zh.svg" height="36" alt="Switch to English"></a>&nbsp;&nbsp;<a href="#real-footage"><img src="docs/assets/readme_ui/pill_watch_zh.svg" height="36" alt="先看真实运行画面"></a>&nbsp;&nbsp;<a href="#three-pillars"><img src="docs/assets/readme_ui/pill_pillars_zh.svg" height="36" alt="三大核心能力"></a>&nbsp;&nbsp;<a href="#quickstart"><img src="docs/assets/readme_ui/pill_start_zh.svg" height="36" alt="60 秒快速开始"></a>&nbsp;&nbsp;<a href="docs/protocol.zh-CN.md"><img src="docs/assets/readme_ui/pill_proto_zh.svg" height="36" alt="开放 WebSocket 协议"></a></p>

<img src="docs/assets/readme_ui/ui_opening_zh.svg" width="100%" alt="Agent 驱动的三维现实训练场总览">

</div>

<br>

<a id="real-footage"></a>
<div align="center">
  <img src="docs/assets/readme_ui/ui_demo_header_zh.svg" width="100%" alt="先看真实运行画面">
  <img src="docs/assets/demo_zh.webp" width="100%" alt="EvoRealm 100% 本机三维世界真实运行画面">
  <img src="docs/assets/readme_ui/ui_demo_acts_zh.svg" width="100%" alt="真实走动、随时提问打断与回放抓错">
</div>

<br>

<a id="three-pillars"></a>
<div align="center">
  <img src="docs/assets/readme_ui/ui_pillar1_zh.svg" width="100%" alt="一、仿真剧本测试：直接用自然语言跟 Agent 说想测什么">
</div>

<details>
<summary><b>📋 点开一键复制上面的自然语言测试指令（直接粘贴给 Claude Code / Codex / Cursor）</b></summary>

```text
帮我跑个测试：往前走 5 分钟，走到一半安排一群人突然挡住镜头，这时候问它眼前是什么；过两分钟再断网 8 秒、并在它说话中途打断追问，看看咱们 Agent 会不会露怯。
```

</details>

<br>

<div align="center">
  <img src="docs/assets/readme_ui/ui_pillar2_zh.svg" width="100%" alt="二、零剧透真人代入：不许偷看剧本，像真实用户一样临场反应">
</div>

<br>

<div align="center">
  <img src="docs/assets/readme_ui/ui_pillar3_top_zh.svg" width="100%" alt="三、递归自我进化：剧本、AI 虚拟人与真人亲自操控角色合一的进化闭环">
  <img src="docs/assets/flywheel_evorealm.jpg" width="100%" alt="EvoRealm 四步递归自我进化插画">
  <img src="docs/assets/readme_ui/ui_pillar3_steps_zh.svg" width="100%" alt="盲评打分、定位真因、永久考题库与同场对比升级">
</div>

<br>

<div align="center">
  <img src="docs/assets/readme_ui/ui_devices_zh.svg" width="100%" alt="不挑硬件：任何物理世界智能体都能练">
</div>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/studio_ar_zh.jpg" width="100%" alt="常见视角一：实时第一视角摄像头 + 语音对话"><br>
      <b>常见视角一 · 实时摄像头 + 语音对话</b><br>
      <sub>适合具身与巡检机器人、手机实时相机语音助手、各类现场语音终端：训练主动开口时机、视线被挡时诚实不瞎编、过滤旁人聊天与中途打断恢复。</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/studio_arcui_zh.jpg" width="100%" alt="常见视角二：空间悬浮信息卡 + 五方向转头视野"><br>
      <b>常见视角二 · 空间悬浮信息卡 + 多方向转头视野</b><br>
      <sub>适合空间计算终端、车载/头戴平视显示与增强现实设备：在浏览器里直接预览悬浮卡片排版、声画同步节奏与前后左右上下五向视野。</sub>
    </td>
  </tr>
</table>

<br>

<a id="quickstart"></a>
<div align="center">
  <img src="docs/assets/readme_ui/ui_quickstart_zh.svg" width="100%" alt="怎么开始用：零硬件、零密钥、60 秒上手">
</div>

### 方式一（最推荐）：用 Claude Code / Codex / Cursor 打开本仓库，直接说话

仓库已内置三套 Agent 技能包（[`.agents/skills/`](.agents/skills/) 与 [`.claude/skills/`](.claude/skills/)），你的编程 Agent 打开项目就能自动接管全流程：

```text
启动 EvoRealm 并连上我的智能体 ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws。
帮我编一个 5 分钟的测试剧本：走到一半让人群挡住镜头并提问，后面再断网 8 秒；接着派一个零剧透虚拟真人进去实测互动，做完盲评后帮我的智能体自动进化一版。
```

### 方式二：60 秒打开本机三维世界（无需任何密钥 · 支持 `WASD` 亲自操控角色）

```bash
git clone https://github.com/MagicKidd/EvoRealm.git
cd EvoRealm
python3 -m venv .venv && source .venv/bin/activate
pip install -e .

# 校验全部 10 套自带测试剧本并启动三维世界（默认直连内置零密钥双语演示脑）
evorealm bootstrap --verify
evorealm studio --port 8780
```

浏览器打开 **`http://127.0.0.1:8780`** 即可直接观看，或亲自用 `WASD` 操控角色走动、转头、拍照与插话实测（右上角随时切换 `EN / 中文`）。

### 连入你自己的智能体（不限语言，一根 WebSocket 即可对接）

随附 **~220 行多模态大模型接入样板**（[`examples/agents/byok_openai_agent.py`](examples/agents/byok_openai_agent.py)，兼容 OpenAI、Gemini、DeepSeek、通义千问 VL 或本地 Ollama；协议文档见 [`docs/protocol.zh-CN.md`](docs/protocol.zh-CN.md)）：

```bash
# 终端 1：启动你的智能体
export OPENAI_API_KEY="sk-..."
python examples/agents/byok_openai_agent.py --port 8790

# 终端 2：让三维世界连向你的智能体
evorealm studio --port 8780 --agent-ws ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws
```

<details>
<summary><b>🗂️ 点开查看仓库目录结构与独立网页版介绍页说明</b></summary>

```text
EvoRealm/
├── .agents/skills/ & .claude/     # 内置 Agent 技能包（剧本生成 / 三维地图生成 / 递归自我进化）
├── src/evorealm/
│   ├── cli.py                     # 统一命令行工具（供你的编程 Agent 自动调用）
│   ├── agents/demo_agent.py       # 零密钥离线中英双语演示智能体
│   ├── studio/                    # 本机三维世界渲染与双语可视化窗口
│   ├── venues/ & conditions/      # 2 座自带三维世界与真实环境干扰配置
│   └── examples/                  # 10 套现成测试剧本与盲评标准
├── examples/agents/               # 多模态大模型智能体接入样板
├── website/                       # 完整交互版双语介绍页（GitHub Pages 自动部署）
└── tests/                         # Python + Node.js 自动化测试套件
```

</details>

<br>

<div align="center">
  <img src="docs/assets/readme_ui/ui_license_zh.svg" width="100%" alt="开源许可与企业商业授权说明">
  <p>
    <a href="https://github.com/MagicKidd/EvoRealm/issues/new?template=commercial_license.yml&title=%5BCommercial+License%5D+"><img src="docs/assets/readme_ui/pill_comm_zh.svg" height="38" alt="申请企业试用 / 商业授权"></a>
  </p>
  <sub><a href="LICENSE">PolyForm-Noncommercial-1.0.0</a> · <a href="THIRD_PARTY_NOTICES.md">第三方 MIT &amp; CC0 致谢</a> · <a href="README.md">English README</a> · 全程在 <code>127.0.0.1</code> 本机安全运行</sub>
</div>
