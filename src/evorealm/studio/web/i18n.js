/**
 * Zero-dependency full-surface EN / 中文 localization engine for EvoRealm Web Studio.
 * - Deterministic startup priority: `?lang=en|zh` > user `localStorage` > CLI `/api/studio/runtime-defaults` > browser locale.
 * - Reversible WeakMap source-tracking (`localizeSubtree` + `MutationObserver`) so every static & dynamic DOM text node,
 *   `<option>`, `placeholder`, `title`, `aria-label`, and `alt` switches cleanly in both directions (`EN` <-> `中文`)
 *   with zero residual mixed-language strings and zero impact on headless Node `.mjs` unit tests.
 */

export const isEn = () => typeof window !== 'undefined' && window.EVOREALM_LANG === 'en'

const DICT = {
  en: {
    pageTitle: 'EvoRealm · 3D Wearable Agent Studio',
    tabAuthor: 'Live Walk & Eval',
    tabPlay: 'Replay & Audit',
    openExaminer: '8-Redline Report',
    openDiagnosis: 'Second-by-Second Proof',
    autoTest: 'Autopilot',
    openBatch: 'Batch Eval',
    takeManual: 'Take Over (WASD)',
    runCase: 'Run Frozen Exam',
    leaveCase: 'Exit to Free Walk',
    liveStart: 'Start Session',
    liveStop: 'Finish & Save',
    openSetup: 'Setup',
    whatISee: 'Wearer POV',
    optPure: 'Pure 3D',
    optAr: '45° AR HUD',
    optArc: 'Waveguide HUD',
    optTop: 'Top-Down Map',
    shootWalk: 'Snap POV',
    localPhoto: 'Upload Photo',
    mapTrail: 'Trail ',
    dirLeft: 'Left',
    dirUp: 'Up',
    dirMain: 'Center',
    dirDown: 'Down',
    dirRight: 'Right',
    arcSimNote: '5-Way Waveguide Spatial HUD Simulation (Software Preview)',
    liveField: 'Agent Telemetry',
    waitingStart: 'Ready — click Start Session or walk inside',
    thoughtTitle: 'Agent Decisions · Director',
    actionTitle: 'Device Wire · Receipts',
    wireNote: 'Real wire protocol frames & hardware twin state only',
    dialogueTitle: 'Wearable Audio & Subtitles',
    capsuleIdle: 'Idle',
    interruptBtn: 'Interrupt',
    qShort: 'Brief',
    qDetail: 'Detailed',
    qQuiet: 'Quiet',
    qResume: 'Resume',
    utterancePlaceholder: 'Speak or ask your glasses anything… (Enter)',
    withPhotoLabel: 'With POV Photo',
    sendBtn: 'Send',
    visionTitle: 'Glasses Camera',
    autoCaptureLabel: 'Spare Capture',
    noShotYet: 'No frame captured yet',
    perceptionTitle: 'Spatial Perception',
    pLabels: ['Hall', 'Zone', 'Point', 'Gait', 'Frame'],
    bleTitle: 'BLE Beacons',
    bleBtns: ['Hi', 'Std', 'Low', 'Min'],
    wifiTitle: 'Wi-Fi Link',
    wifiBtns: ['Full', 'Good', 'Weak', 'Min'],
    disconnectBtn: 'Cut Link',
    twinTitle: 'Digital Twin · Arrival & Watchdogs',
    noiseBtns: ['Quiet', 'Lively', 'Crowded'],
    noiseToggle: 'Noise Sim',
    unwornBtn: 'Take Off',
    bgBtn: 'Background',
    setupHeading: 'Setup & Agent Target',
    closeText: 'Close',
    examinerTitle: '8-Redline Examiner Report',
    diagnosisTitle: 'Second-by-Second Proof ',
    frozenCasesTitle: 'Frozen Benchmark Cases',
    serviceHeading: 'Agent Connection & Voice',
    targetDemo: 'Built-in Zero-Key Demo Agent',
    targetCustom: 'Custom External WebSocket Agent (--agent-ws)',
    executeWalk: 'Enter 3D World',
  },
  zh: {
    pageTitle: 'EvoRealm · 智能眼镜 3D 仿真与自进化工作台',
    tabAuthor: '实走评估',
    tabPlay: '回放复盘',
    openExaminer: '体检总表',
    openDiagnosis: '当秒取证',
    autoTest: '自动测试',
    openBatch: '后台批测',
    takeManual: '接管手动',
    runCase: '运行当前冻结剧本',
    leaveCase: '退出回自由走',
    liveStart: '开始导览',
    liveStop: '结束并保存',
    openSetup: '设置与调试',
    whatISee: '我看到什么',
    optPure: '纯 3D',
    optAr: '45° AR 框',
    optArc: 'ArcUI 眼镜',
    optTop: '俯视',
    shootWalk: '拍当前视角',
    localPhoto: '传实拍图',
    mapTrail: '轨迹 ',
    dirLeft: '左看',
    dirUp: '抬头',
    dirMain: '正前',
    dirDown: '低头',
    dirRight: '右看',
    arcSimNote: 'ArcUI 空间画布与五向交互软件仿真（非光学焦平面实测）',
    liveField: '导览现场',
    waitingStart: '等待你开始导览',
    thoughtTitle: '智能体在想什么 · 判断',
    actionTitle: '智能体实际做了什么 · 动作',
    wireNote: '仅显示真实协议帧与设备状态 · 外部隐藏推理不可见',
    dialogueTitle: '导览对话',
    capsuleIdle: '安静中',
    interruptBtn: '打断',
    qShort: '简短',
    qDetail: '详细',
    qQuiet: '安静',
    qResume: '继续',
    utterancePlaceholder: '想问点什么？输入后按回车',
    withPhotoLabel: '带图',
    sendBtn: '发送',
    visionTitle: '视觉',
    autoCaptureLabel: '低频备图',
    noShotYet: '暂无拍摄图',
    perceptionTitle: '公共感知层',
    pLabels: ['展厅', '子区', '点位', '动作', '本次图'],
    bleTitle: '蓝牙',
    bleBtns: ['强', '标', '弱', '极'],
    wifiTitle: 'Wi-Fi',
    wifiBtns: ['满', '良', '弱', '极'],
    disconnectBtn: '断网',
    twinTitle: '数字孪生 · 到位与设备观测',
    noiseBtns: ['安静', '热闹', '人声鼎沸'],
    noiseToggle: '噪音细项',
    unwornBtn: '摘镜',
    bgBtn: '切后台',
    setupHeading: '设置与调试',
    closeText: '关闭',
    examinerTitle: '考官一页纸体检表',
    diagnosisTitle: '当秒取证 ',
    frozenCasesTitle: '冻结剧本 · 本机',
    serviceHeading: '智能体连接与音色',
    targetDemo: '内置零密钥双语演示脑',
    targetCustom: '自定义外部 WebSocket 智能体',
    executeWalk: '进入 3D 实走',
  },
}

