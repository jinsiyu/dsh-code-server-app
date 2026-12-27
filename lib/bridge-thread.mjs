/**
 * lib/bridge-thread.mjs — 把「被面板观看的会话」投影成有界的对话条目流(0.3.22)。
 *
 * 方向:DSH → 编辑器。编辑器里的「问 DSH」面板/对话框要像 DSH 对话那样显示内容,数据来自
 * **正规的实时通道** `sessionController.follow()`(冷安全:开帧给 `cursor`,之后是
 * gap-free 的耐久事件帧 + 无游标的助手流帧)。
 *
 * 为什么不用别的(都核查过):
 *   - 同步读会话历史(`Session.snapshotEvents/eventAt/ownEvents`)已被 DSH 明令禁止新增调用
 *     (`.agents/notes/.../2026-09-09-deprecate-synchronous-session-event-reads.zh.md`);
 *   - `sessionController.page()` 是**历史分页** —— 本版本按用户要求**只渲染新内容**,不调用它;
 *   - 投影(`turnOutline` 等)只给有界预览(50/120 字符),不够渲染正文。
 *
 * `follow` 的帧形状(源码实证,`packages/api/session-controller/src/types.ts:515`):
 *   | { type:'snapshot'; cursor; records[]; assistantStream? }   ← 开帧(历史,本版本**丢弃**)
 *   | { type:'event'; event: SessionWireEvent }                  ← 耐久事件
 *   | { type:'assistant-stream'; frame: { type:'start'|'chunk'; turn; chunk } }
 *
 * 有界:每会话 ≤ `MAX_ENTRIES` 条、单条正文 ≤ `MAX_TEXT`、同时 watch ≤ `MAX_WATCHED`(LRU + abort)。
 */

import { splitEditorPrompt } from './bridge-session.mjs';

/** 每个会话保留的条目上限(丢最旧的;更早的内容本版本不提供)。 */
export const MAX_ENTRIES = 120;

/** 单条正文上限(超出截断并标注)。 */
export const MAX_TEXT = 8000;

/** 同时 watch 的会话上限。 */
export const MAX_WATCHED = 4;

/** 工具参数 / 原因摘要上限。 */
export const MAX_SUMMARY = 160;

/** 截断到上限并标注。 */
function clip(text, limit = MAX_TEXT) {
  if (typeof text !== 'string') return '';
  return text.length > limit ? `${text.slice(0, limit)}…(已截断)` : text;
}

/**
 * 从消息内容块里取**正文**与**思考**(0.3.23 起思考也进面板,默认折叠)。
 *
 * DSH 的内容块类型(`packages/llm/llm/src/types.ts`):`{type:'text',text}` 是给用户看的正文,
 * `{type:'reasoning',text}` 是模型的思考过程 —— 面板以前把它整个丢掉,于是"像官方对话"
 * 少了最显眼的那一块(官方的 Think 行默认折叠,点开才展开)。
 */
export function partsOfContent(content) {
  if (!Array.isArray(content)) return { text: '', thinking: '' };
  const texts = [];
  const thinkings = [];
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
    else if (block.type === 'reasoning' && typeof block.text === 'string') thinkings.push(block.text);
  }
  return { text: clip(texts.join('')), thinking: clip(thinkings.join('')) };
}

/** 只取正文(旧签名保留;思考不进正文)。 */
export function textOfContent(content) {
  return partsOfContent(content).text;
}

/** 工具调用摘要:从原始 JSON 参数里抽一个最有信息量的字段(路径 / 命令首行)。 */
export function summarizeToolArguments(rawArguments) {
  if (typeof rawArguments !== 'string' || rawArguments.trim() === '') return '';
  let args;
  try {
    args = JSON.parse(rawArguments);
  } catch {
    return clip(rawArguments, MAX_SUMMARY);
  }
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return '';
  for (const key of ['file_path', 'path', 'command', 'pattern', 'query', 'url', 'prompt']) {
    const value = args[key];
    if (typeof value === 'string' && value.trim() !== '') return clip(value.split('\n')[0], MAX_SUMMARY);
  }
  const keys = Object.keys(args);
  return keys.length === 0 ? '' : clip(keys.slice(0, 4).join(', '), MAX_SUMMARY);
}

