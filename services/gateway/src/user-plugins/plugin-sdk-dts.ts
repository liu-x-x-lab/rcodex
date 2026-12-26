export const RCODEX_PLUGIN_API_DTS = `// rcodex-plugin-api.d.ts (pluginApi: 1)
//
// rcodex-plugin.json (schemaVersion: 2) contributes.panels / messageActions 扩展插槽规范:
// - placement: "workspace.header" | "sidebar.nav" | "sidebar.footer" | "composer.toolbar" | "message.actions" | "status.bar"
// - openMode: "drawer" | "modal" | "page" | "popover"
// - displayMode: "icon-only" | "icon-label"
// - allowedPlacements?: PluginPlacementId[]（可选限制用户可在宿主「界面展示」中切换的位置范围）
// - logo?: 插件内相对路径（.svg / .png / .webp，<= 64KB），宿主自动安全校验并编码渲染
//
export interface RcodesPluginApiV1 {
  readonly apiVersion: 1;
  readonly pluginId: string;
  readonly slotId: string;
  readonly grantedCapabilities: readonly string[];

  readonly workspace: {
    getActive(): Promise<{ workspaceId: string; rootName: string; gitBranch?: string } | null>;
    listDir(relPath?: string): Promise<Array<{ name: string; path: string; kind: "file" | "dir"; sizeBytes?: number }>>;
    readFile(relPath: string, opts?: { encoding?: "utf8" | "base64" }): Promise<{ content: string; sizeBytes: number; mtimeMs: number }>;
    writeFile(relPath: string, content: string, opts?: { encoding?: "utf8" | "base64"; expectedMtimeMs?: number }): Promise<{ mtimeMs: number; sizeBytes: number }>;
    gitStatus(): Promise<{ branch: string; dirty: boolean; changed: Array<{ path: string; status: string }> }>;
    gitDiff(opts?: { path?: string; staged?: boolean; maxBytes?: number }): Promise<{ diff: string; truncated: boolean }>;
    gitLog(opts?: { sinceHours?: number; limit?: number; includeFiles?: boolean }): Promise<{
      isGitRepo: boolean;
      branch: string;
      truncated: boolean;
      commits: Array<{
        hash: string;
        authorName: string;
        committedAt: string;
        subject: string;
        filesChanged: number;
        insertions: number;
        deletions: number;
        files: Array<{ path: string; insertions: number; deletions: number }>;
      }>;
    }>;
  };

  readonly sessions: {
    list(opts?: { limit?: number; cursor?: string }): Promise<{
      items: Array<{
        id: string;
        title: string;
        sourceType?: "session" | "taskbot" | "botgroup" | "schedule" | "local";
        sourceLabel?: string;
        botId?: string;
        botName?: string;
        groupId?: string;
        groupName?: string;
        botHandle?: string;
        status: string;
        updatedAt: string;
        provider?: string;
        providerName?: string;
        model?: string;
        workspaceName?: string;
        currentTps?: number;
        liveInTps?: number;
        avgTps?: number;
        peakTps?: number;
        lastTurnSpeedTps?: number;
        sparkline?: number[];
        outSeries?: number[];
        inSeries?: number[];
        subagents?: Array<{
          id: string;
          name: string;
          role?: string;
          status: string;
          model?: string;
          updatedAt: string;
        }>;
        usage?: {
          total: number;
          input: number;
          cachedInput: number;
          output: number;
          reasoning: number;
          lastTokens?: number;
          contextWindow?: number;
          costUsd: number;
        };
      }>;
      nextCursor?: string;
    }>;
    getMessages(sessionId: string, opts?: { limit?: number }): Promise<Array<{ id: string; role: string; text: string; createdAt: string }>>;
    create(input: { title?: string; prompt: string; runtime?: string }): Promise<{ sessionId: string }>;
    sendMessage(sessionId: string, input: { text: string }): Promise<{ messageId: string }>;
  };

  readonly botgroups: {
    list(): Promise<Array<{ id: string; name: string; memberCount: number }>>;
    listBots(opts?: { includeDisabled?: boolean }): Promise<Array<{
      id: string;
      name: string;
      role?: string;
      provider: string;
      model?: string;
      enabled: boolean;
      groups: Array<{ groupId: string; groupName: string; handle?: string; role?: string }>;
    }>>;
    getMessages(groupId: string, opts?: { limit?: number }): Promise<Array<{ id: string; sender: string; senderBotId?: string; text: string; createdAt: string }>>;
    postMessage(groupId: string, input: { text: string }): Promise<{ messageId: string }>;
    listDeliverables(groupId: string): Promise<Array<{ name: string; sizeBytes: number; updatedAt: string }>>;
    exportTemplate(groupId: string): Promise<{
      template: Record<string, unknown>;
      markdownText: string;
      sanitization: {
        redactedCount: number;
        findings: Array<{
          ruleId: string;
          severity: "block" | "warn";
          field: string;
          line: number;
          matchPreview: string;
          suggestion: string;
        }>;
      };
    }>;
    getCloneResources(): Promise<{
      providers: Array<{
        providerConfigId: string;
        provider: string;
        type: string;
        displayName: string;
        defaultModel?: string;
        models: Array<{
          id: string;
          label: string;
          supportedReasoningEfforts?: string[];
          defaultEffort?: string;
        }>;
      }>;
      existingBots: Array<{
        id: string;
        name: string;
        description: string;
        avatar: Record<string, unknown>;
        provider: string;
        providerConfigId?: string;
        model?: string;
        reasoningEffort?: string;
        enabled: boolean;
        groupCount: number;
      }>;
      existingGroupNames: string[];
      limits: {
        maxGroups: number;
        maxMembers: number;
        maxBots: number;
        maxTemplateBytes: number;
      };
    }>;
    previewImport(input: {
      template?: Record<string, unknown>;
      templateJson?: string;
      overrides?: {
        groupName?: string;
        description?: string;
        capabilityPolicyMode?: "shadow" | "enforced";
        memberPlans?: Array<{
          handle: string;
          mode: "reuse" | "create";
          reuseBotId?: string;
          botName?: string;
          modelSelection?: {
            provider: string;
            providerConfigId?: string;
            model?: string;
            reasoningEffort?: string | null;
          };
        }>;
      };
    }): Promise<{
      valid: boolean;
      errors: string[];
      warnings: string[];
      suggestedGroupName: string;
      groupNameConflict: boolean;
      capacity: {
        groupsCurrent: number;
        groupsLimit: number;
        botsCurrent: number;
        botsLimit: number;
        willCreateBots: number;
      };
      memberResolutions: Array<{
        handle: string;
        role: string;
        mode: "reuse" | "create";
        botName: string;
        reuseBotId?: string;
        mappingStatus: "reused" | "matched" | "fallback" | "needs_selection";
        resolvedModel?: {
          provider: string;
          providerConfigId?: string;
          providerLabel?: string;
          model?: string;
          reasoningEffort?: string | null;
        };
        missingSkills: string[];
        highRiskCapabilities: string[];
        warnings: string[];
      }>;
      missingSkills: Array<{ skillName: string; memberHandles: string[] }>;
      hasHighRiskCapabilities: boolean;
    }>;
    importTemplate(input: {
      template?: Record<string, unknown>;
      templateJson?: string;
      overrides?: {
        groupName?: string;
        description?: string;
        capabilityPolicyMode?: "shadow" | "enforced";
        memberPlans?: Array<{
          handle: string;
          mode: "reuse" | "create";
          reuseBotId?: string;
          botName?: string;
          modelSelection?: {
            provider: string;
            providerConfigId?: string;
            model?: string;
            reasoningEffort?: string | null;
          };
        }>;
      };
      clientRequestId: string;
      confirmedByUser: true;
    }): Promise<{
      ok: true;
      group: Record<string, unknown>;
      createdBots: Array<Record<string, unknown>>;
      reusedBotIds: string[];
      missingSkills: Array<{ skillName: string; memberHandles: string[] }>;
      warnings: string[];
    }>;
  };

  readonly agents: {
    listModels(): Promise<Array<{ id: string; label: string; provider: string }>>;
    invoke(input: {
      modelId?: string;
      system?: string;
      prompt: string;
      maxTokens?: number;
      temperature?: number;
    }): Promise<{ text: string; modelId: string; usage?: { inputTokens?: number; outputTokens?: number } }>;
  };

  readonly telemetry: {
    getRecentRequests(opts?: {
      limit?: number; provider?: string; model?: string; onlyFailover?: boolean; sinceMs?: number;
      runtimeEngine?: "codex" | "claude" | "antigravity" | "pi-agent" | "acp" | "lightweight";
      sourceType?: "session" | "taskbot" | "botgroup" | "schedule" | "local" | "router" | "memory" | "draft";
      status?: "ok" | "error" | "cancelled";
    }): Promise<{
      generatedAt: string; totalBuffered: number;
      facets: { providers: Array<{ id: string; name: string }>; modelsByProvider: Record<string, string[]> };
      summary: {
        count: number; errorCount: number; failoverTotalCount: number; totalTokens: number;
        inputTokens: number; cachedInputTokens: number; cacheHitRate: number;
        totalEstimatedCostUsd: number; totalCacheSavedUsd: number;
        avgTtftMs: number | null; p95TtftMs: number | null; avgTps: number | null;
      };
      items: Array<{
        id: string; timestamp: string; status: "ok" | "error" | "cancelled"; errorCode?: string;
        sourceType: "session" | "taskbot" | "botgroup" | "schedule" | "local" | "router" | "memory" | "draft";
        operation: string; sourceLabel: string; actorName?: string;
        workspaceName?: string; locationDetail?: string; operationLabel?: string;
        jumpTarget?: { kind: "session" | "taskbot" | "botgroup"; id: string; seq?: number };
        runtimeEngine: "codex" | "claude" | "antigravity" | "pi-agent" | "acp" | "lightweight";
        provider: string; providerName: string; model: string; accountLabel?: string;
        failoverCount: number; failoverChain?: string[]; streaming: boolean; reasoningEffort?: string;
        tokensPerSecond?: number; ttftMs?: number; generationMs?: number; nonLlmMs?: number; totalDurationMs: number;
        inputTokens: number; outputTokens: number; cachedInputTokens: number; cacheHitRate?: number;
        reasoningTokens?: number; totalTokens: number; pricingMode: "api" | "subscription" | "unknown";
        estimatedCostUsd?: number; cacheSavedUsd?: number; toolCallCount?: number;
        contextUsedTokens?: number; contextWindowTokens?: number;
      }>;
    }>;
    getLive(opts?: {
      limit?: number;
      sourceTypes?: Array<"session" | "taskbot" | "botgroup" | "schedule" | "local">;
    }): Promise<{
      generatedAt: string;
      liveTps: number;
      peakTps: number;
      avgTps: number;
      activeCostUsd: number;
      activeTokens: { total: number; input: number; cachedInput: number; output: number; reasoning: number };
      sessions: Array<{
        id: string;
        title: string;
        sourceType: "session" | "taskbot" | "botgroup" | "schedule" | "local";
        sourceLabel?: string;
        botId?: string;
        botName?: string;
        groupId?: string;
        groupName?: string;
        botHandle?: string;
        status: string;
        provider: string;
        providerName: string;
        model?: string;
        workspaceName: string;
        updatedAt: string;
        currentTps: number;
        liveInTps?: number;
        avgTps: number;
        peakTps: number;
        lastTurnSpeedTps?: number;
        sparkline: number[];
        outSeries?: number[];
        inSeries?: number[];
        subagents?: Array<{
          id: string;
          name: string;
          role?: string;
          status: string;
          model?: string;
          updatedAt: string;
        }>;
        usage: {
          total: number;
          input: number;
          cachedInput: number;
          output: number;
          reasoning: number;
          lastTokens?: number;
          contextWindow?: number;
          costUsd: number;
        };
      }>;
      recentEvents: Array<{
        sessionId: string;
        timestamp: string;
        deltaOutputTokens: number;
        model?: string;
        provider?: string;
      }>;
    }>;
    getSummary(opts?: { period?: "today" | "7d" | "14d" | "30d" | "all" }): Promise<{
      generatedAt: string;
      period: "today" | "7d" | "14d" | "30d" | "all";
      lifetimeRawTotalTokens: number;
      tokenBreakdown: {
        rawTotalTokens: number;
        effectiveTotalTokens: number;
        inputTokens: number;
        cachedInputTokens: number;
        outputTokens: number;
        reasoningOutputTokens: number;
        lastRawTokens: number;
        lastEffectiveTokens: number;
        cacheHitRate: number;
        recent24hCacheHitRate?: number;
        recent24hInputTokens?: number;
        recent24hCachedInputTokens?: number;
        primaryInputTokens?: number;
        primaryCachedInputTokens?: number;
        primaryCacheHitRate?: number;
        systemInputTokens?: number;
        systemCachedInputTokens?: number;
        systemCacheHitRate?: number;
      };
      cacheAttribution?: {
        mainSessions: {
          sessionCount: number;
          rawTokens: number;
          effectiveTokens: number;
          inputTokens: number;
          cachedInputTokens: number;
          cacheHitRate?: number;
          sharePercent: number;
        };
        systemTasks: {
          sessionCount: number;
          rawTokens: number;
          effectiveTokens: number;
          inputTokens: number;
          cachedInputTokens: number;
          cacheHitRate?: number;
          sharePercent: number;
        };
        archived?: {
          sessionCount: number;
          rawTokens: number;
          effectiveTokens: number;
          inputTokens: number;
          cachedInputTokens: number;
          cacheHitRate?: number;
          sharePercent: number;
        };
      };
      trend: Array<{
        key: string;
        label: string;
        rawTokens: number;
        effectiveTokens: number;
        inputTokens?: number;
        cachedInputTokens?: number;
        cacheHitRate?: number;
      }>;
      rankings: {
        sessions: Array<{
          id: string;
          label: string;
          sublabel: string;
          count: number;
          rawTokens: number;
          effectiveTokens: number;
          cacheHitRate?: number;
          estimatedCostUsd?: number;
          unitPricing?: { canonicalId: string; input: number; output: number; cacheRead?: number };
        }>;
        workspaces: Array<{
          id: string;
          label: string;
          sublabel: string;
          count: number;
          rawTokens: number;
          effectiveTokens: number;
          cacheHitRate?: number;
          estimatedCostUsd?: number;
          unitPricing?: { canonicalId: string; input: number; output: number; cacheRead?: number };
        }>;
        providers: Array<{
          id: string;
          label: string;
          sublabel: string;
          count: number;
          rawTokens: number;
          effectiveTokens: number;
          cacheHitRate?: number;
          estimatedCostUsd?: number;
          unitPricing?: { canonicalId: string; input: number; output: number; cacheRead?: number };
        }>;
        models: Array<{
          id: string;
          label: string;
          sublabel: string;
          count: number;
          rawTokens: number;
          effectiveTokens: number;
          cacheHitRate?: number;
          estimatedCostUsd?: number;
          unitPricing?: { canonicalId: string; input: number; output: number; cacheRead?: number };
        }>;
        bots: Array<{
          id: string;
          label: string;
          sublabel: string;
          count: number;
          rawTokens: number;
          effectiveTokens: number;
          outputTokens: number;
          cacheHitRate?: number;
          estimatedCostUsd?: number;
          botId?: string;
          botName?: string;
          botHandle?: string;
          isManual?: boolean;
        }>;
      };
      contextPressure: Array<{
        sessionId: string;
        title: string;
        workspacePath: string;
        modelLabel: string;
        totalTokens: number;
        modelContextWindow: number;
        usedPercent: number;
        tone: "ok" | "attention" | "risk";
      }>;
      estimatedCost: {
        estimated: true;
        currency: "USD";
        amount: number;
        unitPricePerMillionTokens: number;
        tokenBasis: "effective" | "tiered_model";
        pricingSource?: "models.dev" | "fallback" | "flat";
        pricingUpdatedAt?: string;
        pricingModelCount?: number;
        cacheSavedAmount?: number;
        matchedTokenPercent?: number;
        matchedModelCount?: number;
        unmatchedModelCount?: number;
      };
      dailyActivity: Array<{
        date: string;
        rawTokens: number;
        effectiveTokens: number;
        sessionCount: number;
      }>;
      providerBreakdown: Array<{
        id: string;
        label: string;
        sessionCount: number;
        rawTokens: number;
        effectiveTokens: number;
        sharePercent: number;
      }>;
      sourceBreakdown: Array<{
        id: "session" | "botgroup" | "taskbot" | "memory" | "archived" | "local";
        label: string;
        sessionCount: number;
        rawTokens: number;
        effectiveTokens: number;
        sharePercent: number;
        inputTokens?: number;
        cachedInputTokens?: number;
        cacheHitRate?: number;
      }>;
    }>;
    getQuotas(opts?: { refresh?: boolean }): Promise<{
      fetchedAt: string;
      items: Array<{
        providerId: string;
        providerName: string;
        providerType: string;
        kind: "rate-limits" | "balance" | "antigravity" | "unsupported";
        accountLabel?: string;
        isActive?: boolean;
        loggedIn?: boolean;
        checkedAt?: string;
        stale?: boolean;
        refreshing?: boolean;
        windows?: Array<{
          id: string;
          name?: string;
          period: "primary" | "secondary";
          usedPercent: number;
          windowDurationMins?: number;
          resetsAt?: number;
        }>;
        balance?: {
          unit?: "USD" | "CNY" | "TOKENS" | "CUSTOM";
          unitSymbol?: string;
          unlimited?: boolean;
          limit?: number;
          used?: number;
          remaining?: number;
          expiresAt?: number;
        };
        antigravity?: Record<string, unknown>;
        error?: string;
      }>;
    }>;
  };

  readonly ui: {
    getContext(): Promise<{ theme: "light" | "dark"; locale: string; initialPayload?: unknown }>;
    notify(input: { level: "info" | "success" | "warning" | "error"; message: string }): Promise<void>;
    confirm(input: { title: string; description?: string; confirmText?: string }): Promise<boolean>;
    copyText(text: string): Promise<void>;
    downloadFile(input: { filename: string; content: string; mimeType?: "application/json" | "text/plain" | "text/markdown" }): Promise<void>;
    openFile(relPath: string, opts?: { viewerId?: string }): Promise<void>;
    openPanel(panelId: string, payload?: unknown): Promise<void>;
    runCommand(commandId: string, args?: unknown): Promise<void>;
  };

  readonly storage: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
    listKeys(): Promise<string[]>;
    getPublicSettings(): Promise<Record<string, string | boolean | number>>;
  };

  readonly network: {
    fetch(input: {
      url: string;
      method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
      headers?: Record<string, string>;
      body?: string;
      timeoutMs?: number;
    }): Promise<{ status: number; ok: boolean; headers: Record<string, string>; body: string; truncated: boolean }>;
  };

  readonly events: {
    on(
      event:
        | "theme.changed"
        | "activeContext.changed"
        | "session.completed"
        | "session.failed"
        | "session.usage.updated"
        | "workspace.fileChanged",
      handler: (payload: unknown) => void,
    ): () => void;
  };
}

declare global {
  interface Window {
    readonly rcodex: RcodesPluginApiV1;
  }
}
`;