const ZH_TO_EN_EXACT = {
  // Static & structural UI
  '工作模式': 'Workspace mode',
  '实走评估': 'Live Walk & Eval',
  '回放复盘': 'Replay & Audit',
  '当前回放': 'Current replay',
  '回放来源': 'Replay provenance',
  '体检总表': '8-Redline Report',
  '当秒取证': 'Second-by-Second Proof',
  '取消': 'Cancel',
  '关闭': 'Close',
  '详情': 'Details',
  '停止': 'Stop',
  '保存并进入实走': 'Save & Enter Walk',
  '连接中': 'Connecting…',
  '正在连接导览…': 'Connecting to Agent…',
  '加载回放': 'Load Replay',
  '视角': 'Viewport mode',
  '正在加载展厅…': 'Loading 3D world…',
  '画布较窄 · 取景框左右裁切，拍照仍为完整 16:9': 'Narrow canvas · Preview cropped on sides; captured frames remain full 16:9',
  'ArcUI 空间画布': 'Waveguide Spatial HUD',
  '状态说明': 'Telemetry help',
  '连接被替换，请保存本次实走。': 'Session superseded — please save this run.',
  '仅显示真实协议帧与设备状态 · 云端隐藏推理不可见': 'Real wire protocol frames & hardware twin state only',
  '仅显示真实协议帧与设备状态 · 外部隐藏推理不可见': 'Real wire protocol frames & hardware twin state only',
  '对话记录': 'Conversation log',
  '实走提问': 'Ask your glasses',
  '设备仿真与外界环境': 'Wearable Twin & Environment',
  '设备仿真与展厅环境': 'Wearable Twin & Venue Environment',
  '视觉 · 眼镜相机': 'Vision · Glasses Camera',
  '自动拍图': 'Auto Capture',
  '低频备图': 'Spare Capture',
  '无自动拍图': 'Manual Only',
  '放大最近拍摄图': 'Enlarge latest frame',
  '最近拍摄图': 'Latest Captured Frame',
  '最近采集帧': 'Latest Captured Frame',
  '最近六张设备拍摄图': 'Last 6 captured frames',
  '虚拟相机预览': 'Virtual camera preview',
  '关联相机帧': 'Associated camera frame',
  '提问附图': 'Attached POV frame',
  '机会备图间隔至少 12 秒，按需补拍和停稳识别独立控制': 'Opportunistic spare capture >=12s interval; on-demand & motion-stop capture run independently',
  '停稳后自动拍图': 'Auto-capture after settling',
  '现网模式不支持自动拍图，可手动拍摄': 'Manual snap only in baseline mode',
  '公共感知层与多模态视觉判断': 'Spatial Perception & Multimodal Grounding',
  '等待感知': 'Pending',
  '实时': 'LIVE',
  '回放': 'REPLAY',
  '等待感知数据': 'Waiting for spatial perception',
  '当前目标未接入公共感知层': 'Spatial perception not attached',
  '等待大模型判断': 'Waiting for VLM decision',
  '等待可见的导览判断': 'Waiting for director decision',
  '点击展开或收起完整判断': 'Click to expand or collapse rationale',
  '暂无模型原话': 'No model rationale',
  '蓝牙信号强度': 'BLE signal strength',
  '强': 'Strong',
  '标准': 'Standard',
  '标': 'Std',
  '偏弱': 'Weak',
  '弱': 'Weak',
  '极弱': 'Minimal',
  '极': 'Min',
  '无信号': 'No Signal',
  '等待物理信标': 'Scanning BLE…',
  'Wi-Fi信号强度': 'Wi-Fi signal strength',
  '模拟断网': 'Simulate link drop',
  '恢复联网': 'Restore link',
  '重新连接': 'Reconnect',
  '断网': 'Cut Link',
  '恢复': 'Restore',
  '重连': 'Reconnect',
  '待连接': 'Idle',
  '在线': 'Online',
  '已连接': 'Connected',
  '断连': 'Disconnected',
  '满格 · 无额外延迟': 'Full bars · No extra latency',
  '满格': 'Full',
  '满': 'Full',
  '良好': 'Good',
  '良': 'Good',
  '弱网': 'Weak',
  'V1 · 到位与设备观测': 'Digital Twin · Arrival & Watchdogs',
  '按需补拍': 'On-Demand Frames',
  '停稳识别': 'Motion-Stop Capture',
  '复评节点': 'Checkpoints',
  '运动与展厅环境': 'Locomotion & Ambience',
  '里程': 'Odometer',
  '速度': 'Speed',
  '步速': 'Walk pace',
  '缓步': 'Stroll',
  '逛展': 'Museum',
  '常走': 'Normal',
  '快走': 'Brisk',
  '慢走': 'Slow',
  '停留': 'Hold',
  '静止': 'Stopped',
  '停步': 'Stopped',
  '跑': 'Jog',
  '手动慢跑': 'Manual jog',
  '看战车': 'View Chariot',
  '东门外': 'East Plaza',
  '西门前': 'West Exit',
  '已上报步态': 'Reported gait',
  '稳态 · 60s': 'Stable · 60s',
  '已稳 · 60s': 'Stable · 60s',
  '未稳 · 60s': 'Moving · 60s',
  '物理真态': 'Ground Truth',
  '模拟端侧': 'Wearable Twin',
  '蓝牙': 'BLE',
  '导览': 'Guide',
  '导游': 'Guide',
  '问答': 'Q&A',
  '沉默': 'Silence',
  '走动压后': 'Walk Hold',
  '静音': 'Muted',
  '展厅噪音': 'Venue noise',
  '安静': 'Quiet',
  '热闹': 'Lively',
  '热闹展厅': 'Lively Hall',
  '人声鼎沸': 'Crowded',
  '人声鼎沸（大高峰）': 'Peak Crowd',
  '摘镜': 'Take Off',
  '重戴': 'Put On',
  '切后台': 'Background',
  '噪音细项': 'Noise Sim',
  '噪音说明': 'Noise sim help',
  '人声底噪': 'Crowd Bed',
  '底噪音量': 'Ambience volume',
  '定时串音干扰': 'Periodic Chatter Bleed',
  '仅手动触发': 'Manual trigger only',
  '仅剧本串音': 'Scripted bleed only',
  '每 15 秒': 'Every 15s',
  '每 45 秒': 'Every 45s',
  '咳嗽误触发': 'Cough Trigger',
  '路人串音': 'Passerby Bleed',
  // Help popovers
  '判断栏展示导览服务返回的选段建议、照片理解和处理进度。动作栏记录实际起播、传图和设备回执。思考时间从提问发出算到收到播报指令，包含网络等待。沉默时间从导览连接或上一段停播算起。':
    'Decisions shows segment selection, visual grounding, and director status returned by the agent. Receipts logs actual speech playback, frame uploads, and device acks. Think time measures send-to-speech latency; silence timer counts from connect or last speech end.',
  '切换展厅会自动播放人声。人声底噪只影响本地听感。定时串音干扰需单独开启。热闹展厅每 45 秒触发一次，串音概率 20%。人声鼎沸每 15 秒触发一次，串音概率 45%。咳嗽仅记在本地，串音会作为路人的话送给导览服务。':
    'Switching noise level plays local gallery crowd audio (local ear only). Enable Periodic Chatter Bleed to inject nearby passerby speech into the agent: Lively fires every 45s (20% bleed), Crowded fires every 15s (45% bleed). Coughs stay local.',
  // Footer & replay
  '后退一秒': 'Back 1s',
  '前进一秒': 'Forward 1s',
  '播放': 'Play',
  '暂停': 'Pause',
  '倍速': 'Playback speed',
  '异常分级': 'Issue severity',
  '红': 'Red',
  '黄': 'Amber',
  '绿': 'Green',
  '提示': 'Info',
  '上一条异常': 'Prev Issue',
  '下一条异常': 'Next Issue',
  '行程时间': 'Timeline',
  '本段无录制音频': 'No recorded audio clip',
  '录制语音': 'Recorded audio',
  // Route Editor & Generator & Virtual Camera
  '路线编排': 'Route Editor',
  '新建空白路线': 'New Blank Route',
  '路线与航点': 'Route & Waypoints',
  '左键空白处添加航点，拖动调整位置。右键只选中已有航点，点击「添加事件」确认。':
    'Left-click walkable corridor to add waypoints; drag to move. Right-click selects an existing waypoint—click "Add Event" to attach.',
  '路线名称': 'Route Name',
  '航点': 'Waypoint',
  '步态与视线': 'Gait & Gaze',
  '前往下一点': 'Gait to Next',
  '停留秒数': 'Hold (s)',
  '朝向 °': 'Yaw °',
  '俯仰 °': 'Pitch °',
  '航点事件': 'Waypoint Events',
  '事件': 'Event',
  '转头背对坑 / 人墙': 'Turn Away / Crowd Wall',
  '挤人群 · 走两秒停四秒': 'Crowd Shuffle · 2s Walk / 4s Stop',
  '拍照': 'Snap Photo',
  '游客提问': 'Wearer Question',
  '简短': 'Brief',
  '详细': 'Detailed',
  '继续': 'Resume',
  '转入后台': 'App Background',
  '单击打断': 'Tap to Interrupt',
  '语音故障': 'TTS Failure',
  '仅字幕': 'Subtitle Fallback Only',
  '丢指令确认': 'Drop Command Ack',
  '丢终态回执': 'Drop Terminal Receipt',
  '蓝牙停扫': 'Suspend BLE Scan',
  '询问剩余时间': 'Ask Remaining Time',
  '弱网断连': 'Weak-Link Drop',
  '出坑绕路': 'Exit & Detour Outside',
  '事件秒数': 'Duration (s)',
  '游客问题': 'Wearer question',
  '这里有什么看点？': 'What should I look at here?',
  '提问时拍照': 'Attach POV photo',
  '添加事件': 'Add Event',
  '删除航点': 'Delete Waypoint',
  '保存路线': 'Save Route',
  '导出 JSON': 'Export JSON',
  '随机测试路线': 'Random Route Generator',
  '策略': 'Strategy',
  '种子': 'Seed',
  '换个种子': 'Reroll Seed',
  '随机生成': 'Generate',
  '虚拟相机': 'Virtual Camera',
  '采样时刻': 'Sample timestamp',
  '下载 JPEG': 'Download JPEG',
  '上传帧包': 'Upload Frame Pack',
  // Setup, Autopilot & Batch dialogs
  '冻结剧本 · 本机': 'Frozen Benchmark Cases',
  '冻结剧本': 'Frozen benchmark case',
  '选择本地冻结剧本': 'Select a frozen benchmark case…',
  '刷新': 'Refresh',
  '运行时会调用真实导览服务。': 'Runs live against the selected Agent target.',
  '本机暂无剧本，请先用项目 Skill 发布。': 'No frozen cases found locally — run bootstrap first.',
  '只读预览': 'Read-only preview',
  '查看 3D 与路线图': 'Inspect 3D & Route Map',
  '导览服务与音色': 'Agent Connection & Voice',
  'Agent 连接与音色': 'Agent Connection & Voice',
  '智能体连接与音色': 'Agent Connection & Voice',
  '目标': 'Target',
  '导览目标': 'Agent target',
  '协议': 'Protocol',
  '协议档位': 'Protocol profile',
  'V1 数字孪生': 'V1 Digital Twin',
  '音色': 'Voice',
  '播报音色': 'TTS voice',
  '女声（默认）': 'Female (Default)',
  '男声': 'Male',
  '测试订单号': 'Session Token',
  '已核实测试订单号': 'Optional session token',
  '到位自动开讲，不发口令': 'Auto-activate on arrival (commandless)',
  '支持按需补拍': 'Allow agent on-demand frame requests',
  '未来密集信标（未标定压力场景）': 'Future dense BLE beacons (uncalibrated stress)',
  '未来密集信标（未标定压力场景，关闭仅出入口）': 'Future dense BLE beacons (off = entrance/exit 580/585 only)',
  '关闭时按现网出入口 580 / 585 扫描，馆内中途戴镜可能无信标。':
    'When off, only entrance/exit beacons 580 & 585 broadcast; putting glasses on mid-hall may see empty BLE scans.',
  '手动拍照使用精确模式': 'High-precision manual snap',
  '停稳对准展品时自动识别': 'Auto-recognize on motion settle',
  '测试在播并发停稳上报': 'Report motion-stop while speaking',
  '故障注入': 'Fault Injection',
  '相机忙': 'Camera busy',
  '按需补拍无响应': 'Silent drop on get_frame',
  '冷启动': 'Cold start',
  '正常': 'Normal',
  '1 秒': '1 s',
  '2 秒': '2 s',
  '3 秒': '3 s',
  '上传额外延迟（毫秒）': 'Extra upload latency (ms)',
  '未绑定信标排第一': 'Unbound stray beacon ranked #1',
  '重连时重放 20 分钟前的室外定位': 'Replay 20-min stale outdoor GPS on reconnect',
  '启动时自动说「开始导览」': 'Auto-send "Start Tour" on connect',
  '说「开始导览」': 'Send "Start Tour"',
  '放弃本次实走': 'Discard Session',
  '连接与技术详情': 'Connection & Wire Details',
  '场景、路线与画面微调': 'World, Route & Camera Tuning',
  '场地': 'World / Venue',
  '路线': 'Route',
  '编辑视图': 'Editor view',
  '← 返回 3D 实走': '← Back to 3D Walk',
  '2D 地图编排': '2D Floorplan Editor',
  '进入 2D 编排': 'Edit in 2D',
  '空白路线': 'Blank Route',
  '导览任务': 'Session Goal',
  '按路线设定': 'Use route default',
  '开始导览3分钟': 'Start 3-min tour',
  '开始导览10分钟': 'Start 10-min tour',
  '开始导览15分钟': 'Start 15-min tour',
  '开始导览20分钟': 'Start 20-min tour',
  '开始导览40分钟': 'Start 40-min tour',
  '开始导览45分钟': 'Start 45-min tour',
  '开始导览55分钟': 'Start 55-min tour',
  '采样条件': 'RF / Sensor Condition',
  '端侧故障孪生': 'Device Fault Twin',
  '无漂移': 'Ideal (Zero Drift)',
  '常规噪声': 'Realistic Noise',
  '强射频干扰与连续遮挡': 'Harsh RF & Continuous Occlusion',
  '高干扰': 'High Stress',
  '仅传统定位': 'Legacy Positioning Only',
  '采样设备': 'Device Tier',
  '满血增强档': 'Full Motion + BLE Twin',
  '增强运动档': 'Enhanced Motion Tier',
  '现网基线 v10': 'Baseline v10',
  '现网基线': 'Baseline',
  '人群密度': 'Crowd Density',
  '沿用路线': 'Route default',
  '宽松 0.2': 'Light 0.2',
  '常规 0.5': 'Moderate 0.5',
  '拥挤 0.80': 'Crowded 0.80',
  'WASD 移动 · 拖拽转头 · Shift 跑': 'WASD move · Drag look · Shift jog',
  '· R 展开': ' · R expand',
  '视野': 'Camera FOV',
  '视野 45°': 'FOV 45°',
  '视野 48°': 'FOV 48°',
  '视野 58°': 'FOV 58°',
  '视野 75°': 'FOV 75°',
  '展厅光照': 'Hall lighting',
  '一号坑 3D 光照 · 影响取景与抓拍': '3D museum lighting · affects POV & frame captures',
  '正常馆内': 'Normal Indoor',
  '晴天强光': 'Bright Daylight',
  '阴天暗光': 'Overcast Dim',
  '步态晃动': 'Head-bob',
  '照片大小': 'Capture resolution',
  '锁定鼠标': 'Pointer Lock',
  '试演左右屏': 'Preview Side Screens',
  '实拍照片集': 'Real Photo Pack',
  '纯 3D（默认）': 'Pure 3D Render (Default)',
  '录制与预设剧本': 'Route Recording & Scripted Events',
  '开始录制': 'Record Walk',
  '停止并进入实走': 'Stop & Enter Walk',
  '停止并进入编排': 'Stop & Open Editor',
  '录制与实走快捷键': 'Recording & live walk shortcuts',
  'V 提问': 'V Ask',
  'P 拍照': 'P Snap',
  'T 停 30 秒': 'T Hold 30s',
  'Shift+T 停 120 秒': 'Shift+T Hold 120s',
  'X 模拟断网 / 恢复联网': 'X Drop / Restore Link',
  '1 简短': '1 Brief',
  '2 详细': '2 Detailed',
  '3 安静': '3 Quiet',
  '4 继续': '4 Resume',
  '剧本事件': 'Scripted Events',
  '自动触发预设剧本': 'Auto-fire scripted events',
  '剧本触发方式': 'Script trigger mode',
  '按时间推进（只触发后续事件）': 'By route clock (upcoming events)',
  '按位置靠近 (2.5m)': 'By proximity (within 2.5m)',
  '无预设事件，可随时提问或拍照': 'No scripted events — ask or snap anytime',
  '立即触发': 'Fire Now',
  '底层审计与抓包': 'Low-Level Sensor Audit & Wire',
  '运动转化': 'Motion Pipeline ',
  '相机对照': 'Camera Match ',
  '等待抓拍': 'Waiting for capture',
  '抓拍当前视角': 'Snap Current POV',
  '沿线采样': 'Sample Along Route',
  '导览运行日志（只读脱敏）': 'Agent Runtime Log (Read-Only Redacted)',
  '真实 WSS / 本地 WS 抓包': 'Live WebSocket Wire Frames',
  '后台批测': 'Batch Eval',
  '继续剩余队列': 'Resume Remaining Queue',
  '停止批测': 'Stop Batch',
  '选择路线': 'Select Routes',
  'S22 回归套餐': 'S22 Regression Suite (3)',
  '从东门外走入开场': 'Walk in from East Plaza entrance',
  '，取消则从首个内区航点戴镜': ' (uncheck to put glasses on mid-visit inside hall)',
  '低频备图（默认关）': 'Opportunistic spare capture (default off)',
  '免口令开场（入馆蓝牙与视觉触发）': 'Commandless arrival start (BLE + vision auto-trigger)',
  '免口令开场（仅靠入馆蓝牙 + 视觉触发）': 'Commandless arrival start (BLE + vision auto-trigger)',
  '勾选后不发送开场口令，用于观察入馆蓝牙和视觉能否触发导览。仅听到欢迎语时，全程讲解尚未开始。':
    'When checked, no "Start Tour" voice command is sent—tests whether indoor BLE + visual arrival triggers proactive guidance automatically.',
  '确认开始后台批测': 'Start Headless Batch Eval',
  '自动测试': 'Autopilot',
  '测试路线': 'Test Route',
  '戴镜入场': 'Entry Mode',
  '从东门外走入': 'Walk in from East Plaza',
  '中途戴镜，从首个内区航点开始': 'Put on mid-visit at first indoor waypoint',
  '将连接真实导览服务并保存回放。按 WASD 或方向键可随时接管。':
    'Connects to live Agent target and saves full replay. Press WASD or arrow keys anytime to take manual control.',
  '开始自动测试': 'Start Autopilot',
  '对比另一场': 'Compare against ',
  '不对比': 'No comparison',
  '听感红线审计 (ux_audit)': 'Audio & Pacing Redline Audit (ux_audit)',
  '查看回放': 'Open Replay',
  '实走预览': 'Live Walk Preview',
  '真导览实走': 'Live Agent Session',
  '导览连接中': 'Connecting to Agent',
  '2D 路线编排': '2D Route Editor',
  '正在检查本地照片集…': 'Scanning local photo packs…',
  '暂时无法读取照片集，仍可使用纯 3D。': 'Photo packs unavailable — using Pure 3D render.',
  '匹配同区照片后上传，未匹配时使用 3D 画面。': 'Uploads zone-matched real photos; falls back to 3D render when unmatched.',
  '把 480×270 或 720×720（含人照将人脸简单打码）JPEG 与 pack.json 放入 logs/evorealm-studio/photo_packs/<名称>/ 后刷新':
    'Place 480×270 or 720×720 JPEGs (faces blurred) + pack.json under logs/evorealm-studio/photo_packs/<name>/ and refresh.',
  // Venues, zones, landmarks, routes, strategies, cases
  '兵马俑一号坑': 'Terracotta Pit 1',
  '一号坑': 'Terracotta Pit 1',
  '旧金山亚洲艺术博物馆（模拟展厅）': '3-Gallery Art Museum (Simulated)',
  '旧金山亚洲艺术博物馆': '3-Gallery Art Museum',
  '三展厅艺术博物馆': '3-Gallery Art Museum',
  '东端高台': 'East Overlook',
  '东端观景高台': 'East Overlook',
  '东端': 'East Overlook',
  '北侧廊道': 'North Corridor',
  '北廊': 'North Corridor',
  '南侧廊道': 'South Corridor',
  '西端修复区': 'West Restoration',
  '修复区': 'Restoration Zone',
  '修复台': 'Conservation Bench',
  '拼对作业台': 'Reassembly Bench',
  '彩绘保护台': 'Pigment Bench',
  '拼接工作台': 'Joinery Bench',
  '前锋队列': 'Vanguard Ranks',
  '阵列前锋': 'Vanguard Ranks',
  '前排陶俑': 'Front-Row Warriors',
  '纵队': 'Battle Columns',
  '北侧俑阵': 'North Flank Ranks',
  '南侧俑阵': 'South Flank Ranks',
  '隔梁': 'Rammed-Earth Partitions',
  '过洞': 'Paved Trenches',
  '未发掘土方': 'Unexcavated Earth',
  '东侧馆外广场': 'East Exterior Plaza',
  '东门外广场': 'East Exterior Plaza',
  '入馆通道': 'Approach Gates',
  '西侧馆外广场': 'West Exterior Plaza',
  '馆外出口': 'Exterior Exit',
  '西侧出口': 'West Exit',
  '西门出口': 'West Exit',
  '东端服务门厅': 'East Service Lobby',
  '东端服务出口': 'East Service Exit',
  '栏杆前': 'Front Railing',
  '背对坑': 'Facing Away',
  '沿线': 'Along Path',
  '入口': 'Entrance',
  '出口': 'Exit',
  '陶器厅': 'Ceramics Gallery',
  '织物厅': 'Textiles Gallery',
  '书画厅': 'Paintings Gallery',
  '青釉罐展柜': 'Celadon Jar Vitrine',
  '织锦展柜': 'Silk Brocade Vitrine',
  '山水画展柜': 'Landscape Scroll Vitrine',
  '陶器、织物与书画三厅漫游': 'Ceramics, Textiles & Paintings 3-Gallery Walk',
  '东台到修复区 · 3 分钟演示': 'East Overlook to Restoration · 3-Min Demo',
  '快逛两圈，三处短停': 'Quick Two-Lap Loop with 3 Short Stops',
  '人墙、堵停与折返补拍': 'Crowd Wall, Stalls & Turn-Back Re-Snap',
  '高频插问、静音、西门休息与弱网': 'Frequent Interrupts, Mute, West-Gate Break & Weak Wi-Fi',
  '慢看军阵与修复细节': 'Deep Walk: Battle Formation & Conservation Details',
  '一号坑端侧协议故障孪生 · 断连续播与佩戴切换': 'Wearable Protocol Fault Twin · Drop Resume & Wear Toggle',
  'S22 · 密集追问与打断': 'S22 · Rapid Follow-Up Q&A & Barge-In',
  'S22 · 旺季人墙与栏杆穿行': 'S22 · Peak Crowd Wall & Railing Squeeze',
  'S22 · 西门暂离与回馆': 'S22 · West-Exit Detour & Seamless Return',
  '随机综合巡游': 'Random Mixed Walkthrough',
  '随机挤人群压测': 'Random Crowd-Wall Stress',
  '随机高频折腾（插问＋静音＋断连＋出坑）': 'Random Chaos (Barge-In + Mute + Drop + Detour)',
  '随机高频折腾（馆内）': 'Random Indoor Chaos',
  '随机极速快逛（12–15 min）': 'Random Express Walk (12–15 min)',
  '随机深度慢逛（35–45 min）': 'Random Deep Slow Walk (35–45 min)',
  '随机旺季挤栏杆（50 分钟）': 'Random Peak-Crowd Railing Walk (50 min)',
  '入门 · 讲中打断、换题材、赶车与追问': 'Quickstart · Mid-Speech Barge-In, Topic Shift, Rush & Follow-Up',
  '阶段四 · 复图、局部展开、偏好覆盖与道别': 'Stage 4 · Photo Reuse, Detail Zoom, Style Override & Farewell',
  '耐力 · 50 分钟全景问答、暂离与续讲': 'Endurance · 50-Min Full Hall Q&A, Detour & Stateful Resume',
  '自由漫游 · 5 分钟东台至北廊': 'Free Walk · 5-Min East Overlook to North Corridor',
  '无预设底图：一号坑五展区自由探索底图（11.5分钟）': 'Open Canvas · 11.5-Min Five-Zone Free Exploration',
  '无预设底图：一号坑完整50分钟真人自由慢逛全景底图': 'Open Canvas · 50-Min Full-Hall Unscripted Slow Walk',
  // Live telemetry, twin & examiner labels
  '到位开团': 'Arrival Auto-Activated',
  '导览进行中': 'Session active',
  '导览已结束': 'Session ended',
  '导览已暂停': 'Session paused',
  '等待你开始导览': 'Ready — click Start Session or walk inside',
  '等待到位开团': 'Waiting for arrival auto-activation',
  '安静中': 'Idle',
  '播报中': 'Speaking',
  '正在合成语音': 'Synthesizing…',
  '上传图片中': 'Uploading frame…',
  '等待统筹决策': 'Waiting for director decisions',
  '未见双迎宾指令': 'Clean (no double-welcome)',
  '疑似重复 · 需复核': 'Duplicate welcome suspected',
  '未判定': 'N/A',
  '部分未判定': 'Partial N/A',
  '部分Pending': 'Partial N/A',
  '无记录': 'n/a',
  '缺证': 'n/a',
  '未知': 'unknown',
  '是': 'Yes',
  '否': 'No',
  '待核': 'Needs review',
  '等待': 'Idle',
  '暂无传感数据': 'No sensor telemetry',
  '无可判定提问': 'No evaluable Q&A turns',
  '无纯调节确认': 'No pure control commands',
  '无可核实的打断续讲': 'No verifiable interrupt-resume pairs',
  '无完整可判定间隔': 'No complete silence intervals',
  '未满足长逛及结束条件': 'Short run or unclosed session',
  '无可核实现场图': 'No verifiable live frames',
  '无可判定暂离记录': 'No detour events in session',
  '无可核实的在播停稳样本': 'No motion-stop events during speech',
  '委托时长或结尾证据不足，或提前离场': 'Short observation window or manual stop before target duration',
  '离线回放': 'Offline fixture replay',
  // Examiner rows
  '考官一页纸体检表': '8-Redline Examiner Report',
  '体验红线': '8 Behavioral Redlines',
  '行程概览': 'Session Overview',
  '实走时长': 'Session Duration',
  '实走里程': 'Walked Distance',
  '真实智能体': 'Live Agent',
  '导览版本': 'Agent Version',
  '协议版本': 'Protocol Version',
  '控制方式': 'Control Mode',
  '手动实走': 'Interactive Manual Walk',
  '前台自动测试': 'Foreground Autopilot',
  '后台自动批测': 'Headless Batch Eval',
  '完成情况': 'Completion',
  '采样缺口': 'Sensor Gaps',
  '页面隐藏': 'Tab Hidden Time',
  '最大路线偏差': 'Max Path Deviation',
  '渲染器': 'WebGL Renderer',
  '预设事件': 'Scripted Events',
  '接管时刻': 'Manual Takeover At',
  '数字孪生 · 单统筹': 'Digital Twin · Wearable Watchdogs',
  '入场': 'Entry Mode',
  '东门外走入': 'East Plaza Approach',
  '中途戴镜': 'Mid-Visit Put-On',
  '信标布局': 'BLE Beacon Layout',
  '现网出入口 · 580 / 585': 'Entrance / Exit · 580 & 585',
  '未来密集 · 未标定压力场景': 'Dense Stress Layout (Uncalibrated)',
  '跨坑混入 / 最近码命中': 'Cross-Hall Bleed / Nearest-Beacon Hit',
  '到达起点': 'Reached Entry Point',
  '首次馆内高置信定位': 'First High-Confidence Indoor Fix',
  '自动开团': 'Auto-Activated At',
  '导览首声': 'First Speech Audio At',
  '开团前走过的路线': 'Pre-Activation Walk Window',
  '途中补开': 'Late Mid-Walk Activation',
  '版本': 'Agent Build',
  '首个馆内信标至开团': 'First Indoor Beacon → Activation',
  '同拍迎宾（30 秒筛查）': 'Double-Welcome Guard (30s Window)',
  '同拍迎宾（30 s筛查）': 'Double-Welcome Guard (30s Window)',
  '统筹决策': 'Director Decisions',
  '复评': 'Checkpoints',
  '协议下行请求': 'Downlink get_frame Requests',
  '协议终态': 'Frame Protocol Terminal States',
  '抓拍任务送达 / 总数': 'On-Demand Frames Delivered / Total',
  '抓拍任务delivered / 总数': 'On-Demand Frames Delivered / Total',
  '抓拍任务送达率': 'On-Demand Frame Delivery Rate',
  '抓拍任务delivered率': 'On-Demand Frame Delivery Rate',
  '命中（含搭车）': 'Frame Hits (incl. Shared)',
  '搭车': 'Shared Foreground Hits',
  '拒拍或失败': 'Rejected or Failed Captures',
  '拒拍或failed': 'Rejected or Failed Captures',
  '超时': 'Expired',
  '未见回执': 'Missing Receipt',
  '起播中抑制 / 停稳观测': 'Starting-Speech Suppressed / Motion Stops',
  '起播中发出': 'Starting-Speech Sent',
  '在播发出': 'Mid-Speech Sent',
  '在播抑制 / 停稳观测': 'Mid-Speech Suppressed / Motion Stops',
  '静默发出 / 停稳观测': 'Idle Sent / Motion Stops',
  '游客听感与交付': 'Wearer Audio & Pacing',
  '实际无声 / 最长连续': 'Total Silence / Longest Gap',
  '主线中断（含前景覆盖）': 'Mainline Interruption (incl. Q&A)',
  '无声归因': 'Silence Attribution',
  '初始委托': 'Target Tour Budget',
  '方法默认时长': 'Agent Default Budget',
  '计划 / 起播 / 完播段数': 'Planned / Started / Finished Beats',
  '讲解完成度': 'Narration Delivery',
  '导览起播': 'Proactive Beats Started',
  '完播': 'Completed Cleanly',
  '被打断': 'Interrupted by Wearer',
  '出入口蓝牙播报': 'Entrance / Exit BLE Welcomes',
  '问答次数': 'Q&A Turns Answered',
  '提问到起播中位（含传图）': 'Median Q&A-to-Audio Latency (incl. Upload)',
  '语音流畅度': 'Speech Smoothness',
  '热备命中': 'Warm TTS Cache Hit',
  '起播中位延迟': 'Median Audio Start Latency',
  '起播最慢延迟': 'Max Audio Start Latency',
  '失败音轨': 'Failed Audio Tracks',
  'failed音轨': 'Failed Audio Tracks',
  '统筹调用': 'Director Invocations',
  '多模态导演表现': 'Multimodal Director Grounding',
  '总调用': 'Total Calls',
  '带图占比': 'With-Frame Ratio',
  '视觉落地 / 可判断': 'Visually Grounded / Evaluable',
  '视觉落地': 'Visually Grounded',
  '画面不适暂缓': 'Held (Unsuitable View)',
  '暂缓': 'Holds',
  '限流': 'Rate-Limited',
  '降级': 'Fallbacks',
  '平均推理耗时': 'Mean Inference Latency',
  '过期': 'Expired Advice',
  '其他降级': 'Other Fallbacks',
  '抓拍与网络': 'Camera Captures & Network',
  '3D 渲染': '3D Render Frames',
  '实拍集': 'Photo-Pack Frames',
  '本地实拍': 'Uploaded Local Photos',
  '自动及剧本抓拍': 'Auto & Scripted Captures',
  '手动及带图提问': 'Manual & Q&A Captures',
  '成功重连': 'Successful Reconnects',
  '信号调整': 'Signal Profile Changes',
  '状态收口': 'Session Closeout',
  '待补回执': 'Pending Receipts',
  '声音干扰': 'Acoustic Bleed Injections',
  '异常提示': 'Runtime Warnings',
  '导览已连接': 'Connected',
  '演示样板': 'Demo Fixture',
  '无': 'None',
  '完整': 'Complete',
  '未提供': 'n/a',
  '未提供原因': 'No rationale provided',
  '问答慢': 'Q&A Latency',
  'Q&A慢': 'Q&A Latency',
  '纯调节确认慢': 'Control Ack Latency',
  '打断后复读或跳段': 'Post-Interrupt Repeat / Skip',
  '异常冷场': 'Dead-Air Silence',
  '提前讲完': 'Premature Finish',
  '现场图漏用': 'Live Photo Unused',
  '暂离误终结': 'Detour False End',
  '停稳识别与导览冲突': 'Motion-Stop Speech Collision',
  '停稳识别与Guide冲突': 'Motion-Stop Speech Collision',
  '正在讲解导览内容': 'Speaking spatial narration',
  '正在讲解Guide内容': 'Speaking spatial narration',
  '正在播报附近讲解': 'Speaking BLE beacon cue',
  '正在回答你的提问': 'Answering your question',
  '正在播报': 'Speaking',
  '已收到播报内容，正在准备语音': 'Audio stream ready',
  '这段讲完了': 'Segment finished',
  '播报已打断': 'Interrupted',
  '播报失败': 'Playback failed',
  '本段播报已取消': 'Playback cleared',
  '3D·送达': '3D·OK',
  '3D·上传': '3D·Up',
  '3D·失败': '3D·Err',
  '3D·拍摄': '3D·Snap',
  '3D·命中': '3D·Hit',
  '3D·未中': '3D·Miss',
  '3D·比对': '3D·Match',
}