/** 一个会话的投影状态(纯数据,便于单测)。 */
export function createThreadState(sessionId) {
  return {
    sessionId,
    entries: [],
    /** tool/call 的 callId → entries 下标(用于 result 回填)。 */
    callIndex: new Map(),
    /** 流式条目在 entries 里的下标(没有则 null)。 */
    streamingIndex: null,
    /** 流式条目属于哪一轮;换轮时新建条目。 */
    streamingTurn: null,
    error: null,
    /** 修订号:每次有可见变化 +1(对话框据此只在变化时拉全量状态)。 */
    rev: 0,
  };
}

/** 重建 callId / 流式条目索引(条目数很小,整表扫一遍最不容易错)。 */
function rebuildIndex(state) {
  state.callIndex.clear();
  state.streamingIndex = null;
  for (let i = 0; i < state.entries.length; i += 1) {
    const item = state.entries[i];
    if (item.callId !== undefined) state.callIndex.set(String(item.callId), i);
    if (item.streaming === true) state.streamingIndex = i;
  }
}

/** 追加一条条目;超上限时丢最旧。 */
function push(state, entry) {
  state.entries.push(entry);
  if (state.entries.length > MAX_ENTRIES) state.entries.shift();
  rebuildIndex(state);
  return state.entries.length - 1;
}

/**
 * 助手流帧(SessionAssistantStreamFrame):正文取 `text-delta`,思考取 `reasoning-delta`。
 *
 * 两者都累积到**同一个**流式条目上(text / thinking 两个字段),所以面板可以在"思考中"
 * 就先显示折叠的思考行,正文到了再往下长 —— 与 DSH 界面的观感一致。
 */
export function applyStreamFrame(state, frame) {
  if (frame === null || typeof frame !== 'object' || frame.type !== 'chunk') return false;
  const chunk = frame.chunk;
  if (chunk === null || typeof chunk !== 'object' || typeof chunk.text !== 'string') return false;
  const isText = chunk.type === 'text-delta';
  const isThinking = chunk.type === 'reasoning-delta';
  if (!isText && !isThinking) return false;
  const turn = Number.isSafeInteger(frame.turn) ? frame.turn : null;
  const field = isText ? 'text' : 'thinking';
  if (state.streamingIndex !== null && state.streamingTurn === turn) {
    const current = state.entries[state.streamingIndex];
    current[field] = clip((current[field] ?? '') + chunk.text);
    return true;
  }
  state.streamingIndex = push(state, {
    role: 'assistant',
    text: isText ? clip(chunk.text) : '',
    thinking: isThinking ? clip(chunk.text) : '',
    streaming: true,
  });
  state.streamingTurn = turn;
  return true;
}

/**
 * 把一个会话事件投影进状态。
 * @param {ReturnType<typeof createThreadState>} state
 * @param {{type: string, seq?: number, data?: object}} event `SessionWireEvent`
 * @returns {boolean} 是否变化
 */
