# rCodex Gateway 升级指南

Gateway `2.2.4` 配合 Android / iOS `2.2.4`（兼容 `2.0.0+`）使用。本次为联合正式升级，上线智能体模型分组 V2 全览调度台、普通会话首轮发图与日常助手通用文件上传、移动端居中悬浮花瓣头像动效，并修复协作群派单/隔离/续聊、ACP 长任务超时与多端稳定性问题。升级前建议先备份配置和数据目录，等待已有任务完成。

```bash
npm install -g @rcodex-lab/gateway@2.2.4
rcodex-gateway start
```

升级到 `2.2.4` 后：

- 运行 `rcodex-gateway --version` 核对版本号为 `2.2.4`。
- Console 已提供智能体模型分组 V2 全览调度台与批量换源，普通会话与日常助手支持首轮发图及通用文件上传。
- 建议同步将 Android / iOS 客户端升级至 `2.2.4` 以获得居中悬浮花瓣头像动效、跨端文件上传与多项稳定性修复。

[版本说明](https://dl.rcodex.org/rcodex/releases/2.2.4.html) · [Android APK](https://dl.rcodex.org/rcodex/rCodex-latest.apk) · [iOS IPA](https://dl.rcodex.org/rcodex/rCodex-latest.ipa)
