## Summary / 改动说明

<!-- 简述本次修改解决的问题、改动范围及主要实现思路 -->

## Related Issue / 关联 Issue

- Fixes #

## Verification / 验证结果

<!-- 请列出本地实际运行通过的检查命令与结果 -->
- [ ] `services/gateway`: `npm run typecheck && npm run build && npm test`
- [ ] `apps/desktop`: `npm run check`
- [ ] `plugins/feishu`: `npm run build && npm test`
- [ ] `apps/mobile`: `flutter analyze && flutter test`
- [ ] `node scripts/audit_opensource_readiness.mjs --mode repo`

## Checklist / 提交前确认

- [ ] 本次改动未引入任何硬编码凭据、私有密钥、内网 IP 或个人路径
- [ ] 涉及安装、配置或平台能力变更时，已同步更新 `README.md` 与 `README.en.md`
- [ ] 我确认本次提交内容符合本仓库 `AGPL-3.0-only` 开源协议要求（见 `LICENSE`）