export function applyEvent(state, event) {
  if (state === null || event === null || typeof event !== 'object') return false;
  const data = event.data ?? {};

  if (event.type === 'user/message') {
    const text = partsOfContent(data.content).text;
    if (text === '') return false;
    // **消息来源**(0.3.43):别的工具注入的上下文也被 DSH 记成 user/message,但它们的 source
    // 不是 `{kind:'user'}`(官方界面按"上下文注入"折叠显示)。面板照做:只有 kind==='user'
    // 才是用户气泡,其余的渲染成折叠的「上下文注入」。
    const source = data.source ?? data.message?.source ?? null;
    const sourceKind = source !== null && typeof source === 'object' && typeof source.kind === 'string'
      ? source.kind
      : 'user';
    if (sourceKind !== 'user') {
      push(state, { role: 'user', text, sourceKind, context: '' });
      return true;
    }
    // 桥自己拼的消息(位置行 + 选区代码块 + 用户原话)拆开:上下文折叠显示,气泡只留原话。
    // 认不出来(用户在 DSH 界面里自己敲的)→ 整段当原话。
    const { context, question } = splitEditorPrompt(text);
    if (context === '') push(state, { role: 'user', text });
    else push(state, { role: 'user', text: question, context });
    return true;
  }

  if (event.type === 'assistant/message') {
    const { text, thinking } = partsOfContent(data.message?.content);
    const streamingIndex = state.streamingIndex;
    state.streamingIndex = null;
    state.streamingTurn = null;
    if (streamingIndex !== null && state.entries[streamingIndex] !== undefined) {
      // 耐久消息落地:原地替换同一轮的流式临时条目(不重复显示,顺序也不变)。
      // 正文与思考都空(例如整轮只有工具调用)→ 撤掉这条临时条目。
      if (text === '' && thinking === '') {
        state.entries.splice(streamingIndex, 1);
        rebuildIndex(state);
        return true;
      }
      state.entries[streamingIndex] = { role: 'assistant', text, thinking };
      rebuildIndex(state);
      return true;
    }
    if (text === '' && thinking === '') return false;
    push(state, { role: 'assistant', text, thinking });
    return true;
  }

  if (event.type === 'tool/call') {
    const callId = typeof data.callId === 'string' ? data.callId : undefined;
    const index = push(state, {
      role: 'tool',
      callId,
      name: typeof data.name === 'string' ? data.name : 'tool',
      summary: summarizeToolArguments(data.arguments),
      status: 'running',
    });
    if (callId !== undefined) state.callIndex.set(callId, index);
    return true;
  }

  if (event.type === 'tool/result') {
    const callId = data.message?.source?.callId;
    const index = callId === undefined ? undefined : state.callIndex.get(String(callId));
    if (index === undefined) return false;
    const block = Array.isArray(data.message?.content) ? data.message.content[0] : undefined;
    state.entries[index].status = block !== undefined && block.isError === true ? 'error' : 'ok';
    return true;
  }

  // 授权审计(会话事件,log-only):面板据此显示"已授权一次 / 已拒绝"。
  if (event.type === 'approval/asked') {
    push(state, {
      role: 'approval',
      approvalId: typeof data.id === 'string' ? data.id : undefined,
      toolName: typeof data.toolName === 'string' ? data.toolName : 'tool',
      summary: typeof data.reason === 'string' ? clip(data.reason, MAX_SUMMARY) : '',
      status: 'asked',
    });
    return true;
  }

  if (event.type === 'approval/decided') {
    const id = typeof data.id === 'string' ? data.id : undefined;
    for (let i = state.entries.length - 1; i >= 0; i -= 1) {
      const item = state.entries[i];
      if (item.role === 'approval' && (id === undefined || item.approvalId === id)) {
        item.status = typeof data.outcome === 'string' ? data.outcome : 'unavailable';
        return true;
      }
    }
    return false;
  }

  return false;
}

/**
 * 收一帧 `follow` 输出。
 * 开帧(`snapshot`)只取 `cursor` 与助手流基线 —— 历史记录按"只渲染新内容"丢弃。
 * 任何可见变化都让 `rev` +1:对话框靠它判断"要不要拉全量状态"(每 900ms 只问一个数字)。
 */
export function consumeFrame(state, frame) {
  if (state === null || frame === null || typeof frame !== 'object') return false;
  if (frame.type === 'snapshot') {
    state.cursor = Number.isSafeInteger(frame.cursor) ? frame.cursor : state.cursor ?? 0;
    return false; // 不渲染历史
  }
  let changed = false;
  if (frame.type === 'assistant-stream') changed = applyStreamFrame(state, frame.frame);
  else if (frame.type === 'event') changed = applyEvent(state, frame.event);
  // 兼容:调用方直接喂会话事件(测试与降级路径)
  else if (typeof frame.type === 'string' && frame.data !== undefined) changed = applyEvent(state, frame);
  if (changed) state.rev += 1;
  return changed;
}

