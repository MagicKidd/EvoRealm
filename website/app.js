/**
 * EvoRealm Bilingual Git Project Introduction Controller
 * Structured cleanly around:
 *   0. Real Running 3D Footage First
 *   1. Natural-Language Scenario Script Testing (Agent-Driven, Not UI-Driven)
 *   2. Zero-Spoiler Live Human Roleplay
 *   3. Recursive Self-Evolution
 * Zero obscure technical jargon in any title or copy.
 */
const DEFAULT_GH_REPO = 'https://github.com/MagicKidd/EvoRealm'
const ASSET_VER = 'v=14'

function resolveGithubRepoUrl() {
  try {
    const host = window.location.hostname || ''
    if (host.endsWith('.github.io')) {
      const owner = host.slice(0, -'.github.io'.length)
      const seg = (window.location.pathname || '/').split('/').filter(Boolean)[0]
      if (owner && seg) return `https://github.com/${owner}/${seg}`
    }
  } catch {}
  return DEFAULT_GH_REPO
}

const GH_REPO = resolveGithubRepoUrl()

const COPY = {
  en: {
    docTitle: 'EvoRealm — Where Physical-World Agents Evolve Themselves Before Stepping Into Reality',
    navBadge: 'v1.0 · Source-Available',
    heroEyebrow: 'Agent-Driven 3D Physical World · Built for AI Agents, Not Manual Menus',
    heroTitle: 'Where Physical-World Agents Evolve Themselves — Before Stepping Into Reality.',
    heroLead:
      'A 3D real-world training ground for any agent that sees, hears, and acts in physical space—whether it lives in a robot, a mobile live-camera app, an on-site assistant, or a wearable device. Test how it handles real movement, blocked views, background chatter, and sudden interruptions before ever going outdoors.',
    heroHook:
      '<strong>Unlike traditional software, EvoRealm is driven by Agents—not by clicking menus:</strong> Open this project inside your coding agent (Claude Code, Codex, Cursor, Antigravity) and simply describe what you want in plain words. Your agent writes the <strong>3D test script</strong>, steps inside for <strong>zero-spoiler human roleplay</strong>, and runs <strong>recursive self-evolution</strong> to fix flaws and upgrade your agent automatically.',
    ctaWatch: 'Watch Real Running Footage',
    ctaPillars: '3 Core Capabilities',
    ctaStart: 'Start in 60 Seconds',
    m1Strong: '1 · Scenario Script Testing',
    m1: 'No complex UI—describe any real-world test in plain words to your Agent',
    m2Strong: '2 · Zero-Spoiler Human Roleplay',
    m2: 'A virtual person steps in blind and reacts on the fly like a real user',
    m3Strong: '3 · Recursive Self-Evolution',
    m3: 'Blind-score, turn bugs into permanent exams, and auto-upgrade generation by generation',
    heroVisualCaption: 'Scenario Script Testing · Zero-Spoiler Human Roleplay · Recursive Self-Evolution',

    demoKicker: 'REAL RUNNING FOOTAGE · ZERO MOCKUPS',
    demoTitle: 'First, See What It Looks Like When Your Agent Steps Into the 3D World',
    demoSub:
      'Captured live from a local browser running EvoRealm’s built-in zero-key demo agent. Toggle EN / 中文 at top-right to watch either recording—or clone the repo and run it yourself in 60 seconds.',
    demoLiveTag: '100% Local · Zero API Keys',
    act1Title: 'Moving Space, Crowds & Real Timing',
    act1Desc:
      'People walk past, views get blocked, and distance keeps changing while your model thinks—revealing right away if an answer comes 4 meters too late.',
    act2Title: 'Live Camera Questions & Mid-Sentence Interrupts',
    act2Desc:
      'Snap what’s in front of you to ask a question, cut the agent off mid-sentence, or tell it to keep quiet—testing real conversational reflexes.',
    act3Title: 'Instant Replay That Catches Every Mistake',
    act3Desc:
      'Replay any moment to compare what the camera actually saw against what your agent claimed—instantly spotting bluffing when the view was blocked.',

    s1Kicker: 'CORE CAPABILITY 01 · AGENT-DRIVEN, NOT UI-DRIVEN',
    s1Title: '1. Scenario Script Testing: Skip Complex Menus — Just Tell Your Agent What to Test',
    s1Sub:
      'Traditional 3D simulators force humans to learn sprawling control panels, drag timelines, and hand-write config files. EvoRealm flips that upside down: <strong>it relies on the Coding Agent that launches the project, not a manual user interface.</strong>',
    s1LeftTag: 'What You Say in Plain Words (Inside Claude Code / Codex)',
    s1PromptExample:
      '“Walk forward for 5 minutes. Halfway through, have a crowd step in front and block the camera, then ask what’s ahead. Two minutes later, cut the network for 8 seconds and interrupt mid-answer—let’s see how our agent handles it.”',
    s1LeftFoot:
      'No timeline editors. No hand-written configs. You can even tell the Agent in one sentence to build a brand-new 3D street, store, or office map.',
    s1RightTag: 'What the Agent Builds & Runs Automatically',
    s1Bullet1:
      '<strong>Generates a Repeatable 3D Script:</strong> Turns your plain sentence into an exact 3D walking path, crowd movement, network drop, and timed question.',
    s1Bullet2:
      '<strong>100% Identical Replay Every Time:</strong> Replays the exact same moment so you can compare "before fix" vs. "after fix" fairly—something outdoor testing can never do.',
    s1Bullet3:
      '<strong>10 Ready-Made Scripts Included:</strong> Ships with 10 built-in scenario scripts and 2 complete 3D worlds so you can test right away.',

    s2Kicker: 'CORE CAPABILITY 02 · IMPROVISING LIKE A REAL PERSON',
    s2Title: '2. Zero-Spoiler Human Roleplay: Step Inside Blind and React on the Fly',
    s2Sub:
      'Fixed test scripts only check problems you thought of in advance. Real users are unpredictable—they get impatient, wander off, interrupt when bored, and ask follow-up questions on a whim.',
    s2OldTag: 'Why Ordinary AI Testing Feels Fake',
    s2OldTitle: 'The Test Bot Secretly Reads the Whole Script Ahead of Time',
    s2Old1:
      '<strong>Peeking at Future Answers:</strong> Ordinary test bots read the entire route and full text reply at once—so they never feel awkward delays or blocked views.',
    s2Old2:
      '<strong>Too Polite to Interrupt:</strong> Scripted bots patiently wait through a 40-second speech instead of cutting in like an impatient real person.',
    s2NewTag: 'EvoRealm’s Zero-Spoiler Virtual Human',
    s2NewTitle: 'Sees Only This Second’s View · Hears Only Words Spoken So Far',
    s2New1:
      '<strong>Strictly Zero Spoilers:</strong> An independent Virtual-Human Agent enters blind—it cannot see future routes or unspoken text, only the current camera image and words heard up to this moment.',
    s2New2:
      '<strong>13 Lifelike Reactions:</strong> If your agent talks too long, it interrupts; if curious, it snaps a photo to ask; if annoyed, it walks faster, mutes, or puts the device away.',

    fwKicker: 'CORE CAPABILITY 03 · AGENTS EVOLVING AGENTS',
    fwTitle: '3. Recursive Self-Evolution: Find Flaws, Turn Them Into Exams, Fix Code, and Upgrade',
    fwSub:
      'When the same AI grades its own work, "self-evolution" quickly turns into self-praise. Inside EvoRealm’s 3D physical world, <strong>beyond running automated scenario scripts and AI-driven virtual humans, you can also control the character yourself—walking, looking around, snapping photos, and interrupting live</strong>. Every flaw uncovered feeds into separate <strong>Tester</strong>, <strong>Blind Judge</strong>, and <strong>Coding Agent</strong> roles so every generation genuinely gets stronger:',
    p0Tag: 'STEP A',
    p0Title: 'Current Agent (Gen N)',
    p0Desc: 'Tested in 3D via scenario scripts, AI virtual humans, or your own direct character control',
    p1Tag: 'STEP B',
    p1Title: 'Blind Judge (No Excuses)',
    p1Desc: 'Hides internal logs; scores pure human experience & finds the cause',
    p2Tag: 'STEP C',
    p2Title: 'Save Failure as Exam',
    p2Desc: 'Turns the exact failure moment into a permanent exam question',
    p3Tag: 'STEP D',
    p3Title: 'Auto-Patch & Upgrade Gen N+1',
    p3Desc: 'Coding Agent edits code; upgrades only if new & old exams all pass',
    pipeLoopBack:
      '↺ True Recursive Loop: If an edit breaks old skills, it rolls back automatically; if it passes, Gen N+1 becomes the new baseline and the next round hunts for deeper flaws.',
    fw1Title: 'Blind Scoring Without Internal Excuses',
    fw1Desc:
      'All behind-the-scenes logs are wiped clean before judging. The Judge sees only what a real person saw and heard—giving an honest score with zero self-bias.',
    fw2Title: 'Clear Reason: Reply Logic, Blocked View, or Bad Network?',
    fw2Desc:
      'Instead of a vague score, EvoRealm tells your Coding Agent the exact reason it failed—so it knows whether to fix reply logic, blocked-camera honesty, or disconnect recovery.',
    fw3Title: 'An Exam Bank That Grows Tougher Every Round',
    fw3Desc:
      'Every newly discovered mistake becomes a permanent exam. As your agent evolves across generations, its exam bank never forgets an old bug.',
    fw4Title: 'Side-by-Side Proof Before Any Upgrade',
    fw4Desc:
      'Claude Code or Codex modifies your agent and compares the new version against the previous one—keeping only upgrades that fix the problem without losing a single point elsewhere.',

    whyKicker: 'WORKS ACROSS EVERY PHYSICAL-WORLD DEVICE',
    whyTitle: 'Not Just for One Device — Train Any Agent That Lives in the Physical World',
    whySub:
      'Any Python, Node, Go, or Rust agent connects over one simple WebSocket and can test across two built-in real-world interaction views:',
    modeAiTag: 'Interaction View 1 · Live Camera + Voice',
    modeAiTitle: 'Robots, Mobile Live-Camera Assistants & Voice Devices',
    modeAiDesc:
      'Train proactive timing, honesty when views are blocked, filtering out nearby chatter, and natural recovery when interrupted mid-sentence.',
    modeArTag: 'Interaction View 2 · Floating Visual Cards + Multi-Angle Look',
    modeArTitle: 'Spatial Computing, Head-Up Displays & AR Terminals',
    modeArDesc:
      'Preview floating info cards, voice-and-visual pacing, and 5-direction looking (Front / Left / Right / Up / Down) right in your browser.',
    worldsTitle: 'Ready for Every Real-World Scenario',
    worldsSub:
      'Includes 2 playable 3D worlds out of the box—and your Coding Agent can build new 3D worlds from a single sentence:',
    wp1: '🤖 Embodied & Patrol Robots',
    wp2: '📱 Mobile Live-Camera Apps',
    wp3: '🏭 Factory & Campus Inspection',
    wp4: '🧭 Spatial Guides & Wearables',
    wp5: '⚡ 1-Sentence New 3D World Builder',

    qsKicker: 'NO HARDWARE · NO API KEYS · START IN 60 SECONDS',
    qsTitle: 'How to Use It: Open in Your Coding Agent and Just Talk',
    qsSub:
      'Requires Python 3.11+, Node.js 22.12+, and Chrome or Edge. Everything runs locally on <code>127.0.0.1</code>.',
    qsTabAgent: 'Recommended · Open This Repo in Claude Code / Codex / Cursor and Speak Naturally',
    codeAgentPrompt: `Start EvoRealm and connect my agent at ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws.\nCreate a 5-minute 3D test script where a crowd blocks the camera halfway through and the network drops for 8 seconds, then send a zero-spoiler virtual human in to test it, blind-score the run, and evolve one improved version of my agent.`,
    qsNoteAgent:
      'Because EvoRealm ships with built-in Agent Skills (<code>.agents/skills/</code> &amp; <code>.claude/skills/</code>), your coding agent already knows every command—no manual menu-clicking needed.',
    qsTab1: '1 · 60-Second Install & Live 3D Window (Zero Keys)',
    codeQuickstart: `git clone ${GH_REPO}.git\ncd EvoRealm\npython3 -m venv .venv && source .venv/bin/activate\npip install -e .\nevorealm bootstrap --verify\nevorealm studio --port 8780`,
    qsNote1:
      'Open <code>http://127.0.0.1:8780</code> to watch the 3D world live or explore it yourself with the built-in zero-key demo brain.',
    qsTab2: '2 · Connect Your Own Agent in Any Language',
    codeByok: `# Terminal 1: Start your agent (or ~195-line starter template)\nexport OPENAI_API_KEY="sk-..."\npython examples/agents/byok_openai_agent.py --port 8790\n\n# Terminal 2: Point EvoRealm at your agent\nevorealm studio --port 8780 \\\n  --agent-ws ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws`,
    qsNote2:
      'One clean WebSocket connects any Python, Node, Go, or Rust agent—live 3D camera photos arrive automatically over localhost.',
    copyBtn: 'Copy',
    copiedBtn: 'Copied!',

    licKicker: 'SIMPLE & TRANSPARENT LICENSING',
    licTitle: 'Free Forever for Makers, Students & Academic Research',
    licDesc:
      'EvoRealm is shared under the <strong>PolyForm Noncommercial License 1.0.0</strong> (with bundled MIT Three.js r187 and CC0-1.0 Poly Haven textures preserved in <code>THIRD_PARTY_NOTICES.md</code>). Personal projects, university classes, research papers, and noncommercial benchmarks are 100% free.',
    commTitle: 'Building Commercial Robots, Smart Devices, or Enterprise Agents?',
    commDesc:
      'Commercial teams can request a <strong>PoC trial license</strong>, full commercial R&amp;D license, real sensor calibration, or custom private 3D exam worlds.',
    commB1: '✓ Enterprise Trial & Commercial License',
    commB2: '✓ Custom 3D Worlds & Sensor Calibration',
    commB3: '✓ Private Exam Suites',
    commCtaBtn: 'Request Commercial / Trial License',
    commRepoBtn: 'View GitHub Repo',
    footerTag: 'Where Physical-World Agents Evolve Themselves — Before Stepping Into Reality.',
    footerProto: 'WebSocket Protocol',
    footerComm: 'Commercial Licensing',
    footerLicense:
      'PolyForm-Noncommercial-1.0.0 · Third-party MIT & CC0 notices preserved · Runs 100% locally on 127.0.0.1',
    maiBadge: 'Mai Guide',
    maiOk: 'Got it',
    maiMute: 'Quiet mode',
    tips: {
      hero: ['hello', 'You don’t operate EvoRealm by clicking menus—just open it in Claude Code or Codex and tell the Agent what to test!'],
      demo: ['point', 'Real local browser footage! Flip EN / 中文 at top-right to watch both bilingual runs.'],
      'pillar-script': ['point', 'Describe any real-world trouble in one plain sentence—your Coding Agent builds the repeatable 3D script for you.'],
      'pillar-roleplay': ['think', 'The Virtual Human enters completely blind—no peeking at future scripts, reacting on the fly like a real person!'],
      'pillar-evolve': ['think', 'Separate Tester + Blind Judge + Code Editor means your agent genuinely improves without grading its own homework.'],
      why: ['point', 'Robots, mobile camera apps, and wearables all share the exact same simple WebSocket connection.'],
      quickstart: ['point', 'Copy the natural-language prompt at the top and paste it straight into Claude Code or Codex!'],
      license: ['hello', '100% free for makers & universities; commercial teams can request a trial license in one click.'],
    },
  },
  zh: {
    docTitle: 'EvoRealm — 在走向真实世界之前，让你的 Agent 先在这里完成自我进化',
    navBadge: 'v1.0 · 源码开放 · 非商用免费',
    heroEyebrow: 'Agent 驱动的三维现实训练场 · 靠对话指挥 Agent，不靠人点复杂界面',
    heroTitle: '在走向真实世界之前，让你的 Agent 先在这里完成自我进化。',
    heroLead:
      '这是一个给所有需要在物理世界里“看、听、行动”的智能体（机器人、手机实时视觉助手、现场作业助手、智能穿戴设备）准备的 3D 实战训练场——不用抱设备出门暴走，就能真实检验它在移动、人群挡视线、旁人插嘴和随时打断下的表现。',
    heroHook:
      '<strong>与传统软件完全不同：这个项目靠 Agent 驱动，而不是靠人点复杂的交互界面。</strong>你只需用 Claude Code、Codex 或 Cursor 启动本项目，直接用自然语言说出你想测什么——启动项目的 Agent 会自动帮你生成<strong>「仿真剧本测试」</strong>、派出<strong>「零剧透真人代入」</strong>进场实战互动，并驱动<strong>「递归自我进化」</strong>自动改代码升级。',
    ctaWatch: '先看真实运行画面',
    ctaPillars: '看三大核心能力',
    ctaStart: '60 秒快速开始',
    m1Strong: '一 · 仿真剧本测试',
    m1: '不用学复杂界面，在启动项目的 Agent 里用自然语言说句话就能生成剧本开测',
    m2Strong: '二 · 零剧透真人代入',
    m2: '虚拟真人不许偷看剧本，只凭眼前画面和刚听到的话像活人一样临场反应',
    m3Strong: '三 · 递归自我进化',
    m3: '找茬、盲评、把问题存为永久考题、改代码复测全自动循环，一代比一代强',
    heroVisualCaption: '自然语言仿真剧本测试 · 零剧透真人代入交互 · 全自动递归自我进化',

    demoKicker: '眼见为实 · 100% 本机真实运行画面',
    demoTitle: '先看真实运行画面：当你的 Agent 走进三维世界是什么样',
    demoSub:
      '下方是本机浏览器直接跑起来的真实录屏（自带零密钥双语演示脑，拉下代码 60 秒就能亲手跑通）。点右上角 EN / 中文 可实时切换中英文画面。',
    demoLiveTag: '纯本机运行 · 无需任何密钥',
    act1Title: '真实走动、人群挡视线与时机考验',
    act1Desc:
      '画面里行人会走动挡住镜头，人也在不断往前走——如果模型想太慢、等走过去 4 米才开口，一眼就能看出来。',
    act2Title: '随时拍眼前画面提问，说话中途随时打断',
    act2Desc:
      '还原现实里最常见的临时拍照追问、讲到一半突然插嘴打断、让它简短说或先安静闭嘴，实测真实反应速度。',
    act3Title: '哪里答错、哪里瞎编，回放一眼看清',
    act3Desc:
      '随时拖动回放，对比当时镜头里到底拍到了什么、智能体说了什么——视线被挡还在凭记忆瞎编，当场就能抓出来。',

    s1Kicker: '核心重点一 · 靠 AGENT 驱动，而不是靠交互界面',
    s1Title: '一、仿真剧本测试：不用点复杂菜单，直接用自然语言跟 Agent 说想测什么',
    s1Sub:
      '传统三维仿真软件要学满屏按钮、拖时间轴、手写繁琐配置文件；EvoRealm 完全反过来——<strong>它依赖的是启动项目的 Agent，而不是让人去操作界面。</strong>',
    s1LeftTag: '你只需在启动项目的 Agent（Claude Code / Codex）里说人话：',
    s1PromptExample:
      '“帮我跑个测试：往前走 5 分钟，走到一半安排一群人突然挡住镜头，这时候问它眼前是什么；过两分钟再断网 8 秒、并在它说话中途打断追问，看看咱们 Agent 会不会露怯。”',
    s1LeftFoot:
      '不用点界面，不用手写配置；甚至直接说一句“帮我建一个三层商场/街区的新场景”，Agent 也能照着内置技能包直接造出新三维地图。',
    s1RightTag: '启动项目的 Agent 在背后自动帮你完成的事：',
    s1Bullet1:
      '<strong>把大白话变成精准三维剧本：</strong>自动生成三维行走路线、人群遮挡时机、断网干扰和提问节点，直接启动沙盒开跑。',
    s1Bullet2:
      '<strong>同一现场一模一样重放一万次：</strong>户外测试永远没法重现同一秒的路况，而这里的剧本每次重跑分毫不差，改代码前后对比一清二楚。',
    s1Bullet3:
      '<strong>开箱自带 10 套现成剧本与 2 座三维世界：</strong>拉下仓库不用从零写起，一句话就能先拿现成剧本给你的 Agent 做全面摸底。',

    s2Kicker: '核心重点二 · 像第一次来现场的活人一样互动',
    s2Title: '二、零剧透真人代入：不许偷看剧本，完全凭临场感觉随机应变',
    s2Sub:
      '写死的剧本只能测你“提前想得到”的问题；而现实世界里最容易翻车的，恰恰是真人用户毫无预兆的临场反应。',
    s2OldTag: '普通 AI 对话测试为什么很假？',
    s2OldTitle: '测试 AI 提前看光了整份剧本，像在背台词演双簧',
    s2Old1:
      '<strong>提前偷看全篇答案：</strong>普通测试脚本一口气拿到全部路线和完整回复文字，根本体会不到“等待时的冷场”和“被挡住视线时的困惑”。',
    s2Old2:
      '<strong>太懂礼貌、从不插嘴：</strong>死板脚本会乖乖听你的 Agent 啰嗦完 40 秒长篇大论，绝不会像没耐心的真人一样半路打断。',
    s2NewTag: 'EvoRealm 的「零剧透真人代入」',
    s2NewTitle: '只看得到这一秒的画面 · 只听得到截至这一刻说出口的话',
    s2New1:
      '<strong>底层彻底锁死零剧透：</strong>系统派出的「虚拟真人 Agent」完全不知道后面的路线，也看不到还没播出来的文字，感官跟真实人类 100% 同步。',
    s2New2:
      '<strong>13 种活人临场反应：</strong>嫌你讲太啰嗦会当场打断；看到好奇的画面会突然停下拍照追问；烦了会快步走开、静音甚至收起设备——不用真人出门，测出真人体感。',

    fwKicker: '核心重点三 · 让 AI 自动把 AI 练得更聪明',
    fwTitle: '三、递归自我进化：找茬、盲评、改代码全自动循环，一代更比一代强',
    fwSub:
      '如果让同一个大模型自己给自己打分，改两轮就会变成“自我表扬”。在仿真三维物理世界里，<strong>除了跑仿真剧本和靠 AI 驱动虚拟人自动测试，你也可以随时亲自操作角色走动、转头、拍照与插话打断</strong>；无论哪种方式抓到的真实毛病，EvoRealm 都会把<strong>进场找茬的测试方</strong>、<strong>打分的盲评裁判</strong>和<strong>改代码的编程 Agent</strong> 彻底分开，构成真正能落地的递归进化闭环：',
    p0Tag: '第一步',
    p0Title: '当前第 N 代 Agent',
    p0Desc: '在三维世界里跑剧本、AI 虚拟人自动找茬，或由你亲自操作角色下场实测',
    p1Tag: '第二步',
    p1Title: '盲评裁判（不听借口）',
    p1Desc: '抹掉后台日志，只看真实互动体验公正打分、查清死因',
    p2Tag: '第三步',
    p2Title: '翻车点存为永久考题',
    p2Desc: '把这次露怯的现场锁死进考题库，以后每一代都得重考',
    p3Tag: '第四步',
    p3Title: '自动改代码升级第 N+1 代',
    p3Desc: '编程 Agent 自动改代码；新题修好且老题不丢分才准升级',
    pipeLoopBack:
      '↺ 真正的递归进化：改坏了自动退回重改；改成功了第 N+1 代就成为新起点，带着更厚的考题库继续下一轮找茬进化。',
    fw1Title: '隐去后台借口的真实盲评',
    fw1Desc:
      '打分前自动洗掉所有后台运行日志和报错借口。裁判只能看到“用户当时看到了什么、听到了什么”，杜绝模型自评自嗨。',
    fw2Title: '一眼分清到底哪儿出了问题',
    fw2Desc:
      '不只给高低分，还会直接告诉改代码的 Agent：这次翻车是因为回答策略太笨、镜头被人群挡住了，还是断网没恢复好。',
    fw3Title: '越攒越厚的永久防退步考题库',
    fw3Desc:
      '每次抓到的新问题都会自动存成永久考题。进化的代数越多，考题库越全面，绝不允许“修好了新毛病、忘掉了老本事”。',
    fw4Title: '新老版本同场PK，真赢了才升级',
    fw4Desc:
      'Claude Code 或 Codex 改完代码后，自动拿新版本和上一代跑同场对比——只有真进步、零退步的版本才会被留下来。',

    whyKicker: '不挑硬件 · 所有物理世界智能体通用',
    whyTitle: '不只是某一种设备 —— 任何在现实空间里看、听、行动的 Agent 都能练',
    whySub: '不限开发语言（Python / Node / Go / Rust），连上一根标准 WebSocket，就能在两种常见现实交互视角下实测：',
    modeAiTag: '常见视角一 · 实时摄像头 + 语音对话',
    modeAiTitle: '具身机器人、手机实时相机助手与语音终端',
    modeAiDesc:
      '打磨什么时候该主动开口、什么时候该安静闭嘴、视线被挡时是否诚实、旁人聊天抗干扰，以及被打断后的自然接话。',
    modeArTag: '常见视角二 · 空间悬浮信息卡 + 多方向转头视野',
    modeArTitle: '空间计算、车载/头戴平视显示与增强现实设备',
    modeArDesc:
      '无需实体显示硬件，直接在浏览器里调试悬浮信息卡排布、声音与画面配合节奏，以及前 / 左 / 右 / 上 / 下转头交互。',
    worldsTitle: '覆盖现实世界的各类行动场景',
    worldsSub:
      '随仓自带 2 座即开即玩的三维世界，你也可以在编程 Agent 里用一句话生成全新的三维训练场景：',
    wp1: '🤖 具身与巡检机器人',
    wp2: '📱 手机实时相机语音助手',
    wp3: '🏭 工厂园区与现场作业',
    wp4: '🧭 空间导览与智能穿戴',
    wp5: '⚡ 一句话生成新三维场景',

    qsKicker: '零硬件 · 零密钥 · 60 秒上手',
    qsTitle: '怎么开始用：用你的编程 Agent 打开项目，直接说话就行',
    qsSub:
      '仅需 Python 3.11+、Node.js 22.12+ 与 Chrome / Edge 浏览器，全程在 <code>127.0.0.1</code> 本机安全运行。',
    qsTabAgent: '最推荐用法 · 用 Claude Code / Codex / Cursor 打开本仓库，直接发这段自然语言',
    codeAgentPrompt: `启动 EvoRealm 并连上我的智能体 ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws。
帮我编一个 5 分钟的测试剧本：走到一半让人群挡住镜头并提问，后面再断网 8 秒；接着派一个零剧透虚拟真人进去实测互动，做完盲评后帮我的智能体自动进化一版。`,
    qsNoteAgent:
      '仓库已内置全套 Agent 技能说明（<code>.agents/skills/</code> 与 <code>.claude/skills/</code>），启动项目的编程 Agent 打开就能自动读懂并操作全流程，完全不需要你手动记命令或点界面。',
    qsTab1: '1 · 60 秒安装并打开三维可视化窗口（无需任何密钥）',
    codeQuickstart: `git clone ${GH_REPO}.git\ncd EvoRealm\npython3 -m venv .venv && source .venv/bin/activate\npip install -e .\nevorealm bootstrap --verify\nevorealm studio --port 8780`,
    qsNote1:
      '浏览器打开 <code>http://127.0.0.1:8780</code>，不用配任何密钥，就能直接观看三维世界运行或亲自走一圈。',
    qsTab2: '2 · 连入你自己的智能体（一行地址即可对接）',
    codeByok: `# 终端 1：启动你的智能体（或随仓自带的 ~195 行大模型接入样板）\nexport OPENAI_API_KEY="sk-..."\npython examples/agents/byok_openai_agent.py --port 8790\n\n# 终端 2：让三维世界连向你的智能体\nevorealm studio --port 8780 \\\n  --agent-ws ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws`,
    qsNote2:
      '任何语言写的智能体只需连上这个 WebSocket，三维世界里的实时相机画面和走动状态就会自动传给它。',
    copyBtn: '复制',
    copiedBtn: '已复制！',

    licKicker: '开源与商用说明',
    licTitle: '个人开发者、高校教学与非商业科研永久免费',
    licDesc:
      'EvoRealm 原创源码采用 <strong>PolyForm Noncommercial License 1.0.0（非商用源码开放协议）</strong>，内置的 Three.js r187（MIT）与 Poly Haven 材质（CC0-1.0）均在 <code>THIRD_PARTY_NOTICES.md</code> 中保留原许可。个人开发、高校教学、论文评测与非商业研究永久 100% 免费。',
    commTitle: '正在做商业化机器人、智能终端或企业级 Agent？',
    commDesc:
      '商业研发团队欢迎申请 <strong>企业试用评估授权</strong>、正式商业研发授权、真实传感器数据标定，或定制私有三维考题集。',
    commB1: '✓ 企业试用与正式商业授权',
    commB2: '✓ 定制三维场景与真实传感器标定',
    commB3: '✓ 私有保密考题与进化评测支持',
    commCtaBtn: '申请商业授权 / 预约企业试用',
    commRepoBtn: '查看 GitHub 仓库',
    footerTag: '在走向真实世界之前，让你的 Agent 先在这里完成自我进化。',
    footerProto: '开放连接协议文档',
    footerComm: '商业授权申请',
    footerLicense: 'PolyForm-Noncommercial-1.0.0 非商用协议 · 完整保留 MIT / CC0 第三方致谢 · 100% 本机安全运行',
    maiBadge: '麻衣学姐',
    maiOk: '知道了',
    maiMute: '安静模式',
    tips: {
      hero: ['hello', '别把它当传统软件去点菜单！直接用 Claude Code 或 Codex 打开它，说句话就能让 AI 替你搭剧本开测。'],
      demo: ['point', '这段就是本机跑起来的真实三维画面，点右上角 EN / 中文 可以切换双语实录！'],
      'pillar-script': ['point', '想测什么突发状况，直接在你的编程 Agent 里用大白话说出来，它会自动变成可重放的三维剧本。'],
      'pillar-roleplay': ['think', '进场互动的虚拟真人完全看不到后面的剧本，嫌你啰嗦真会当场插嘴打断哦！'],
      'pillar-evolve': ['think', '找茬、盲评、改代码三方分开，而且每次翻车都会存进永久考题库，绝对不会越改越退步。'],
      why: ['point', '机器人、手机实时相机应用和穿戴设备，用的都是同一根简单的 WebSocket 连接。'],
      quickstart: ['point', '直接复制最上面那段中文指令，发给你的 Claude Code 或 Codex 就能全自动跑起来！'],
      license: ['hello', '个人开发者与高校科研永久免费；商业团队点右边按钮就能一键申请企业试用。'],
    },
  },
}