// Ordered regex transformations for dynamic / parameterized strings in EN mode
const ZH_TO_EN_PATTERNS = [
  [/^([●○])\s*疑似慢走$/, '$1 Suspected slow walk'],
  [/^([●○])\s*移动证据$/, '$1 Motion evidence'],
  [/^([●○])\s*拍摄稳态$/, '$1 Capture stable'],
  [/^疑似慢走\s*未知$/, 'Suspected slow walk: n/a'],
  [/^移动证据\s*未知$/, 'Motion evidence: n/a'],
  [/^拍摄稳态\s*未知$/, 'Capture stable: n/a'],
  [/^L3 走动违规\s*(.+)$/, (_, v) => `L3 walk-speech violations: ${v === '未知' ? 'n/a' : v}`],
  [/^(实走估算|端侧遥测)\s*·\s*(.+)$/, (_, a, b) => `${a === '端侧遥测' ? 'Device telemetry' : 'Walk kinematics'} · ${b}`],
  [/^L1 转化\s*(.+?)\s*·\s*L2 同步\s*(.+)$/, 'L1 conv $1 · L2 sync $2'],
  [/^L1 \/ L2 未上行$/, 'L1 / L2 not uplinked'],
  [/^待运行\s*·\s*(.+)$/, (_, p) => `Ready · ${translateEn(p)}`],
  [/^已选\s*(\d+)\s*\/\s*(\d+)\s*条$/, 'Selected $1 / $2'],
  [/^共\s*(\d+)\s*条路线\s*·\s*预计真实总时长约\s*(\d+)\s*分钟\s*·\s*串行连接真导览并静音运行$/,
    '$1 route(s) · ~ $2 min estimated wall time · runs sequentially muted against live Agent'],
  [/^路线\s*(\S+)(.*)$/, (_, t, rest) => `Route ${t}${translateEn(rest)}`],
  [/^(\d+)\s*条底层离线故障注入不支持实走，将逐条记录为不支持。$/,
    '$1 offline-only fault event(s) are skipped in live sessions and logged as unsupported.'],
  [/^添加事件到\s*#(\d+)$/, 'Add Event to #$1'],
  [/^(\d+:\d+)\s*·\s*(\d+)\s*个事件$/, '$1 · $2 events'],
  [/^(\d+:\d+)\s*·\s*待触发\s*·\s*提交中$/, '$1 · Queued · Sending…'],
  [/^(\d+:\d+)\s*·\s*待触发$/, '$1 · Queued'],
  [/^拍照\s*·\s*(.+)$/, 'Snap Photo · $1'],
  [/^提问\s*(.+?)\s*·\s*([\d.]+\s*\/\s*[\d.]+\s*m)$/, (_, q, pos) => `Ask "${translateEn(q)}" · ${pos}`],
  [/^口令\s*(.+?)\s*·\s*([\d.]+\s*\/\s*[\d.]+\s*m)$/, (_, q, pos) => `Command "${translateEn(q)}" · ${pos}`],
  [/^(\d+)\s*次\s*·\s*最大间隔\s*(\d+)\s*ms$/, '$1 gap(s) · max interval $2 ms'],
  [/^([^/]+)\/\s*(\d+)\s*\/\s*(\d+)（剧本共\s*(\d+)\s*段）$/, (_, p, s, f, tot) =>
    `${p.trim() === '缺证' ? 'n/a' : p.trim()} / ${s} / ${f} (${tot} beats total)`],
  [/^(\d+)\s*(?:秒|s)\s*·\s*(.+)$/, (_, sec, src) => `${sec}s · ${translateEn(src)}`],
  [/^(\d+\/\d+)\s*·\s*最长\s*([\d.]+)\s*(?:秒|s)$/, '$1 · max $2s'],
  [/^(\d+\/\d+)\s*·\s*丢图\s*([\d.]+%)$/, '$1 · dropped $2'],
  [/^(\d+)\s*送达\s*·\s*(\d+)\s*失败$/, '$1 delivered · $2 failed'],
  [/^已保存实走\s*·\s*点击「体检总表」查看整场表现$/, 'Session saved — click "8-Redline Report" to inspect full scorecard.'],
  [/^队列\s*·\s*(.*)$/, (_, s) => `Queue · ${translateEn(s)}`],
  [/^后台批测\s+(.+)$/, (_, s) => `Batch Eval ${translateEn(s)}`],
  [/^第\s*(\d+)\s*章第\s*(\d+)\s*段$/, 'Ch.$1 Beat $2'],
]

// Phrase & compound-token dictionary sorted longest-first for composite strings (`A · B · C`)
const ZH_TO_EN_PHRASES = [
  ['一号坑端侧协议故障孪生 · 断连续播与佩戴切换', 'Wearable Protocol Fault Twin · Drop Resume & Wear Toggle'],
  ['无预设底图：一号坑完整50分钟真人自由慢逛全景底图', 'Open Canvas: 50-Min Full-Hall Unscripted Slow Walk'],
  ['无预设底图：一号坑五展区自由探索底图（11.5分钟）', 'Open Canvas: 11.5-Min Five-Zone Free Exploration'],
  ['（含 6 项离线专有故障将记为不支持）', ' (6 offline-only faults marked unsupported)'],
  ['随机高频折腾（插问＋静音＋断连＋出坑）', 'Random Chaos (Barge-In + Mute + Drop + Detour)'],
  ['随机旺季挤栏杆（50 分钟）', 'Random Peak-Crowd Railing Walk (50 min)'],
  ['随机深度慢逛（35–45 min）', 'Random Deep Slow Walk (35–45 min)'],
  ['随机极速快逛（12–15 min）', 'Random Express Walk (12–15 min)'],
  ['入门 · 讲中打断、换题材、赶车与追问', 'Quickstart · Barge-In, Topic Shift, Rush & Follow-Up'],
  ['阶段四 · 复图、局部展开、偏好覆盖与道别', 'Stage 4 · Photo Reuse, Detail Zoom, Style & Farewell'],
  ['耐力 · 50 分钟全景问答、暂离与续讲', 'Endurance · 50-Min Full Q&A, Detour & Resume'],
  ['自由漫游 · 5 分钟东台至北廊', 'Free Walk · 5-Min East Overlook to North Corridor'],
  ['高频插问、静音、西门休息与弱网', 'Frequent Interrupts, Mute, West-Gate Break & Weak Wi-Fi'],
  ['旧金山亚洲艺术博物馆（模拟展厅）', '3-Gallery Art Museum (Simulated)'],
  ['中途戴镜可能没有蓝牙到位证据', 'mid-visit put-on may have no BLE arrival beacon'],
  ['未来密集信标（未标定压力场景）', 'Future Dense BLE Beacons (Uncalibrated)'],
  ['文本输入，未经过语音识别', 'Text input (ASR bypassed)'],
  ['人墙、堵停与折返补拍', 'Crowd Wall, Stalls & Turn-Back Re-Snap'],
  ['东台到修复区 · 3 分钟演示', 'East Overlook to Restoration · 3-Min Demo'],
  ['陶器、织物与书画三厅漫游', 'Ceramics, Textiles & Paintings 3-Gallery Walk'],
  ['内置零密钥双语演示脑', 'Built-in Zero-Key Demo Agent'],
  ['内置零密钥离线演示脑', 'Built-in Zero-Key Demo Agent'],
  ['自定义外部 WebSocket 智能体', 'Custom External WebSocket Agent'],
  ['自定义外部 WebSocket Agent', 'Custom External WebSocket Agent'],
  ['S22 · 密集追问与打断', 'S22 · Rapid Follow-Up Q&A & Barge-In'],
  ['S22 · 旺季人墙与栏杆穿行', 'S22 · Peak Crowd Wall & Railing Squeeze'],
  ['S22 · 西门暂离与回馆', 'S22 · West-Exit Detour & Seamless Return'],
  ['慢看军阵与修复细节', 'Deep Walk: Battle Formation & Conservation'],
  ['快逛两圈，三处短停', 'Quick Two-Lap Loop with 3 Short Stops'],
  ['前锋横列与军阵全景', 'Vanguard Ranks & Full Pit Panorama'],
  ['侧翼战车与步兵协同队列', 'Flank Chariot & Infantry Formation'],
  ['承重隔墙与裸土探方遗迹', 'Rammed-Earth Partitions & Trenches'],
  ['碎片拼对与考古修复工作台', 'Conservation & Reassembly Benches'],
  ['隔坑回望主阵与殿后队列', 'Rear Guard & South Return View'],
  ['现网出入口 · 580 / 585', 'Entrance / Exit · 580 & 585'],
  ['现网出入口 580 / 585', 'Entrance / Exit 580 & 585'],
  ['步行入场约 22 秒', '~22s entrance walk'],
  ['收尾最多等 2 分钟', 'up to 2 min closing grace'],
  ['告别未完整确认', 'Closing farewell unconfirmed'],
  ['未观测到自动开团', 'Auto-activation not observed'],
  ['已获取部署标识', 'Deployment verified'],
  ['部署黑盒不可见', 'Black-box deployment'],
  ['语音识别情况未知', 'ASR coverage n/a'],
  ['旧金山亚洲艺术博物馆', '3-Gallery Art Museum'],
  ['三展厅艺术博物馆', '3-Gallery Art Museum'],
  ['兵马俑一号坑', 'Terracotta Pit 1'],
  ['随机综合巡游', 'Random Mixed Walk'],
  ['随机挤人群压测', 'Random Crowd Stress'],
  ['真导览回放', 'Live Agent Replay'],
  ['演示样板', 'Demo Fixture'],
  ['仿真回放', 'Sim Replay'],
  ['3D 无参考图', '3D Render (no ref pack)'],
  ['3D 与实拍照片集', '3D + Real Photo Pack'],
  ['3D 与本地实拍', '3D + Uploaded Photo'],
  ['图片来源未知', 'Image domain n/a'],
  ['V1 数字孪生', 'V1 Digital Twin'],
  ['满血增强档', 'Full Motion + BLE'],
  ['女声（默认）', 'Female (Default)'],
  ['男声', 'Male'],
  ['东端观景高台', 'East Overlook'],
  ['东端高台', 'East Overlook'],
  ['北侧廊道', 'North Corridor'],
  ['南侧廊道', 'South Corridor'],
  ['西端修复区', 'West Restoration'],
  ['山水画展柜', 'Landscape Vitrine'],
  ['青釉罐展柜', 'Celadon Jar Vitrine'],
  ['织锦展柜', 'Silk Brocade Vitrine'],
  ['陶器厅', 'Ceramics Gallery'],
  ['织物厅', 'Textiles Gallery'],
  ['书画厅', 'Paintings Gallery'],
  ['东门外广场', 'East Exterior Plaza'],
  ['东侧馆外广场', 'East Exterior Plaza'],
  ['西侧馆外广场', 'West Exterior Plaza'],
  ['入馆通道', 'Approach Gates'],
  ['前锋队列', 'Vanguard Ranks'],
  ['北侧俑阵', 'North Ranks'],
  ['南侧俑阵', 'South Ranks'],
  ['拼对作业台', 'Reassembly Bench'],
  ['修复区', 'Restoration Zone'],
  ['修复台', 'Conservation Bench'],
  ['隔梁', 'Partitions'],
  ['过洞', 'Trenches'],
  ['栏杆前', 'Front Railing'],
  ['背对坑', 'Facing Away'],
  ['这些俑的颜色为什么会掉？', 'Why did the pigment peel off these warriors?'],
  ['导览还剩多久', 'How much time is left?'],
  ['最长设计留白', 'Max designed hold'],
  ['无法排除设计留白', 'Designed hold possible'],
  ['停稳发出', 'Motion-stops sent'],
  ['确认送达', 'ack delivered'],
  ['确认delivered', 'ack delivered'],
  ['播报指令', 'speech cmds'],
  ['实际起播', 'audio played'],
  ['起播中', 'starting'],
  ['在播', 'speaking'],
  ['静默', 'idle'],
  ['纯 3D 丢图', '3D frames dropped'],
  ['丢图', 'dropped'],
  ['未见双迎宾指令', 'Clean (no double-welcome)'],
  ['正常收尾', 'Normal closing'],
  ['手动结束', 'Manual stop'],
  ['路线已走完', 'Route finished'],
  ['未完残场', 'Incomplete'],
  ['已连接', 'Connected'],
  ['断连', 'Offline'],
  ['等待连接', 'ready'],
  ['无录音', 'no audio file'],
  ['原声', 'recorded audio'],
  ['索引未知', 'index n/a'],
  ['部署未核实', 'deployment unverified'],
  ['本地数字孪生场馆', 'Local Digital Twin'],
  ['请先添加航点或录制路线', 'add waypoints or record a walk first'],
  ['提前讲完按委托时长的 80% 计算，下沿 ', 'Early-end threshold = 80% of target budget, floor '],
  ['串音获答 ', 'Passerby bleed answered '],
  ['断网、摘镜或后台不计 ', 'Excluded offline/unworn/background '],
  ['被取代 ', 'Superseded '],
  ['图像按代理口径', 'Proxy image metric'],
  ['遮挡留白 ', 'Occluded hold '],
  ['上报 ', 'Sent '],
  ['停稳识别与导览冲突', 'Motion-Stop Speech Collision'],
  ['打断后复读或跳段', 'Post-Interrupt Repeat / Skip'],
  ['归属：现场抓拍锚点 / 导演取图', 'Owner: Photo Anchor / Director'],
  ['归属：问答链路 / 首包 TTS', 'Owner: Q&A / First-chunk TTS'],
  ['归属：Q&A链路 / 首包 TTS', 'Owner: Q&A / First-chunk TTS'],
  ['归属：停稳识别 / 播报并发', 'Owner: Motion-Stop Concurrency'],
  ['归属：节奏与时长预算', 'Owner: Pacing & Time Budget'],
  ['归属：原回放记录', 'Owner: Replay log'],
  ['归属：前台调节确认', 'Owner: Control Ack'],
  ['归属：出口暂离处理', 'Owner: Detour Bookmark'],
  ['归属：导演续讲', 'Owner: Director Resume'],
  ['归属：导演排程', 'Owner: Director Pacing'],
  ['归属：', 'Owner: '],
  ['已收到播报内容，正在准备语音', 'Audio stream ready'],
  ['正在讲解导览内容', 'Speaking spatial narration'],
  ['正在讲解Guide内容', 'Speaking spatial narration'],
  ['正在播报附近讲解', 'Speaking BLE beacon cue'],
  ['正在回答你的提问', 'Answering your question'],
  ['游客提问截断播报', 'Wearer question interrupted speech'],
  ['任务完成但未播报', 'Task completed without speech'],
  ['提问超时后起播', 'Late speech after timeout'],
  ['连续追问无回应', 'Unanswered follow-up'],
  ['纯调节确认慢', 'Control Ack Latency'],
  ['纯调节未见起播', 'Control command unacknowledged'],
  ['纯调节未确认', 'Control ack missing'],
  ['纯调节失败', 'Control command failed'],
  ['纯调节确认', 'Control ack'],
  ['走停转化滞后', 'Walk-stop transition lag'],
  ['断连或设备受限', 'offline or device-blocked'],
  ['定位首例 · ', 'Jump to first occurrence · '],
  ['首个馆内信标', 'First indoor beacon'],
  ['拒拍或失败', 'Failed'],
  ['现场图漏用', 'Live Photo Unused'],
  ['暂离误终结', 'Detour False End'],
  ['未提供原因', 'No rationale provided'],
  ['已传给云端', ' uploaded '],
  ['导览已连接', 'Connected'],
  ['人墙遮挡', 'Crowd-wall occlusion'],
  ['比对失败', 'Visual match failed'],
  ['进入静音', 'Entered mute'],
  ['异常冷场', 'Dead-Air Silence'],
  ['提前讲完', 'Premature Finish'],
  ['提问无回应', 'Unanswered question'],
  ['提问失败', 'Question failed'],
  ['按需补拍', 'On-demand'],
  ['正在上传', ' uploading'],
  ['上传失败', ' upload failed'],
  ['问答慢', 'Q&A Latency'],
  ['弱网档', 'weak-link'],
  ['已送达', 'Delivered'],
  ['未带图', 'no-photo'],
  ['带图', 'with-photo'],
  ['无回执', 'Pending'],
  ['未提供', 'n/a'],
  ['图龄', 'age'],
  ['至少 ', 'at least '],
  ['上传 ', 'upload '],
  ['文字', 'text-only'],
  ['完整', 'Complete'],
  ['纯 3D', '3D render'],
  ['开团', 'Activated'],
  ['耗时', 'Delay'],
  ['命中', 'Hit'],
  ['搭车', 'shared'],
  ['超时', 'Expired'],
  ['抑制', 'suppressed'],
  ['发出', 'sent'],
  ['统筹', 'Director'],
  ['写者', 'Writer'],
  ['导游', 'Guide'],
  ['黄', 'Amber'],
  ['红', 'Red'],
  ['绿', 'Green'],
  ['[自定义]', '[Custom]'],
  ['最新', 'Latest'],
  ['冻结', 'Frozen'],
  ['实走', 'Live Walk'],
  ['离线', 'Offline'],
  ['导览', 'Guide'],
  ['蓝牙', 'BLE'],
  ['问答', 'Q&A'],
  ['等待', 'Idle'],
  ['静止', 'Stopped'],
  ['慢走', 'Slow'],
  ['常走', 'Normal'],
  ['快走', 'Brisk'],
  ['个航点', ' waypoints'],
  ['个事件', ' events'],
  ['事件', 'events'],
  ['分钟', ' min'],
  ['次', ''],
  ['秒', 's'],
  ['米', 'm'],
].sort((a, b) => b[0].length - a[0].length)

const CJK_RE = /[\u4e00-\u9fff]/

function translateEn(input) {
  if (!input || !CJK_RE.test(input)) return input
  const lead = input.match(/^\s*/)[0]
  const trail = input.match(/\s*$/)[0]
  const core = input.slice(lead.length, input.length - trail.length)
  if (Object.hasOwn(ZH_TO_EN_EXACT, core)) return lead + ZH_TO_EN_EXACT[core] + trail
  for (const [re, rep] of ZH_TO_EN_PATTERNS) {
    if (re.test(core)) {
      const out = typeof rep === 'function' ? core.replace(re, rep) : core.replace(re, rep)
      return lead + (CJK_RE.test(out) ? applyPhraseGlossary(out) : out) + trail
    }
  }
  return lead + applyPhraseGlossary(core) + trail
}

function applyPhraseGlossary(str) {
  let v = str
  for (const [zh, en] of ZH_TO_EN_PHRASES) {
    if (v.includes(zh)) v = v.replaceAll(zh, en)
  }
  // Clean up spacing & fullwidth punctuation artifacts after token replacement
  return v
    .replaceAll('（', ' (')
    .replaceAll('）', ')')
    .replaceAll('，', ', ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
}

function cleanZh(input) {
  if (!input) return input
  const lead = input.match(/^\s*/)[0]
  const trail = input.match(/\s*$/)[0]
  const core = input.slice(lead.length, input.length - trail.length)
  const exactZh = {
    'STOPPED': '驻足停稳',
    'SLOW_WALK': '缓步慢行',
    'NORMAL_WALK': '常步行走',
    'FAST_WALK': '快步行进',
    'current': '当前帧',
    'none': '暂无画面',
    'Custom Agent WebSocket URL': '自定义外部智能体连接地址',
    'captureStable': '画面稳定可拍',
    'suspectedSlowMoving': '疑似慢走信号',
    'movementEvidence': '位移传感证据',
    'Built-in Zero-Key Demo Agent': '内置零密钥双语演示脑',
    'Custom External WebSocket Agent (--agent-ws)': '自定义外部 WebSocket 智能体',
    'V1 Digital Twin': 'V1 数字孪生',
    'Female (Default)': '女声（默认）',
    'Male': '男声',
    'Sent STOPPED': '上报 静止',
    'Sent SLOW': '上报 慢走',
    'Sent WALK': '上报 常走',
    'Sent FAST': '上报 快走',
    'Built-in Demo Agent (Zero-Key · EN/中文)': '内置零密钥双语演示脑',
    '内置零密钥双语演示脑 (Built-in Demo)': '内置零密钥双语演示脑',
    '自定义外部 WebSocket Agent (--agent-ws)': '自定义外部 WebSocket 智能体',
    'evorealm.demo.v1 / tour_script_v1': '内置演示协议 v1',
    '本机暂无剧本，请先用项目 Skill 发布。': '本机暂无剧本，请先初始化内置考卷。',
    'Speaking spatial narration': '正在讲解导览内容',
    'Speaking BLE beacon cue': '正在播报附近讲解',
    'Answering your question': '正在回答你的提问',
    'Speaking': '播报中',
    'Synthesizing…': '正在合成语音',
    'Uploading frame…': '上传图片中',
    'Audio stream ready': '已收到播报内容，正在准备语音',
    'Segment finished': '这段讲完了',
    'Interrupted speech': '已打断播报',
    'Interrupted': '播报已打断',
    'Playback failed': '播报失败',
    'Playback cleared': '本段播报已取消',
    'Nothing playing': '当前没有播报',
    'Connected': '已连接',
    'LIVE': '实时',
    'REPLAY': '回放',
    'Pending': '等待感知',
    'GuideConnected': '导览已连接',
    'Idle': '安静中',
    'Cut Link': '断网',
    'Restore': '恢复',
    'Reconnect': '重连',
    'Simulate link drop': '模拟断网',
    'Restore link': '恢复联网',
    'Put On': '重戴',
    'Take Off': '摘镜',
    'Spatial match verified': '空间画面匹配已确认',
    'No model rationale': '暂无模型原话',
    'On-demand · Uploading': '按需补拍 · 上传中',
    'Sent': '已发出',
    'Sent your utterance': '已发送你的话',
    'Answered': '已回答',
    'You': '你',
    'System': '系统',
  }
  if (Object.hasOwn(exactZh, core)) return lead + exactZh[core] + trail
  let v = core
  v = v.replace(/^Guide · (\d+:\d+)$/, '导游 · $1')
  v = v.replace(/^BLE · (.+)$/, '蓝牙 · $1')
  v = v.replace(/^Q&A · (\d+:\d+)$/, '问答 · $1')
  v = v.replace(/^On-demand · Delivered ([\d.]+)s$/, '按需补拍 · 已送达 $1 秒')
  v = v.replace(/^On-demand uploaded \(([\d.]+)s\)$/, '按需补拍已传给云端（$1 秒）')
  v = v.replace(/^Director · (speak|hold) · /g, (_, a) => `统筹 · ${a === 'hold' ? '暂缓' : '开讲'} · `)
  v = v.replace(/ · (with-photo|no-photo)\b/g, (_, p) => (p === 'with-photo' ? ' · 带图' : ' · 未带图'))
  v = v.replace(/本机暂无剧本，请先用项目 Skill 发布。/g, '本机暂无剧本，请先初始化内置考卷。')
  v = v.replace(/Built-in Zero-Key Demo Agent/g, '内置零密钥双语演示脑')
  v = v.replace(/V1 Digital Twin/g, 'V1 数字孪生')
  v = v.replace(/Female \(Default\)/g, '女声（默认）')
  v = v.replace(/\(Built-in Demo\)/g, '')
  v = v.replace(/Built-in Demo Agent \(Zero-Key · EN\/中文\)/g, '内置零密钥双语演示脑')
  v = v.replace(/\(--agent-ws\)/g, '')
  v = v.replace(/\(builtin-demo\)/g, '（内置演示服务）')
  v = v.replace(/\s*·\s*demo\s*·\s*/g, ' · 内置演示脑 · ')
  v = v.replace(/\|\s*STOPPED\s*\|/g, '| 驻足停稳 |')
  v = v.replace(/\|\s*SLOW_WALK\s*\|/g, '| 缓步慢行 |')
  v = v.replace(/\|\s*NORMAL_WALK\s*\|/g, '| 常步行走 |')
  v = v.replace(/\|\s*FAST_WALK\s*\|/g, '| 快步行进 |')
  v = v.replace(/\|\s*current$/g, '| 当前帧')
  v = v.replace(/\|\s*none$/g, '| 暂无画面')
  v = v.replace(/统筹 · speak · /g, '统筹 · 开讲 · ')
  v = v.replace(/统筹 · hold 暂缓 · /g, '统筹 · 暂缓 · ')
  v = v.replace(/ · narrative · /g, ' · 主线讲解 · ')
  v = v.replace(/ · suppressed\b/g, ' · 已抑制')
  v = v.replace(/ · sent\b/g, ' · 已发出')
  v = v.replace(/^delivered\s+(\d+)$/g, '已送达 $1')
  v = v.replace(/确认delivered\s+(\d+)/g, '确认送达 $1')
  v = v.replace(/(\d+)\s*秒\s*·\s*script\b/g, '$1 秒 · 剧本设定')
  v = v.replace(/logs\/evorealm-studio\/photo_packs\/<名称>\//g, '照片包目录 ')
  v = v.replace(/pack\.json/g, '清单文件')
  if (CJK_RE.test(v) && /\baction\s+speak\b/.test(v)) {
    v = v.replace(/\baction\s+speak\b/g, '动作  开讲')
      .replace(/\baction\s+hold\b/g, '动作  暂缓')
      .replace(/\bid\s+/g, '段落  ')
      .replace(/\bmatch\s+true\b/g, '视觉匹配  是')
      .replace(/\bmatch\s+false\b/g, '视觉匹配  否')
      .replace(/\bexpression\s+narrative\b/g, '表达  主线讲解')
      .replace(/\butterance\s+/g, '话语  ')
      .replace(/\bplan_delta\s+/g, '计划变更  ')
      .replace(/\bwhy\s+/g, '依据  ')
  }
  return lead + v.replace(/\s{2,}/g, (m) => m) + trail
}

export function trUi(str, langOverride) {
  if (typeof str !== 'string' || !str) return str
  if (typeof window === 'undefined' && !langOverride) return str
  const code = langOverride || (isEn() ? 'en' : 'zh')
  return code === 'en' ? translateEn(str) : cleanZh(str)
}

const origText = new WeakMap()
const origAttr = new WeakMap()
let isApplying = false

function shouldSkipEl(el) {
  if (!el || el.nodeType !== 1) return true
  if (el.id === 'langSwitch' || el.closest?.('#langSwitch')) return true
  if (el.id === 'subtitle') return true
  const tag = el.tagName
  if (tag === 'EM' && el.closest?.('#spoken')) return true
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'CODE' || tag === 'PRE') return true
  if (el.closest?.('code, pre')) return true
  return false
}

function localizeTextNode(node, code) {
  const parent = node.parentElement
  if (!parent || shouldSkipEl(parent)) return
  const cur = node.nodeValue
  if (!cur || !cur.trim()) return
  const rec = origText.get(node)
  const raw = (!rec || cur !== rec.rendered) ? cur : rec.raw
  const rendered = trUi(raw, code)
  origText.set(node, { raw, rendered })
  if (rendered !== cur) node.nodeValue = rendered
}

const LOCALIZED_ATTRS = ['placeholder', 'title', 'aria-label', 'alt']

function localizeElementAttrs(el, code) {
  if (shouldSkipEl(el)) return
  let map = origAttr.get(el)
  for (const attr of LOCALIZED_ATTRS) {
    if (!el.hasAttribute(attr)) continue
    const cur = el.getAttribute(attr)
    if (!cur || !cur.trim()) continue
    if (!map) {
      map = new Map()
      origAttr.set(el, map)
    }
    const rec = map.get(attr)
    const raw = (!rec || cur !== rec.rendered) ? cur : rec.raw
    if (attr === 'placeholder' && raw.startsWith('ws://')) continue
    const rendered = trUi(raw, code)
    map.set(attr, { raw, rendered })
    if (rendered !== cur) el.setAttribute(attr, rendered)
  }
}

export function localizeSubtree(root, langOverride) {
  if (!root || typeof document === 'undefined') return
  const code = langOverride || (isEn() ? 'en' : 'zh')
  const prev = isApplying
  isApplying = true
  try {
    if (root.nodeType === 3) {
      localizeTextNode(root, code)
      return
    }
    if (root.nodeType === 1) localizeElementAttrs(root, code)
    const elWalker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
    let el
    while ((el = elWalker.nextNode())) localizeElementAttrs(el, code)
    const txtWalker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let tn
    while ((tn = txtWalker.nextNode())) localizeTextNode(tn, code)
  } finally {
    isApplying = prev
  }
}

export function localizeReportFragment(root) {
  localizeSubtree(root)
}

function setText(el, text) {
  if (el && typeof text === 'string') el.textContent = text
}

function setLeadingText(el, text) {
  if (!el || typeof text !== 'string') return
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      child.nodeValue = text
      return
    }
  }
  el.prepend(document.createTextNode(text))
}