/** 给 `/sync` 的快照(纯 JSON)。 */
export function threadSnapshot(state) {
  return {
    cursor: Number.isSafeInteger(state.cursor) ? state.cursor : null,
    /** 修订号:变了才需要重新拉全量(对话框的轮询靠它省流量)。 */
    rev: Number.isSafeInteger(state.rev) ? state.rev : 0,
    entries: state.entries.map((entry) => ({
      role: entry.role,
      text: entry.text ?? null,
      // 思考过程(0.3.23):面板渲染成官方那样的折叠行,默认收起。
      thinking: entry.thinking ?? null,
      // 注入的上下文(0.3.24):桥自己拼的位置行 + 选区代码块,面板折叠显示(0.3.23 之前是平铺)。
      context: entry.context ?? null,
      streaming: entry.streaming === true,
      name: entry.name ?? null,
      callId: entry.callId ?? null,
      summary: entry.summary ?? null,
      status: entry.status ?? null,
      approvalId: entry.approvalId ?? null,
      // 消息来源(0.3.43):'' / null = 用户自己说的;其它值(plugin 等)= 上下文注入,面板折叠显示。
      sourceKind: entry.sourceKind ?? null,
    })),
  };
}

/**
 * 一个被观看的会话该用哪种 `SessionAddress`(0.3.80)。
 *
 * DSH 0.4.0-rc.1 的 `validateAddress`(`dsh-api-session-controller/src/history.ts`):
 *   - 普通会话 ⇒ `{kind:'session', sessionId}`;
 *   - `header.origin === 'subagent'` 的会话 ⇒ 必须用 durable parent 地址:
 *     `{kind:'subagent', parentSessionId: header.parentSession, childSessionId: sessionId, mode}`
 *     否则直接抛「subagent Sessions require their durable parent address」。
 *
 * `mode` 传 `'unknown'`:校验只在 mode 不是 unknown 时才比对投影里的真实 mode,所以不用
 * 先读投影;省略 parentSession(旧格式 / 孤儿)时退回普通地址。
 *
 * @param {object} agent 活着的 Agent(`agent.session.header` 是 SessionHeader)
 * @param {string} sessionId 要跟随的会话 id
 * @returns {{kind:'session', sessionId:string}|{kind:'subagent', parentSessionId:string, childSessionId:string, mode:'unknown'}}
 */
export function sessionAddressOf(agent, sessionId) {
  const header = agent !== null && typeof agent === 'object' && agent.session !== null
    && typeof agent.session === 'object' ? agent.session.header : undefined;
  if (header !== null && typeof header === 'object' && header.origin === 'subagent'
    && typeof header.parentSession === 'string' && header.parentSession !== '') {
    return { kind: 'subagent', parentSessionId: header.parentSession, childSessionId: sessionId, mode: 'unknown' };
  }
  return { kind: 'session', sessionId };
}

/**
 * watch 注册表。
 *
 * @param {{resolveController: () => object|undefined, log?: (message: string) => void,
 *          maxWatched?: number, resolveAddress?: (sessionId: string) => object}} deps
 *   `resolveController()` 每次现取(host 侧一律 `ctx.get`);`resolveAddress` 把会话 id 变成
 *   `SessionAddress` —— subagent 会话必须用 durable parent 地址(见 `sessionAddressOf`)。
 */
