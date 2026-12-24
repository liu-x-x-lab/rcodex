const authGatewayEnglish = <String, String>{
  'P2P 直连': 'P2P Direct',
  '信令协商失败，请检查服务端连接': 'Negotiation failed. Check the server connection.',
  '服务端侧 STUN 探测失败': 'Server STUN probe failed',
  '服务端探测并发忙，请稍后重试': 'Server busy. Try again later.',
  '远程中继': 'Remote Relay',
  '退出当前空间': 'Sign Out of Space',
  'Gateway 返回了无效的端到端加密握手数据。':
      'Gateway returned invalid end-to-end encryption handshake data.',
  '端到端加密安全码校验不一致。': 'E2EE safety number verification mismatch.',
  'Gateway 身份签名校验失败，连接已拒绝。':
      'Gateway identity signature verification failed. Connection rejected.',
  '检测到 Gateway 身份密钥变更，已拦截当前远程连接。':
      'Gateway identity key changed. Remote connection was blocked.',
  '已取消安全码确认，远程加密连接未建立。':
      'Safety number verification was cancelled. Encrypted connection not established.',
  '收到无效或重放的加密响应信封。':
      'Received an invalid or replayed encrypted response envelope.',
  '确认远程 Gateway 安全码': 'Verify remote Gateway safety number',
  '首次通过中继连接此 Gateway，请核对本机控制台显示的端到端安全码一致后再继续。':
      'Connecting to this Gateway via Relay for the first time. Verify the E2EE safety number matches your local Gateway console before continuing.',
  '确认并信任': 'Verify and trust',
  '检测到 Gateway 身份密钥变更': 'Gateway identity key changed',
  '此 Gateway 的端到端加密公钥与此前记录不一致，可能存在中间人攻击或 Gateway 已被重新安装。如非您本人重装 Gateway，请立即取消。':
      'The E2EE identity key for this Gateway no longer matches the pinned key. This may indicate a MITM attack or a reinstalled Gateway. Cancel immediately unless you reinstalled the Gateway.',
  '原安全码': 'Previous safety number',
  '当前安全码': 'Current safety number',
  'Gateway ID': 'Gateway ID',
  '仍要更新信任': 'Update trust anyway',
  '连接可用，模型已响应。': 'Connection available. The model responded.',
  '连接测试繁忙，请稍后重试。': 'Connection tests are busy. Try again later.',
  'PI Agent 组件加载失败，请检查网络连接和 Gateway 运行权限后重试。':
      'Could not load Pi Agent. Check the network and Gateway permissions, then try again.',
  '模型连接超时，请稍后重试。': 'The model connection timed out. Try again later.',
  '模型认证失败，请检查 API Key 和访问权限。':
      'Model authentication failed. Check the API key and permissions.',
  '模型连接失败，请检查模型提供方、地址和凭据后重试。':
      'The model connection failed. Check the provider, URL and credentials, then try again.',
  "网关返回了无法识别的文件操作结果。":
      "The gateway returned an unrecognized file operation result.",
  "无法确认操作结果，请检查连接后重新查询。":
      "The result could not be confirmed. Check your connection and check again.",
  '未能完整继承上下文，请稍后重试':
      'The context could not be fully inherited. Please try again.',
  '研发': 'Development',
  '验证码': 'Verification code',
  '请输入验证码': 'Enter the verification code',
  '算术验证': 'Math check',
  '请输入答案': 'Enter the answer',
  '刷新验证码': 'Refresh verification code',
  '获取验证码失败': 'Failed to load verification code',
  '验证码响应缺少必要信息，请刷新后重试。':
      'The verification response is missing required fields. Refresh and try again.',
  '获取验证码超时，请检查网关连接后重试。':
      'Loading the verification code timed out. Check the Gateway connection and try again.',
  '验证码已刷新，请重新输入后登录。':
      'The verification code was refreshed. Enter it again before signing in.',
  '请先填写域名或 IP，再执行连接自检。':
      'Enter a domain or IP address before running the connection self-test.',
  '请先填写 Gateway 地址，再执行连接自检。':
      'Enter the Gateway address before running the connection self-test.',
  '连接网关': 'Connect to Gateway',
  '连接你的开发空间，随时继续当前任务。':
      'Connect to your workspace and continue where you left off.',
  '支持局域网、HTTPS 域名和 Relay 地址。':
      'Supports local networks, HTTPS domains, and Relay addresses.',
  '输入 Gateway 地址和账号信息，连接后即可进入任务列表。':
      'Enter the Gateway address and account details to open your tasks.',
  '登录后可查看任务状态并继续会话。':
      'Sign in to review task status and continue your sessions.',
  '等待确认': 'Detecting',
  '局域网直连': 'Direct via LAN',
  '中继连接': 'Relay connection',
  '主地址直连': 'Direct via primary address',
  '已使用中继连接': 'Using relay connection',
  '测试版默认连接 8788，用于验证 Claude Code 新运行时。':
      'Test builds connect to port 8788 by default for the new Claude Code runtime.',
  '先确认网关可连通，再输入账号密码进入会话控制台。':
      'Confirm the Gateway is reachable, then enter your credentials to open the session console.',
  '域名或 IP': 'Domain or IP',
  '请输入域名或 IP': 'Enter a domain or IP',
  'Gateway 地址': 'Gateway address',
  '请输入 Gateway 地址': 'Enter the Gateway address',
  '支持域名、局域网 IP 和 Relay 地址。':
      'Supports domains, LAN IPs, and Relay addresses.',
  '只填写域名或 IP，端口单独填写':
      'Enter only the domain or IP. Put the port in its own field.',
  '端口': 'Port',
  '通常留空': 'Usually empty',
  '端口必须是 1-65535': 'Port must be 1-65535',
  '手动连接服务器': 'Connect manually',
  '账号密码': 'Password',
  '扫码登录': 'Scan to sign in',
  '扫码登录失败': 'QR sign-in failed',
  '扫码登录响应缺少认证信息。': 'The QR sign-in response is missing authentication data.',
  '扫码登录超时，请检查网络或重新刷新二维码。':
      'QR sign-in timed out. Check the network or refresh the QR code.',
  '这不是 rCodex Gateway 登录二维码':
      'This is not an rCodex Gateway sign-in QR code.',
  '这不是 rCodex 连接二维码': 'This is not an rCodex connection QR code.',
  '对准连接二维码': 'Align the connection QR code',
  '手电筒': 'Flashlight',
  '从相册选择': 'Choose from Photos',
  '图片中未识别到二维码': 'No QR code found in image.',
  '无法读取所选图片': 'Unable to read the selected image.',
  '粘贴配对链接': 'Paste pairing link',
  '粘贴 rcodex-gateway://login?... 配对链接':
      'Paste rcodex-gateway://login?... pairing link',
  '确认登录': 'Sign in',
  '相机暂不可用，可从相册选择二维码或粘贴链接登录。':
      'Camera is unavailable. Choose a QR photo or paste a link to sign in.',
  '检查中...': 'Checking...',
  '检测中...': 'Testing...',
  '连接自检': 'Self-test',
  '已填入 Gateway 地址和账号，请继续登录。':
      'Gateway address and account filled. Continue signing in.',
  '密码': 'Password',
  '请输入密码': 'Enter password',
  '图形验证码': 'Captcha',
  '验证码加载中...': 'Loading captcha...',
  '暂无验证码': 'No captcha',
  '请输入图形验证码': 'Enter captcha',
  '请先刷新验证码': 'Refresh captcha first',
  '登录中...': 'Signing in...',
  '登录并进入': 'Sign in',
  '如果自检失败，通常先检查地址格式、8788 测试端口和远端测试网关进程是否已启动。':
      'If the self-test fails, check the address format, test port 8788, and whether the remote test Gateway is running.',
  '如果自检失败，通常先检查地址格式、8787 端口和远端网关进程是否已启动。':
      'If the self-test fails, check the address format, port 8787, and whether the remote Gateway is running.',
  '连接详情': 'Connection details',
  '当前通过 rCodex 中继服务器连接 Gateway。':
      'Connected to Gateway through the rCodex relay server.',
  '当前连接': 'Current connection',
  '实际地址': 'Actual address',
  '本次连接时间': 'Connected at',
  '检查 Gateway 服务和当前连接状态':
      'Check the Gateway service and current connection status',
  '登录后可以在首页查看任务进展，并进入会话详情继续追问。':
      'After signing in, you can review task progress on the home screen and continue in session details.',
  '扫描 Console 登录二维码': 'Scan the Console sign-in QR code',
  '扫码后会自动写入主地址和局域网地址，并完成登录。':
      'Scanning fills the primary and LAN addresses, then signs you in.',
  '正在登录...': 'Signing in...',
  '自动优先局域网': 'Prefer LAN automatically',
  '只用主地址': 'Primary address only',
  '只用局域网': 'LAN only',
  '自动': 'Auto',
  '主地址': 'Primary',
  '局域网': 'LAN',
  '只用局域网时，需要先填写局域网地址。': 'Enter a LAN address before using LAN-only mode.',
  '当前推荐：': 'Recommended now: ',
  '可达': 'Reachable',
  '不可达': 'Unreachable',
  '网关连接': 'Gateway connection',
  '空间': 'Space',
  '默认空间': 'Default space',
  '当前空间连接': 'Current space connection',
  '空间名称': 'Space name',
  '添加空间': 'Add space',
  '最多可以保存 20 个空间。': 'You can save up to 20 spaces.',
  '当前没有可编辑的空间。': 'There is no space to edit.',
  '找不到要编辑的空间。': 'The space to edit could not be found.',
  '正在处理空间，请稍后重试。': 'A space operation is in progress. Try again shortly.',
  '找不到要切换的空间。': 'The selected space could not be found.',
  '找不到要删除的空间。': 'The space to delete could not be found.',
  '找不到要打开的空间。': 'The requested space could not be found.',
  '切换空间': 'Switch space',
  '加载空间失败，请重试。': 'Unable to load spaces. Try again.',
  '切换空间失败，请重试。': 'Unable to switch spaces. Try again.',
  '请填写空间名称。': 'Enter a space name.',
  '空间名称已存在。': 'That space name already exists.',
  '暂时无法创建空间，请重试。': 'Unable to create the space right now. Try again.',
  '切换到此空间': 'Switch to this space',
  '删除空间': 'Delete space',
  '正在删除...': 'Deleting...',
  '删除空间失败，请重试。': 'Unable to delete the space. Try again.',
  '例如：家庭电脑': 'For example: Home computer',
  '扫描二维码添加': 'Add with QR code',
  '手动登录 Gateway': 'Sign in manually',
  '移除当前空间': 'Remove current space',
  '正在移除...': 'Removing...',
  '同一局域网内可优先使用内网地址，外出时自动回到主地址。':
      'Use the LAN address first on the same network and fall back to the primary address when away.',
  '局域网地址': 'LAN address',
  '连接方式': 'Connection mode',
  '保存中...': 'Saving...',
  '网关在线，可以继续登录。': 'Gateway is online. You can continue signing in.',
  '健康检查接口不存在，请确认网关版本和地址是否正确。':
      'The health check endpoint does not exist. Check the Gateway version and address.',
  '网关有响应，但状态异常（HTTP ': 'Gateway responded with an abnormal status (HTTP ',
  '）。': ').',
  '无法连接到网关，请检查地址、端口或远端服务是否已启动。':
      'Unable to connect to the Gateway. Check the address, port, or whether the remote service is running.',
  '无法连接到网关，请检查地址、端口或确认远端服务是否已启动。':
      'Unable to connect to the Gateway. Check the address, port, or confirm the remote service is running.',
  '连接网关超时，请检查网络或确认远端服务是否已启动。':
      'Gateway connection timed out. Check the network or whether the remote service is running.',
  '登录失败': 'Sign-in failed',
  '验证码加载失败': 'Failed to load captcha',
  '验证码加载超时，请检查网络或确认远端服务是否已启动。':
      'Captcha loading timed out. Check the network or whether the remote service is running.',
  '网关返回了无法识别的验证码数据。': 'Gateway returned unrecognized captcha data.',
  '登录超时，请检查网络或确认远端服务是否已启动。':
      'Sign-in timed out. Check the network or whether the remote service is running.',
  '已选择只用局域网，但还没有填写局域网地址。':
      'LAN-only mode is selected, but no LAN address has been entered.',
  '网关地址格式不正确，请只填写域名或端口，例如 https://code.rcodex.org 或 http://192.168.1.10:8787':
      'Invalid Gateway address. Enter only a domain or endpoint, such as https://code.rcodex.org or http://192.168.1.10:8787.',
  '网关地址格式不正确，请填写 Gateway 根地址或 Relay 地址，例如 http://192.168.1.10:8787 或 https://relay.rcodex.org/gw-1234567890abcdef':
      'Invalid Gateway address. Enter a Gateway root URL or Relay address, such as http://192.168.1.10:8787 or https://relay.rcodex.org/gw-1234567890abcdef.',
  '请输入任务描述。': 'Enter a task description.',
  '连接异常': 'Connection issue',
  '连接遇到问题': 'Connection problem',
  '请检查网关连接。': 'Check the Gateway connection.',
  '扫码绑定 ESP32 小屏': 'Scan to pair an ESP32 display',
  '已配置局域网': 'LAN configured',
  '未配置局域网': 'LAN not configured',
  '网关返回了无法识别的 Agent 模式数据。':
      'The Gateway returned unrecognized agent mode data.',
  '使用 ChatGPT 账号登录官方 Codex，无需填写 API Key。':
      'Sign in to official Codex with your ChatGPT account. No API key is required.',
  '登录官方账号': 'Sign in to official account',
  '官方账号已登录': 'Official account signed in',
  '授权已超时，请重新登录。': 'Authorization timed out. Sign in again.',
  '无法发起官方登录，请确认没有正在执行的任务后重试。':
      'Could not start sign-in. Finish active tasks and try again.',
  '启用设置尚未保存，请先点击“保存”后再登录。':
      'Provider enable change is not saved yet. Tap Save before signing in.',
  '官方 Codex 正在使用，请结束当前任务后再修改登录状态。':
      'Official Codex is in use. Finish the current task before changing sign-in state.',
  '官方登录返回了无效的授权信息，请重试。':
      'Official sign-in returned invalid authorization data. Try again.',
  '官方登录暂不可用，请稍后重试。':
      'Official sign-in is temporarily unavailable. Try again later.',
  '退出后，官方 Codex 需要重新登录才能使用。':
      'Official Codex will require sign-in after you sign out.',
  '保存后即可登录官方 Codex 账号。': 'Save to sign in to the official Codex account.',
  '保存后即可登录 Antigravity 账号。': 'Save to sign in to your Antigravity account.',
  '使用 Google 账号登录 Antigravity CLI。':
      'Sign in to Antigravity CLI with your Google account.',
  '尚未安装 Antigravity CLI，请先安装后再登录。':
      'Antigravity CLI is not installed yet. Install it first before signing in.',
  'Antigravity 账号已登录': 'Antigravity account signed in',
  'Antigravity CLI 正在执行任务，请结束当前任务后再修改登录状态。':
      'Antigravity CLI has an active task. Finish it before changing sign-in state.',
  '打开授权页面完成 Google 登录后，将页面显示的授权码或完整回调链接粘贴到下方并提交。':
      'Open the authorization page, complete Google sign-in, then paste the displayed code or full callback URL below.',
  '登录 Google 账号': 'Sign in with Google',
  '退出后，Antigravity CLI 需要重新登录才能使用。':
      'Antigravity CLI will require sign-in after you sign out.',
  '无法发起授权登录，请确认没有正在执行的任务后重试。':
      'Could not start authorization. Finish active tasks and try again.',
  '登录授权会话已失效或超时，请重新发起授权。':
      'Authorization session expired. Start sign-in again.',
  'DevEco Code CLI 连接成功；登录状态将在首次会话时验证。':
      'DevEco Code CLI is reachable. Sign-in will be checked when starting a session.',
  'Antigravity CLI 连接成功；登录状态将在首次会话时验证。':
      'Antigravity CLI is reachable. Sign-in will be checked when starting a session.',
  '认证与模型': 'Authentication and models',
  '连接可用。': 'Connection available.',
  '连接测试失败。': 'Connection test failed.',
  '局域网连接失败': 'Local network connection failed',
  '登录已失效': 'Sign-in expired',
  '网关版本不兼容': 'Gateway version incompatible',
  '网关服务异常': 'Gateway service error',
  '网关返回了无法识别的 Provider 数据。':
      'The Gateway returned unrecognized provider data.',
  '网关返回了无法识别的 Provider 测试结果。':
      'The Gateway returned an unrecognized provider test result.',
  '每行一个模型。测试连接成功后会自动填充。':
      'One model per line. A successful test fills this automatically.',
  '连接可用，已读取模型列表。': 'Connection available. Model list loaded.',
  '测试连接': 'Test connection',
  '测试 Claude Code 连接失败': 'Failed to test Claude Code connection',
  '网关返回了无法识别的 Claude Code 配置。':
      'Gateway returned an unrecognized Claude Code config.',
  '网关返回了无法识别的响应，可能正在重启或代理异常。请稍后重试，必要时回到首页刷新服务状态。':
      'The Gateway returned an unrecognized response. It may be restarting or behind a proxy issue. Try again later or return home to refresh service status.',
  '网关返回了无法识别的可视化内容。': 'The Gateway returned invalid visualization content.',
  '会话连接失败': 'Session connection failed',
  '重新连接': 'Reconnect',
  '网关接口不存在，请检查网关地址只填写到域名或端口，不要带 /auth/login 等额外路径。':
      'Gateway endpoint not found. Check that the Gateway address only includes the domain or port, without extra paths such as /auth/login.',
  '连接中断，请先查看目录再重试': 'Connection lost. Check the directory before retrying.',
  '网关返回了无法识别的会话列表数据。': 'Gateway returned unrecognized session list data.',
  '网关返回了无法识别的 Token 用量数据。': 'Gateway returned unrecognized token usage data.',
  '网关返回了无法识别的会话详情数据。': 'Gateway returned unrecognized session detail data.',
  '网关返回了无法识别的会话概览数据。': 'Gateway returned unrecognized session overview data.',
  '网关返回了无法识别的文件改动数据。': 'Gateway returned unrecognized file change data.',
  '网关返回了无法识别的文件 diff 数据。': 'Gateway returned unrecognized file diff data.',
  '网关返回了无法识别的模型列表数据。': 'Gateway returned unrecognized model list data.',
  '网关返回了无法识别的允许目录数据。': 'Gateway returned unrecognized allowed folder data.',
  '网关返回了无法识别的会话创建结果。':
      'Gateway returned an unrecognized session creation result.',
  '网关返回了无法识别的自动授权规则数据。':
      'Gateway returned unrecognized auto-approval rule data.',
  '网关返回了无法识别的工作区文档内容。':
      'Gateway returned unrecognized workspace document content.',
  '网关返回了无法识别的工作区文件内容。':
      'Gateway returned unrecognized workspace file content.',
  '网关返回了无法识别的可导入会话数据。':
      'Gateway returned unrecognized importable session data.',
  '网关返回了无法识别的审批数据。': 'Gateway returned unrecognized approval data.',
  '网关返回了无法识别的会话事件数据。': 'Gateway returned unrecognized session event data.',
  '网关返回了无法识别的会话时间线数据。':
      'Gateway returned unrecognized session timeline data.',
  '网关返回了无法识别的审批结果。': 'Gateway returned an unrecognized approval result.',
  '网关返回了无法识别的继续会话结果。':
      'Gateway returned an unrecognized session continuation result.',
  '网关返回了无法识别的新会话结果。': 'Gateway returned an unrecognized new session result.',
  '网关返回了无法识别的会话配置结果。':
      'Gateway returned an unrecognized session settings result.',
  '网关返回了无法识别的附件上传结果。':
      'Gateway returned an unrecognized attachment upload result.',
  '网关返回了无法识别的会话中断结果。':
      'Gateway returned an unrecognized session interrupt result.',
  '网关返回了无法识别的会话插话结果。': 'Gateway returned an unrecognized steering result.',
  '目录接口不存在，请检查网关地址是否只填写到域名或端口。':
      'Directory endpoint not found. Check that the Gateway address only includes the domain or port.',
  '网关返回了无法识别的选择项结果。': 'Gateway returned an unrecognized choice result.',
  '当前空间': 'Current space',
  '用于排查显示、授权、用量和连接问题；代码变更的日常审阅请到 文件 > 改动。':
      'Use this to diagnose display, authorization, usage, and connection issues; review code changes under Files > Changes.',
  '连接诊断': 'Connection diagnostics',
  'Fast': 'Fast',
  '支持，需主动开启': 'Supported; opt-in required',
  '当前未提供 Fast': 'Fast not provided',
  '能力按当前网关规则显示，不代表连接测试结果。':
      'Capabilities follow the current Gateway rules and are not connection test results.',
  '刷新能力': 'Refresh capabilities',
  '配置完整': 'Configuration complete',
  '未提供': 'Not provided',
  '无法读取': 'Unavailable',
  '刷新失败，当前显示上次读取的数据。': 'Refresh failed. Showing the last retrieved data.',
  '网关运行与存储': 'Gateway runtime and storage',
  '主机 CPU': 'Host CPU',
  '主机内存占用': 'Host memory usage',
  'Gateway 进程内存': 'Gateway process memory',
  '资源采样时间': 'Resource sample time',
  '磁盘显示剩余 / 总容量；以上为网关主机资源。':
      'Disks show free / total capacity. These are Gateway host resources.',
  '天': 'd',
  '小时': 'h',
  '分钟': 'min',
  '在线客户端': 'Online clients',
  'App 客户端': 'App clients',
  'Web 客户端': 'Web clients',
  '客户端总数': 'Total clients',
  'WebSocket 连接数': 'WebSocket connections',
  '客户端采样时间': 'Client sample time',
  '一个客户端可有多条连接；客户端数量不是用户或绑定设备数量。':
      'A client can have multiple connections. Client count is not a count of users or paired devices.',
  '连接质量': 'Connection quality',
  '最近请求失败': 'Last request failed',
  '尚无记录': 'No records yet',
  '未建立实时连接': 'No live connection established',
  '请求成功': 'Request succeeded',
  '请求返回错误': 'Request returned an error',
  '请求连接失败': 'Request connection failed',
  '实时连接建立': 'Live connection established',
  '实时连接断开': 'Live connection disconnected',
  '实时连接恢复': 'Live connection restored',
  '实时连接未成功': 'Live connection attempt failed',
  '类型变更': 'Type changed',
  '其他变化': 'Other changes',
  '最近普通请求耗时': 'Latest regular request duration',
  '最近 20 次平均耗时': 'Average of the last 20 samples',
  '尚无样本': 'No samples yet',
  '最近成功请求': 'Last successful request',
  '最近收到响应': 'Last response received',
  '最近网络状态': 'Last network status',
  '实时连接': 'Live connection',
  '异常断线 / 自动重连': 'Unexpected disconnects / automatic reconnects',
  '实时连接记录已达上限': 'Live connection record limit reached',
  '诊断摘要': 'Diagnostics summary',
  '复制诊断摘要': 'Copy diagnostics summary',
  '诊断摘要（已脱敏）': 'Diagnostics summary (redacted)',
  '复制摘要': 'Copy summary',
  '诊断摘要已复制': 'Diagnostics summary copied',
  '复制失败，请重试': 'Copy failed. Please try again.',
  '摘要已截断': 'Summary truncated',
  '游离 HEAD': 'Detached HEAD',
  '最近提交': 'Latest commit',
  '提交记录': 'Commits',
  '只读': 'Read-only',
  '网关名称': 'Gateway name',
  '网关版本': 'Gateway version',
  '网关地址': 'Gateway address',
  '连接状态': 'Connection status',
  '正在连接网关并读取运行状态，稍后就会展示连接和 provider 诊断结果。':
      'Connecting to the Gateway and reading runtime status. Connection and provider diagnostics will appear shortly.',
  '二维码内容为空。': 'QR code content is empty.',
  '网关': 'Gateway',
  '扫码暂不可用。请手动填写 Gateway 地址。':
      'Scanning is unavailable. Enter the Gateway address manually.',
  '网关响应超时，请稍后重试；如果持续出现，请重启网关服务。':
      'The Gateway timed out. Try again later. Restart the Gateway service if the issue continues.',
  '网关返回了无法识别的模型 API 配置。':
      'The Gateway returned an unrecognized model API configuration.',
  '网关返回了无法识别的测试结果。': 'The Gateway returned an unrecognized test result.',
  '网关返回了无法识别的置顶结果。': 'The Gateway returned an unrecognized pin result.',
  '网关返回了无法识别的取消置顶结果。': 'The Gateway returned an unrecognized unpin result.',
  '网关返回了无法识别的重命名结果。': 'The Gateway returned an unrecognized rename result.',
  '测试模型 API 连接失败': 'Failed to test the model API connection',
  '查看 Codex 登录账号和当前 Provider 可用额度':
      'View the Codex account and quota available from the current provider',
  '当前认证方式不提供额度信息':
      'Rate limit details are unavailable for this authentication method',
  '请在 Codex 中完成 ChatGPT 登录后再刷新。':
      'Sign in to ChatGPT in Codex, then refresh.',
  '网关返回了无法识别的账号额度信息。':
      'The Gateway returned unrecognized account limit data.',
  '网关返回了无法识别的 Provider 额度信息。':
      'The Gateway returned unrecognized provider quota data.',
  '连接失败': 'Connection failed',
  '令牌已配置': 'Token configured',
  'Apps 取决于当前 Codex 登录账号和工作区权限':
      'Apps depend on the current Codex account and workspace access.',
  '网关返回了无法识别的 Hooks 列表。': 'The Gateway returned an unrecognized Hooks list.',
  '网关返回了无法识别的记忆设置。': 'The Gateway returned unrecognized memory settings.',
  '网关返回了无法识别的会话记忆设置。':
      'The Gateway returned unrecognized session memory settings.',
  '当前消息缺少会话连接信息，无法打开本地文件。':
      'This message is missing its session connection, so the local file cannot be opened.',
  '网关返回了无法识别的文件链接信息。': 'The Gateway returned unrecognized file link data.',
  '网关返回的文件路径为空。': 'The Gateway returned an empty file path.',
  '当前网关暂不支持该周期，已为你切换回今日': 'This gateway does not support this period. Showing today instead.',
  '扫码体验 rCodex': 'Scan for rCodex',
  '正在连接最新会话状态和最近消息。':
      'Connecting to the latest session state and recent messages.',
  '已登录，暂无窗口限额数据': 'Signed in, no rate-limit window data yet',
  '网关返回了无法识别的模型额度信息。': 'The Gateway returned unrecognized model quota data.',
  '请先完成官方授权登录或配置额度查询': 'Sign in or configure quota query first',
  '正在授权登录当前账号': 'Authorizing active account',
  '正在授权登录': 'Authorizing account',
  '重新登录当前账号': 'Re-login active account',
  '登录账号': 'Sign in',
  '登录': 'Sign in',
  'Antigravity CLI 正在执行任务，请先等待或中止当前任务后再修改登录状态。':
      'Antigravity CLI is busy running a task. Wait or abort before changing sign-in state.',
  'Antigravity CLI 正在执行任务，请结束当前任务后再退出登录。':
      'Antigravity CLI is busy running a task. Finish it before signing out.',
  '尚未完成 Google 授权登录，无法读取模型额度。':
      'Sign in with Google first to read model quotas.',
  '未登录 Google 账号': 'Google account not signed in',
  '官方直连': 'Official direct',
  '当前消息缺少连接配置，无法打开文件。':
      'Missing gateway connection info to open file.',
  '连接模式与局域网地址': 'Connection mode and LAN address',
  '公网中继': 'Relay',
  '中继': 'Relay',
  '请输入有效的 http:// 或 https:// 接口地址':
      'Please enter a valid http:// or https:// endpoint URL',
  '网关返回的头像上传结果格式异常。': 'Invalid avatar upload response from Gateway.',
  '网关返回的工作报告格式异常。': 'Invalid work report response from Gateway.',
  '网关返回的工作区目录格式异常。': 'Invalid workspace roots response from Gateway.',
  '网关返回了无法识别的分片上传会话。':
      'Unrecognized chunked upload session from Gateway.',
  '网关返回的记忆数据格式异常。': 'Invalid memory response from Gateway.',
  '网关未返回 OpenViking 组件状态。':
      'Gateway did not return OpenViking component status.',
  '网关返回的 CLI 并发设置格式异常。':
      'Invalid CLI concurrency response from Gateway.',
  '网关返回的 CLI 列表格式异常。':
      'Invalid managed CLI list response from Gateway.',
  '网关返回的 CLI 状态格式异常。': 'Invalid CLI status response from Gateway.',
  '网关返回的 CLI 操作结果格式异常。': 'Invalid CLI action response from Gateway.',
  '网关返回了无法识别的群附件上传结果。':
      'Unrecognized group attachment upload response from Gateway.',
  'P2P 直连探测': 'P2P Direct Probe',
  '探测结果': 'Probe Result',
  '未穿透': 'Not reachable directly',
  '未穿透，当前走中继保底': 'Not reachable directly, using relay fallback',
  'IPv6 直连': 'IPv6 Direct',
  'IPv4 打洞': 'IPv4 Hole Punch',
  '直连 RTT / 控制面 RTT': 'Direct RTT / Control RTT',
  '本地 UDP 或 STUN 探测受阻（疑似禁 UDP）':
      'Local UDP or STUN probe blocked (UDP may be restricted)',
  '网关侧 STUN 探测失败': 'Gateway STUN probe failed',
  '打洞超时，疑似对称 NAT 或防火墙拦截':
      'Hole punch timed out (symmetric NAT or firewall suspected)',
  '网关探测并发忙，请稍后重试': 'Gateway probe busy, try again shortly',
  '信令协商失败，请检查网关连接':
      'Signaling failed, check gateway connection',
  '探测未穿透': 'Probe did not punch through',
  '正在探测 P2P…': 'Probing P2P…',
  '测试 P2P 打洞': 'Test P2P Hole Punch',
  '重新探测 P2P': 'Retest P2P',
  '已有探测在进行中，请稍后重试。': 'Another probe is already running. Try again shortly.',
  'P2P 探测请求失败': 'P2P probe request failed',
  'NAT 类型': 'NAT Type',
  '手机': 'Phone',
  '锥形 NAT': 'Cone NAT',
  '对称 NAT': 'Symmetric NAT',
  'P2P 加密直连': 'P2P Encrypted Direct',
  '连接通道': 'Connection Path',
  'P2P 加密隧道': 'P2P Encrypted Tunnel',
  '隧道状态': 'Tunnel Status',
  '重连中': 'Reconnecting',
  '隧道 RTT': 'Tunnel RTT',
  '活跃流数': 'Active Streams',
  '传输协议': 'Transport',
  'P2P 隧道协商请求失败': 'P2P tunnel offer request failed',
  '立即重连 P2P': 'Reconnect P2P Now',
  '当前已通过端到端加密 P2P 隧道直连 Gateway。':
      'Connected directly to Gateway via end-to-end encrypted P2P tunnel.',
  '打洞中': 'Punching',
  '正在建立 P2P 直连': 'Establishing P2P direct tunnel',
  'P2P 隧道': 'P2P Tunnel',
  '打洞进行中…': 'Hole punching…',
  '暂不可用（已切中继）': 'Unavailable (Relay active)',
  '重试直连': 'Retry Direct Connection',
  '长按批准执行': 'Hold to Approve',
  '长按确认执行': 'Hold to Confirm',
  '访问令牌': 'Access Token',
  '粘贴访问令牌或直登链接': 'Paste access token or login URL',
  '隐藏访问令牌': 'Hide access token',
  '显示访问令牌': 'Show access token',
  '隐藏密码': 'Hide password',
  '显示密码': 'Show password',
  '改用账号密码登录': 'Sign in with password instead',
  '改用访问令牌登录': 'Sign in with access token instead',
  '或手动连接': 'Or connect manually',
  '粘贴': 'Paste',
  '请输入访问令牌': 'Please enter your access token',
  '当前网关版本较旧，暂不支持令牌登录':
      'Current Gateway version is older and does not support token sign-in.',
  '访问令牌无效，请确认后重试':
      'Invalid access token. Check it and try again.',
  '令牌登录响应缺少认证信息。':
      'Token sign-in response is missing authentication data.',
  '已从链接识别网关地址与令牌': 'Detected Gateway URL and token from link',
  '已自动提取令牌': 'Token extracted automatically',
  '连接并保存': 'Connect & Save',
  '扫码连接': 'Scan QR',
  '可用重置次数': 'Reset credits',
  '尚未完成 ChatGPT 授权登录，无法读取额度。': 'Sign in with ChatGPT to load quota.',
  '体验演示模式': 'Try Demo',
  '演示模式': 'Demo Mode',
  '退出演示': 'Exit Demo',
  '已退出演示模式': 'Exited Demo Mode',
  '演示空间': 'Demo Workspace',
  '演示': 'Demo',
  '本地离线体验': 'Offline Demo',
  '退出演示并连接网关': 'Exit Demo & Connect Gateway',
  '演示模式下暂不可用，连接网关后即可使用':
      'Unavailable in Demo Mode. Connect your Gateway to use this feature.',
  '职责说明': 'Role description',
  '轮换 Hook 令牌': 'Rotate Hook token',
  '轮换后，旧令牌将立即失效。': 'The previous token will expire immediately.',
  '轮换令牌失败，请重试。': 'Could not rotate the token. Try again.',
  '新令牌（仅此次显示）': 'New token (shown once)',
  '隐藏令牌': 'Hide token',
  '请输入有效的 HTTP 或 HTTPS 回调地址。': 'Enter a valid HTTP or HTTPS callback URL.',
  '连接中': 'Connecting',
};
