# rCodex Clients

这个目录放置 rCodex 生态里的外部客户端和硬件端能力。

## ESP32 Board

`esp32-board/` 是 ESP32-P4 触摸屏桌面小看板客户端。它只保留新固件和硬件基础模块，不再迁入早期键盘固件的审批/PTY/USB HID 业务。

当前定位：可爱的 rCodex 桌面状态物件，而不是严肃运维监控屏。

## Xiaomi Rear Board

`xiaomi-rear-board/` 是面向小米 17 Pro / 17 Pro Max 妙享背屏（2.9 寸 OLED，`976×596`）的极简独立看板客户端。复用 `GET /widget/summary` 接口与 ESP32 官方扫码配对协议，配合免 Root 社区工具 Shizuku + MRSS 实现脱离电脑直连 Gateway 的表盘级 Token 状态显示。