let activeLang = 'en'
let currentSec = 'hero'
let maiMuted = false
let bubbleTimer = null

function applyGithubLinks() {
  const commUrl = `${GH_REPO}/issues/new?template=commercial_license.yml&title=%5BCommercial+License%5D+`
  for (const a of document.querySelectorAll('[data-gh-link="repo"]')) {
    a.href = GH_REPO
  }
  for (const a of document.querySelectorAll('[data-gh-link="commercial"]')) {
    a.href = commUrl
  }
  const protoDoc = activeLang === 'zh' ? 'docs/protocol.zh-CN.md' : 'docs/protocol.md'
  for (const a of document.querySelectorAll('[data-gh-link="protocol"]')) {
    a.href = `${GH_REPO}/blob/main/${protoDoc}`
  }
}

function updateMaiTip(sec, showBubble = false) {
  currentSec = sec || currentSec || 'hero'
  const entry = COPY[activeLang].tips[currentSec] || COPY[activeLang].tips.hero
  const [pose, msg] = entry
  const img = document.getElementById('maiImg')
  const msgEl = document.getElementById('maiMsg')
  const bubble = document.getElementById('maiBubble')
  const nextSrc = `assets/mai_${pose}.webp?${ASSET_VER}`
  if (img && img.getAttribute('src') !== nextSrc) img.setAttribute('src', nextSrc)
  if (msgEl) msgEl.textContent = msg
  if (showBubble && bubble && !maiMuted) {
    bubble.hidden = false
    clearTimeout(bubbleTimer)
    bubbleTimer = setTimeout(() => { bubble.hidden = true }, 5200)
  }
}

