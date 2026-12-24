export type InputRequestStatus = "pending" | "sending" | "uncertain" | "submitted" | "cancelled" | "expired";

export interface InputRequestOption {
  label: string;
  description: string;
}

export interface InputRequestQuestion {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  isSecret: boolean;
  multiSelect?: boolean;
  options: InputRequestOption[];
}

export interface InputRequest {
  id: string;
  sessionId: string;
  threadId: string;
  turnId: string;
  itemId: string;
  /** 子 Agent 保留原生线程/轮次，同时绑定主会话发起问题时的上下文。 */
  ownerThreadId?: string;
  ownerTurnId?: string;
  revision?: number;
  backendRequestId?: string | number;
  /** 旧记录缺省为 server-request 且阻塞。异步消息不伪造 RPC id。 */
  transport?: "server-request" | "async-message" | "claude-tool" | "acp-elicitation" | "codex-elicitation";
  isBlocking?: boolean;
  status: InputRequestStatus;
  summary: string;
  questions: InputRequestQuestion[];
  createdAt: string;
  resolvedAt?: string;
  answers?: Record<string, string[]>;
  skippedQuestionIds?: string[];
  submissionId?: string;
  answerFingerprint?: string;
  closedReason?: string;
}