export function applyStudioLang(lang, persist = true) {
  const code = lang === 'en' ? 'en' : 'zh'
  window.EVOREALM_LANG = code
  document.documentElement.lang = code === 'en' ? 'en' : 'zh-CN'
  if (persist) {
    try { localStorage.setItem('evorealm_lang', code) } catch {}
  }
  const d = DICT[code]
  const prev = isApplying
  isApplying = true
  try {
    document.title = d.pageTitle

    setText(document.querySelector('[data-tab="author"]'), d.tabAuthor)
    setText(document.querySelector('[data-tab="play"]'), d.tabPlay)
    setText(document.getElementById('openExaminer'), d.openExaminer)
    setText(document.getElementById('openDiagnosis'), d.openDiagnosis)
    setText(document.getElementById('autoTest'), d.autoTest)
    setText(document.getElementById('openBatch'), d.openBatch)
    setText(document.getElementById('takeManual'), d.takeManual)
    setText(document.getElementById('runCase'), d.runCase)
    setText(document.getElementById('leaveCase'), d.leaveCase)
    setText(document.getElementById('liveStart'), d.liveStart)
    setText(document.getElementById('liveStop'), d.liveStop)
    setText(document.getElementById('openSetup'), d.openSetup)

    setText(document.querySelector('#stageTopLeft h2'), d.whatISee)
    const persp = document.getElementById('perspective')
    if (persp) {
      for (const [val, key] of [['pure', 'optPure'], ['ar', 'optAr'], ['arc', 'optArc'], ['top', 'optTop']]) {
        const opt = persp.querySelector(`option[value="${val}"]`)
        if (opt) opt.textContent = d[key]
      }
    }
    setText(document.getElementById('shootWalk'), d.shootWalk)
    setText(document.getElementById('localPhoto'), d.localPhoto)
    setLeadingText(document.querySelector('#mapPanel summary'), d.mapTrail)
    for (const [look, key] of [['LEFT', 'dirLeft'], ['UP', 'dirUp'], ['MAIN', 'dirMain'], ['DOWN', 'dirDown'], ['RIGHT', 'dirRight']]) {
      setText(document.querySelector(`#directions button[data-look="${look}"]`), d[key])
    }
    setText(document.getElementById('simulation'), d.arcSimNote)

    setText(document.querySelector('#activity .sectionHead h2'), d.liveField)
    if (!document.body.hasAttribute('data-live')) {
      setText(document.getElementById('currentAction'), d.waitingStart)
    }
    const logHeads = document.querySelectorAll('#activityLog h3')
    if (logHeads[0]) logHeads[0].textContent = d.thoughtTitle
    if (logHeads[1]) logHeads[1].textContent = d.actionTitle
    setText(document.querySelector('#activity > small'), d.wireNote)

    setText(document.querySelector('#hud h2'), d.dialogueTitle)
    if (!document.body.hasAttribute('data-live')) {
      setText(document.getElementById('capsule'), d.capsuleIdle)
    }
    setText(document.getElementById('interrupt'), d.interruptBtn)
    const quickBtns = document.querySelectorAll('#quick button')
    if (quickBtns.length >= 4) {
      quickBtns[0].textContent = d.qShort
      quickBtns[1].textContent = d.qDetail
      quickBtns[2].textContent = d.qQuiet
      quickBtns[3].textContent = d.qResume
    }
    const utt = document.getElementById('utterance')
    if (utt) utt.placeholder = d.utterancePlaceholder
    const askPhotoLabel = document.getElementById('askPhotoLabel')
    if (askPhotoLabel && askPhotoLabel.lastChild) {
      askPhotoLabel.lastChild.textContent = d.withPhotoLabel
    }
    setText(document.querySelector('#ask button[type="submit"]'), d.sendBtn)

    setLeadingText(document.querySelector('#visionCard h3'), d.visionTitle + ' ')
    setText(document.getElementById('captureLabel'), d.autoCaptureLabel)
    setText(document.querySelector('#viewShot span'), d.noShotYet)
    setLeadingText(document.querySelector('#perceptionCard h3'), d.perceptionTitle)
    const pSpans = document.querySelectorAll('#perceptionBox > span')
    pSpans.forEach((sp, idx) => { if (d.pLabels[idx]) setLeadingText(sp, d.pLabels[idx]) })

    setLeadingText(document.querySelector('#bleCard h3'), d.bleTitle)
    document.querySelectorAll('#bleSignal button').forEach((b, i) => { if (d.bleBtns[i]) b.textContent = d.bleBtns[i] })
    setLeadingText(document.querySelector('#wifiCard h3'), d.wifiTitle)
    document.querySelectorAll('#wifiSignal button').forEach((b, i) => { if (d.wifiBtns[i]) b.textContent = d.wifiBtns[i] })
    if (!document.body.hasAttribute('data-live')) {
      setText(document.getElementById('network'), d.disconnectBtn)
      setText(document.getElementById('unworn'), d.unwornBtn)
    }
    setText(document.querySelector('#twinCard h3'), d.twinTitle)
    document.querySelectorAll('#noiseSeg button').forEach((b, i) => { if (d.noiseBtns[i]) b.textContent = d.noiseBtns[i] })
    setText(document.getElementById('noiseToggle'), d.noiseToggle)
    setText(document.getElementById('background'), d.bgBtn)

    setLeadingText(document.getElementById('setupTitle'), d.setupHeading)
    setText(document.getElementById('closeSetup'), d.closeText)
    setText(document.getElementById('examinerTitle'), d.examinerTitle)
    setLeadingText(document.getElementById('diagnosisTitle'), d.diagnosisTitle)
    setText(document.querySelector('#caseTools h3'), d.frozenCasesTitle)
    setText(document.querySelector('#realBar > h3'), d.serviceHeading)
    setText(document.getElementById('execute'), d.executeWalk)

    for (const selId of ['target', 'batchTarget']) {
      const sel = document.getElementById(selId)
      if (!sel) continue
      const demoOpt = sel.querySelector('option[value="demo"]')
      const wsOpt = sel.querySelector('option[value="custom_ws"]')
      if (demoOpt) { demoOpt.textContent = d.targetDemo; origText.delete(demoOpt.firstChild) }
      if (wsOpt) { wsOpt.textContent = d.targetCustom; origText.delete(wsOpt.firstChild) }
    }

    for (const btn of document.querySelectorAll('#langSwitch button')) {
      const active = btn.dataset.lang === code
      btn.classList.toggle('active', active)
      btn.setAttribute('aria-pressed', String(active))
    }
  } finally {
    isApplying = prev
  }

  window.dispatchEvent(new CustomEvent('evorealm:lang', { detail: { lang: code } }))
  localizeSubtree(document.body, code)
}

