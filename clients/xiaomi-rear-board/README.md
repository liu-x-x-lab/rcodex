# rCodex Xiaomi Rear Board

面向 **小米 17 Pro / 17 Pro Max（妙享背屏）** 的极简独立 Token 看板客户端。复用 rCodex ESP32 Cute Board 的只读接口（`GET /widget/summary`）与官方扫码配对协议，针对 2.9 寸 OLED 背屏（`976×596`，左侧 `296px` 相机模组挖孔避让）做了表盘级极简信息设计。

## 特性

- **极简表盘 UI**：纯黑 `#000000` OLED 无边界设计，一眼直读今日 Token、12 小时热力节奏条、`1H / 7D` 核心指标与状态小宠物；有待确认任务时底部自动切换琥珀色提醒条。
- **零冗余交互**：轻点右侧显示区在「Token 表盘」与「当前任务动态」两页间切换；长按 0.75 秒呼出隐藏微调层（镜头避让宽度 `296 / 330 / 360` 与手动刷新）。
- **手机独立直连**：使用原生 Canvas 和系统网络接口，手机通过 Wi-Fi 或 5G 直连 Gateway，无需常开电脑；息屏自动暂停轮询，点亮背屏立即刷新。
- **免 Root 社区背屏方案**：配合开源 **Shizuku** 与 **MRSS (`MiRearScreenSwitcher`)** 投送并守护在背屏（`Display 1`），无需解锁 BL 或 Root。

## 目录结构

| 路径 | 说明 |
|------|------|
| `android/` | 零 Gradle 依赖的极简 Android 客户端源码（`assets/index.html` 仅供电脑预览） |
| `scripts/build-and-install.ps1` | Windows 一键编译、签名、安装并推送配置的脚本 |
| `pairing-helper/` | 可选 PC 端预览与 ESP32 兼容扫码配对助手（兼容 Relay E2EE） |

## 快速开始

### 1. 准备背屏环境（免 Root）

1. 在小米手机上安装开源 [Shizuku](https://github.com/RikkaApps/Shizuku/releases) 与 [MRSS (`MiRearScreenSwitcher`)](https://github.com/AntiOblivionis/MiRearScreenSwitcher/releases)。
2. 通过无线调试或电脑 ADB 激活 Shizuku，在 MRSS 内授予「始终允许」权限（若希望手机平放不自动退回主屏，可在 MRSS 中关闭「背屏遮盖检测」）。

### 2. 编译并安装客户端

确保本机已安装 Android SDK（`build-tools` + `platforms`）与 JDK 17+，连接手机开启 USB 调试与 USB 安装后执行：

```powershell
powershell -ExecutionPolicy Bypass -File clients/xiaomi-rear-board/scripts/build-and-install.ps1
```

Linux 安装 Android SDK 36、Build Tools 36.0.0 与 JDK 17 后，运行 `clients/xiaomi-rear-board/scripts/build-apk.sh`。脚本运行逻辑测试并验证签名，输出 `android/build/rcodex-rearboard-v2.0.apk`。可追加 `--out 文件路径` 复制 APK。覆盖安装需与原包使用同一签名，请核对宿主机调试证书。

### 3. 配置 Gateway 并投送到背屏

- **方式 A（手机内直接配置）**：打开手机上的 **rCodex RearBoard**，填写 Gateway 地址（如 `https://your-gateway.example.com`）和 rCodex 看板只读 Token（`rboard_...`），点击 **「保存并一键投送到背屏」**。
- **方式 B（兼容 ESP32 扫码配对）**：运行 `node clients/xiaomi-rear-board/pairing-helper/server.mjs`，浏览器打开 `http://127.0.0.1:18787/setup`，用 rCodex App 扫码自动生成并写入只读 `rboard_` Token，再用脚本同步到手机：

```powershell
powershell -ExecutionPolicy Bypass -File clients/xiaomi-rear-board/scripts/build-and-install.ps1 -SyncConfigOnly
```

### 4. 守护与恢复

从主屏开启「前台守护服务」，允许通知后即可从通知重投或停止守护。可选将应用加入电池优化白名单，并在最近任务下拉加锁。系统仍可能回收应用。主屏预览使用已保存的配置，换地址需要重新填写只读令牌。建议使用 HTTPS。息屏或离开表盘停止周期任务，恢复时先显示缓存并发起刷新。
