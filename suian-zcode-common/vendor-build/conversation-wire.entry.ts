// vendor/conversation-wire.js 的构建入口：只再导出评论状态流与协议消费方使用的六个名字。
// 上游没有汇总这六个导出的模块，垫片由重建脚本（conversation-wire.mjs）经 stdin 送入 esbuild，
// 相对路径以传入的源码根目录为基准，源码树里不新增任何文件。
// 语句顺序不改变产物字节；按清单 entryExports 的顺序书写。
export { TopicWireFrameAssembler } from "./packages/shared/src/zcode-protocol-v4/wire-assembler.js";
export { PROTOCOL_V4_LIMITS } from "./packages/shared/src/zcode-protocol-v4/core.js";
export { conversationTopicFrameSchema } from "./packages/shared/src/zcode-protocol-v4/transport.js";
export { v4ConversationRowsRangeResultSchema } from "./packages/shared/src/zcode-protocol-v4/transport.js";
export { encodeTopicWireFrames } from "./packages/shared/src/zcode-protocol-v4/wire-codec.js";
export { measureTopicNotificationEnvelopeBytes } from "./packages/shared/src/zcode-protocol-v4/wire-codec.js";