async function syncRuntimeDefaults(hasUserChoice) {
  try {
    const resp = await fetch('/api/studio/runtime-defaults', { cache: 'no-store' })
    if (!resp.ok) return
    const cfg = await resp.json()
    if (cfg.default_agent_ws) {
      const wsInput = document.getElementById('agentWs')
      if (wsInput && !wsInput.value) wsInput.value = cfg.default_agent_ws
      for (const id of ['target', 'batchTarget']) {
        const sel = document.getElementById(id)
        if (sel && sel.querySelector('option[value="custom_ws"]')) {
          sel.value = 'custom_ws'
          sel.dispatchEvent(new Event('change'))
        }
      }
    }
    if (!hasUserChoice && (cfg.default_lang === 'en' || cfg.default_lang === 'zh')) {
      applyStudioLang(cfg.default_lang, false)
    }
  } catch {}
}

let pendingRoots = new Set()
let scheduled = false

function queueMutationLocalization(target) {
  if (isApplying || !target) return
  pendingRoots.add(target)
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    const roots = Array.from(pendingRoots)
    pendingRoots.clear()
    const code = isEn() ? 'en' : 'zh'
    if (roots.includes(document.body)) {
      localizeSubtree(document.body, code)
      return
    }
    for (const r of roots) {
      if (r.isConnected) localizeSubtree(r, code)
    }
  })
}

