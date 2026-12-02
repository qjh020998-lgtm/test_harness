import type {
  ToolCallEvent,
  ToolCallFinishedEvent,
  ToolCallStartedEvent,
} from '../domain/events.js'

export interface ToolCallPair {
  readonly callId: string
  readonly started: ToolCallStartedEvent
  readonly finished: ToolCallFinishedEvent
}

export interface CallPairing {
  readonly pairs: readonly ToolCallPair[]
  /** 缺少开始或结束事件的 callId，出现在报告里即表示调用中断。 */
  readonly unpaired: readonly string[]
}

/** 按出现顺序把同一 callId 的开始与结束事件配对。 */
export function pairCallEvents(events: readonly ToolCallEvent[]): CallPairing {
  const callIds: string[] = []
  const started = new Map<string, ToolCallStartedEvent>()
  const finished = new Map<string, ToolCallFinishedEvent>()

  for (const event of events) {
    if (!callIds.includes(event.callId)) {
      callIds.push(event.callId)
    }
    if (event.type === 'tool.call.started') {
      started.set(event.callId, event)
    } else {
      finished.set(event.callId, event)
    }
  }

  const pairs: ToolCallPair[] = []
  const unpaired: string[] = []
  for (const callId of callIds) {
    const start = started.get(callId)
    const end = finished.get(callId)
    if (start && end) {
      pairs.push({ callId, started: start, finished: end })
    } else {
      unpaired.push(callId)
    }
  }

  return { pairs, unpaired }
}

export interface EventLog {
  emit(event: ToolCallEvent): void
  events(): readonly ToolCallEvent[]
  pairing(): CallPairing
}

/** 内存中的事件记录器；运行产物落盘由后续 stage 的 run 目录负责。 */
export function createEventLog(): EventLog {
  const recorded: ToolCallEvent[] = []

  return {
    emit(event: ToolCallEvent): void {
      recorded.push(event)
    },
    events(): readonly ToolCallEvent[] {
      return [...recorded]
    },
    pairing(): CallPairing {
      return pairCallEvents(recorded)
    },
  }
}
