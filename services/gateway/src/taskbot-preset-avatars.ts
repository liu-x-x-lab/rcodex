import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  TaskBotAvatarAccessory,
  TaskBotAvatarMascot,
  TaskBotAvatarPalette,
} from "./taskbot-types.js";

export interface TaskBotPresetAvatar {
  id: string;
  name: string;
  role: string;
  mediaUrl: string;
  mediaKind: "image";
  mascot: TaskBotAvatarMascot;
  accessory: TaskBotAvatarAccessory;
  palette: TaskBotAvatarPalette;
}

/**
 * 16 款风格统一的内置拟人卡通职能头像（256x256 WebP，单张约 10~20KB，强缓存零额外带宽负担）：
 * 既覆盖常见产品/设计/研发/运维/测试/数据/安全/文档/秘书等职能，也可在创建或编辑任意小助手时一键选用。
 */
export const TASKBOT_PRESET_AVATARS: readonly TaskBotPresetAvatar[] = [
  {
    id: "pm",
    name: "产品经理",
    role: "产品定义与策略",
    mediaUrl: "/taskbots/avatars/preset-pm.webp",
    mediaKind: "image",
    mascot: "orca",
    accessory: "visor",
    palette: "ocean",
  },
  {
    id: "ux",
    name: "交互设计师",
    role: "信息架构与体验",
    mediaUrl: "/taskbots/avatars/preset-ux.webp",
    mediaKind: "image",
    mascot: "fox",
    accessory: "visor",
    palette: "cyan",
  },
  {
    id: "ui",
    name: "视觉设计师",
    role: "设计系统与美学",
    mediaUrl: "/taskbots/avatars/preset-ui.webp",
    mediaKind: "image",
    mascot: "coral",
    accessory: "spark",
    palette: "rose",
  },
  {
    id: "frontend",
    name: "前端主程",
    role: "界面与交互开发",
    mediaUrl: "/taskbots/avatars/preset-frontend.webp",
    mediaKind: "image",
    mascot: "coral",
    accessory: "spark",
    palette: "coral",
  },
  {
    id: "backend",
    name: "后端架构",
    role: "服务端与系统开发",
    mediaUrl: "/taskbots/avatars/preset-backend.webp",
    mediaKind: "image",
    mascot: "orca",
    accessory: "hardhat",
    palette: "ocean",
  },
  {
    id: "ops",
    name: "运维发布",
    role: "部署监控与排障",
    mediaUrl: "/taskbots/avatars/preset-ops.webp",
    mediaKind: "image",
    mascot: "bot",
    accessory: "antenna",
    palette: "moss",
  },
  {
    id: "qa",
    name: "质量评审",
    role: "边界测试与审计",
    mediaUrl: "/taskbots/avatars/preset-qa.webp",
    mediaKind: "image",
    mascot: "fox",
    accessory: "headset",
    palette: "amber",
  },
  {
    id: "data",
    name: "数据分析",
    role: "BI 指标与洞察",
    mediaUrl: "/taskbots/avatars/preset-data.webp",
    mediaKind: "image",
    mascot: "octo",
    accessory: "visor",
    palette: "moss",
  },
  {
    id: "growth",
    name: "增长文案",
    role: "用户增长与传播",
    mediaUrl: "/taskbots/avatars/preset-growth.webp",
    mediaKind: "image",
    mascot: "sprout",
    accessory: "antenna",
    palette: "coral",
  },
  {
    id: "pmo",
    name: "项目经理",
    role: "排期统筹与风控",
    mediaUrl: "/taskbots/avatars/preset-pmo.webp",
    mediaKind: "image",
    mascot: "owl",
    accessory: "headset",
    palette: "slate",
  },
  {
    id: "ppt",
    name: "商业演示",
    role: "PPT 与汇报叙事",
    mediaUrl: "/taskbots/avatars/preset-ppt.webp",
    mediaKind: "image",
    mascot: "orca",
    accessory: "spark",
    palette: "iris",
  },
  {
    id: "security",
    name: "安全合规",
    role: "安全架构与审计",
    mediaUrl: "/taskbots/avatars/preset-security.webp",
    mediaKind: "image",
    mascot: "owl",
    accessory: "hardhat",
    palette: "slate",
  },
  {
    id: "writer",
    name: "技术文档",
    role: "文档与知识沉淀",
    mediaUrl: "/taskbots/avatars/preset-writer.webp",
    mediaKind: "image",
    mascot: "bot",
    accessory: "headset",
    palette: "ocean",
  },
  {
    id: "secretary",
    name: "高级秘书",
    role: "决策辅助与协调",
    mediaUrl: "/taskbots/avatars/preset-secretary.webp",
    mediaKind: "image",
    mascot: "coral",
    accessory: "hardhat",
    palette: "amber",
  },
  {
    id: "architect",
    name: "系统架构师",
    role: "全局架构与把关",
    mediaUrl: "/taskbots/avatars/preset-architect.webp",
    mediaKind: "image",
    mascot: "owl",
    accessory: "visor",
    palette: "iris",
  },
  {
    id: "brand",
    name: "品牌创意",
    role: "品牌视觉与平面",
    mediaUrl: "/taskbots/avatars/preset-brand.webp",
    mediaKind: "image",
    mascot: "cat",
    accessory: "spark",
    palette: "amber",
  },
] as const;

let cachedPresetAvatarsDir: string | undefined;

/** 定位内置拟人头像静态资源目录（同时兼容 dist/ 运行产物与 src/ 开发测试态）。 */
export function resolveTaskBotPresetAvatarsDir(): string {
  if (cachedPresetAvatarsDir) return cachedPresetAvatarsDir;
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(currentDir, "preset-avatars"),
    path.resolve(currentDir, "..", "src", "preset-avatars"),
    path.resolve(currentDir, "..", "dist", "preset-avatars"),
  ];
  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
        cachedPresetAvatarsDir = dir;
        return dir;
      }
    } catch {
      // 忽略无效路径并继续回退
    }
  }
  cachedPresetAvatarsDir = candidates[0]!;
  return cachedPresetAvatarsDir;
}