function setLandingLang(lang) {
  activeLang = lang === 'zh' ? 'zh' : 'en'
  const dict = COPY[activeLang]
  document.documentElement.lang = activeLang === 'zh' ? 'zh-CN' : 'en'
  document.documentElement.dataset.lang = activeLang
  document.title = dict.docTitle
  applyGithubLinks()
  try { localStorage.setItem('evorealm_site_lang', activeLang) } catch {}

  for (const el of document.querySelectorAll('[data-i18n]')) {
    const key = el.dataset.i18n
    if (dict[key] == null) continue
    if (el.tagName === 'CODE') el.textContent = dict[key]
    else el.innerHTML = dict[key]
  }

  const heroVideo = document.getElementById('heroBannerVideo')
  if (heroVideo) {
    const nextHeroVid = `assets/hero_banner_${activeLang}.mp4?${ASSET_VER}`
    const nextHeroPoster = `assets/hero_banner_${activeLang}.jpg?${ASSET_VER}`
    heroVideo.poster = nextHeroPoster
    if (heroVideo.getAttribute('src') !== nextHeroVid) {
      heroVideo.setAttribute('src', nextHeroVid)
      heroVideo.load()
      heroVideo.play().catch(() => {})
    }
  }
  const heroImg = document.getElementById('heroImg')
  if (heroImg) heroImg.src = `assets/hero_banner_${activeLang}.jpg?${ASSET_VER}`

  const video = document.getElementById('demoVideo')
  if (video) {
    const nextVideo = `assets/demo_${activeLang}.mp4?${ASSET_VER}`
    const nextPoster = `assets/studio_ar_${activeLang}.jpg?${ASSET_VER}`
    video.poster = nextPoster
    if (video.getAttribute('src') !== nextVideo) {
      video.setAttribute('src', nextVideo)
      video.load()
      video.play().catch(() => {})
    }
  }
  const stillAr = document.getElementById('stillAr')
  if (stillAr) stillAr.src = `assets/studio_ar_${activeLang}.jpg?${ASSET_VER}`
  const stillArc = document.getElementById('stillArc')
  if (stillArc) stillArc.src = `assets/studio_arcui_${activeLang}.jpg?${ASSET_VER}`
  const urlBar = document.getElementById('demoUrlBar')
  if (urlBar) {
    urlBar.textContent =
      activeLang === 'zh'
        ? 'http://127.0.0.1:8780/?lang=zh — EvoRealm 本机三维现实训练场'
        : 'http://127.0.0.1:8780/?lang=en — EvoRealm Local 3D World'
  }

  for (const btn of document.querySelectorAll('[data-set-lang]')) {
    const on = btn.dataset.setLang === activeLang
    btn.classList.toggle('active', on)
    btn.setAttribute('aria-pressed', String(on))
  }
  updateMaiTip(currentSec, false)
}