export function createThreadRegistry(deps) {
  const log = deps.log ?? (() => {});
  const maxWatched = deps.maxWatched ?? MAX_WATCHED;
  /** sessionId → {state, abort} */
  const watched = new Map();

  function controller() {
    try {
      return deps.resolveController();
    } catch (err) {
      log(`取 sessionController 失败:${err && err.message ? err.message : String(err)}`);
      return undefined;
    }
  }

  function unwatch(sessionId) {
    const entry = watched.get(sessionId);
    if (entry === undefined) return false;
    watched.delete(sessionId);
    try {
      entry.abort.abort();
    } catch {
      // abort 失败不影响正确性
    }
    return true;
  }

  /** 给一个会话选 follow 用的地址;解析失败一律退回普通会话地址(旧宿主没有 subagent 概念)。 */
  function addressOf(sessionId) {
    try {
      if (typeof deps.resolveAddress === 'function') {
        const resolved = deps.resolveAddress(sessionId);
        if (resolved !== null && typeof resolved === 'object'
          && (resolved.kind === 'session' || resolved.kind === 'subagent')) return resolved;
      }
    } catch (err) {
      log(`解析会话 ${sessionId} 的地址失败:${err && err.message ? err.message : String(err)}`);
    }
    return { kind: 'session', sessionId };
  }

  async function run(sessionId, entry, signal) {
    try {
      const service = entry.service;
      const stream = service.follow(
        { address: entry.address, maxMessages: 50, assistantStream: true },
        signal,
      );
      for await (const frame of stream) {
        if (signal.aborted) break;
        consumeFrame(entry.state, frame);
      }
    } catch (err) {
      if (!signal.aborted) {
        entry.state.error = `会话订阅失败:${err && err.message ? err.message : String(err)}`;
        log(`会话 ${sessionId} 订阅结束:${entry.state.error}`);
      }
    }
  }

  function watch(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return false;
    if (watched.has(sessionId)) return true;
    const service = controller();
    if (service === undefined || typeof service.follow !== 'function') return false;
    while (watched.size >= maxWatched) {
      const oldest = watched.keys().next().value;
      log(`watch 超过 ${maxWatched} 个,丢弃最旧的会话 ${String(oldest)}`);
      unwatch(oldest);
    }
    const abort = new AbortController();
    const entry = { service, state: createThreadState(sessionId), abort, address: addressOf(sessionId) };
    watched.set(sessionId, entry);
    void run(sessionId, entry, abort.signal);
    return true;
  }

  return {
    watch,
    unwatch,
    /** 按扩展声明的 watch 列表对齐(多余的停止、缺的建立)。 */
    sync(sessionIds) {
      if (!Array.isArray(sessionIds)) return;
      const wanted = new Set(sessionIds.filter((id) => typeof id === 'string' && id !== ''));
      for (const id of [...watched.keys()]) if (!wanted.has(id)) unwatch(id);
      for (const id of wanted) watch(id);
    },
    /** 快照:返回面板关心的那个会话(数组首个);没 watch 到就返回空壳。 */
    snapshot(sessionIds) {
      const wanted = Array.isArray(sessionIds) ? sessionIds : [...watched.keys()];
      for (const id of wanted) {
        const entry = watched.get(id);
        if (entry !== undefined) {
          return { available: true, sessionId: id, ...threadSnapshot(entry.state), error: entry.state.error ?? null };
        }
      }
      return { available: watched.size > 0, sessionId: null, cursor: null, entries: [], error: null };
    },
    /** 有没有可用的会话服务(面板据此区分"宿主没能力"与"没在 watch")。 */
    supported() {
      const service = controller();
      return service !== undefined && typeof service.follow === 'function';
    },
    /**
     * 被观看会话的修订号(0.3.24):对话框每 900ms 只问这一个数字,变了才拉全量状态。
     * 没 watch 到就返回 0。
     */
    rev(sessionIds) {
      const wanted = Array.isArray(sessionIds) ? sessionIds : [...watched.keys()];
      for (const id of wanted) {
        const entry = watched.get(id);
        if (entry !== undefined) return entry.state.rev;
      }
      return 0;
    },
    /** 该会话是否在 watch 中(授权拦截据此判断"面板是否在看")。 */
    isWatched(sessionId) {
      return watched.has(sessionId);
    },
    /** 卸载:abort 全部订阅。 */
    dispose() {
      for (const id of [...watched.keys()]) unwatch(id);
    },
  };
}