export function initStudioI18n() {
  const params = new URLSearchParams(window.location.search)
  const queryLang = params.get('lang')
  let stored = null
  try { stored = localStorage.getItem('evorealm_lang') } catch {}
  const hasExplicit = queryLang === 'en' || queryLang === 'zh'
  const hasStored = stored === 'en' || stored === 'zh'
  const initial = hasExplicit ? queryLang : (hasStored ? stored : ((navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'))

  for (const btn of document.querySelectorAll('#langSwitch button')) {
    btn.addEventListener('click', () => applyStudioLang(btn.dataset.lang, true))
  }

  if (typeof MutationObserver !== 'undefined' && document.body) {
    new MutationObserver((mutations) => {
      if (isApplying) return
      for (const m of mutations) {
        if (m.type === 'characterData') {
          queueMutationLocalization(m.target)
        } else if (m.type === 'attributes') {
          if (!isApplying) localizeElementAttrs(m.target, isEn() ? 'en' : 'zh')
        } else if (m.type === 'childList') {
          for (const added of m.addedNodes) {
            if (added.nodeType === 1 || added.nodeType === 3) queueMutationLocalization(added)
          }
        }
      }
    }).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: LOCALIZED_ATTRS,
    })
  }

  applyStudioLang(initial, hasExplicit || hasStored)
  syncRuntimeDefaults(hasExplicit || hasStored)
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initStudioI18n, { once: true })
  } else {
    initStudioI18n()
  }
}