function initGhibliBreezeCanvas() {
  const canvas = document.getElementById('ghibliBreezeCanvas')
  if (!canvas) return
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  let w = 0
  let h = 0
  let dpr = 1
  const resize = () => {
    const rect = canvas.getBoundingClientRect()
    dpr = Math.min(window.devicePixelRatio || 1, 2)
    w = Math.max(1, Math.floor(rect.width))
    h = Math.max(1, Math.floor(rect.height))
    canvas.width = Math.floor(w * dpr)
    canvas.height = Math.floor(h * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  resize()
  window.addEventListener('resize', resize, { passive: true })

  // Wuthering-Waves emerald forest bokeh shimmer (strictly outside left text x<42% and Mai's face/Rokid logo x=54%..85%)
  const seeds = Array.from({ length: 12 }, (_, i) => {
    const midForest = i < 7
    return {
      leftSide: midForest,
      u0: midForest ? 0.42 + ((i * 0.021) % 0.11) : 0.87 + ((i * 0.023) % 0.11),
      v: 0.14 + ((i * 0.173) % 0.72),
      vx: 0.005 + (i % 3) * 0.002,
      vy: 0.008 + (i % 3) * 0.003,
      sz: midForest ? 2.6 + (i % 3) * 1.3 : 3.2 + (i % 3) * 1.5,
      kind: i % 3 === 0 ? 'verdantBokeh' : 'sunBokeh',
      phase: i * 0.92,
    }
  })

  const drawBokehOrb = (px, py, rad, rgb, alpha) => {
    const g = ctx.createRadialGradient(px, py, 0, px, py, rad)
    g.addColorStop(0, `rgba(${rgb}, ${(alpha * 0.34).toFixed(3)})`)
    g.addColorStop(0.68, `rgba(${rgb}, ${(alpha * 0.18).toFixed(3)})`)
    g.addColorStop(0.92, `rgba(${rgb}, ${(alpha * 0.32).toFixed(3)})`)
    g.addColorStop(1, `rgba(${rgb}, 0)`)
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(px, py, rad, 0, Math.PI * 2)
    ctx.fill()
  }

  const drawLeaf = (px, py, sz, rot, alpha) => {
    ctx.save()
    ctx.translate(px, py)
    ctx.rotate(rot)
    ctx.fillStyle = `rgba(148, 240, 108, ${(alpha * 0.78).toFixed(3)})`
    ctx.beginPath()
    ctx.moveTo(-sz * 1.4, 0)
    ctx.quadraticCurveTo(0, -sz * 0.72, sz * 1.4, 0)
    ctx.quadraticCurveTo(0, sz * 0.72, -sz * 1.4, 0)
    ctx.fill()
    ctx.restore()
  }

  const tick = (now) => {
    const t = now * 0.001
    ctx.clearRect(0, 0, w, h)

    for (const s of seeds) {
      const span = 0.11
      const base = s.leftSide ? 0.42 : 0.87
      const localU = (((s.u0 - base - t * s.vx) % span) + span) % span
      const u = base + localU
      const v = ((s.v - t * s.vy + Math.sin(t * 1.05 + s.phase) * 0.016) % 0.82 + 0.82) % 0.82 + 0.08
      const px = u * w
      const py = v * h
      const edgeFade = Math.sin(Math.PI * (localU / span)) * Math.sin(Math.PI * ((v - 0.08) / 0.82))
      const alpha = Math.max(0, Math.min(s.leftSide ? 0.62 : 0.80, edgeFade * (0.50 + 0.32 * Math.sin(t * 1.5 + s.phase))))
      if (alpha < 0.03) continue
      if (s.kind === 'leaf') {
        drawLeaf(px, py, s.sz * 0.88, t * 1.25 + s.phase, alpha)
      } else if (s.kind === 'verdantBokeh') {
        drawBokehOrb(px, py, s.sz * 2.5, '107, 255, 79', alpha)
      } else {
        drawBokehOrb(px, py, s.sz * 3.2, '255, 246, 208', alpha)
      }
    }

    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

document.addEventListener('DOMContentLoaded', () => {
  applyGithubLinks()
  const params = new URLSearchParams(window.location.search)
  let init = params.get('lang')
  if (init !== 'en' && init !== 'zh') {
    try { init = localStorage.getItem('evorealm_site_lang') } catch {}
  }
  if (init !== 'en' && init !== 'zh') {
    init = (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
  }
  try { maiMuted = sessionStorage.getItem('evorealm_mai_mute') === '1' } catch {}

  for (const btn of document.querySelectorAll('[data-set-lang]')) {
    btn.addEventListener('click', () => setLandingLang(btn.dataset.setLang))
  }
  for (const btn of document.querySelectorAll('.copy-btn')) {
    btn.addEventListener('click', async () => {
      const target = document.getElementById(btn.dataset.copyTarget)
      if (!target) return
      try {
        await navigator.clipboard.writeText(target.innerText.trim())
        const old = btn.textContent
        btn.textContent = COPY[activeLang].copiedBtn
        setTimeout(() => { btn.textContent = COPY[activeLang].copyBtn || old }, 1400)
      } catch {}
    })
  }

  const bubble = document.getElementById('maiBubble')
  const maiBtn = document.getElementById('maiBtn')
  const maiOk = document.getElementById('maiOk')
  const maiClose = document.getElementById('maiClose')
  const maiMuteBtn = document.getElementById('maiMute')
  const hideBubble = () => { if (bubble) bubble.hidden = true; clearTimeout(bubbleTimer) }
  if (maiOk) maiOk.addEventListener('click', hideBubble)
  if (maiClose) maiClose.addEventListener('click', hideBubble)
  if (maiMuteBtn) {
    maiMuteBtn.addEventListener('click', () => {
      maiMuted = true
      try { sessionStorage.setItem('evorealm_mai_mute', '1') } catch {}
      hideBubble()
    })
  }
  if (maiBtn && bubble) {
    maiBtn.addEventListener('click', () => {
      maiMuted = false
      if (!bubble.hidden) hideBubble()
      else updateMaiTip(currentSec, true)
    })
  }

  const seenSections = new Set()
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue
          const id = en.target.id || 'hero'
          currentSec = id
          if (!seenSections.has(id)) {
            seenSections.add(id)
            updateMaiTip(id, id !== 'hero' && window.innerWidth > 1280)
          } else {
            updateMaiTip(id, false)
          }
        }
      },
      { threshold: 0.32 }
    )
    for (const id of ['hero', 'demo', 'pillar-script', 'pillar-roleplay', 'pillar-evolve', 'why', 'quickstart', 'license']) {
      const el = document.getElementById(id)
      if (el) io.observe(el)
    }
  }

  setLandingLang(init)
  initGhibliBreezeCanvas()
  seenSections.add('hero')
  updateMaiTip('hero', false)
})
